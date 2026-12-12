package com.optionmgr.trade.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.common.time.MarketTime;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;

/** FEAT-062 domain rules: deliverable shares, labels, deliverable valuation and SPLIT_REMOVE / SPLIT_OPEN replay. */
class AdjustedContractTest {

    private static final Instant SPLIT_AT = MarketTime.toInstant(LocalDateTime.parse("2026-12-07T09:30"));

    private static ContractKey key(String strike, OptionType type) {
        return new ContractKey("ZEXA", LocalDate.parse("2027-01-15"), new BigDecimal(strike), type);
    }

    private static AdjustedContract adjusted(String strike, OptionType type, int shares, String cash) {
        return new AdjustedContract(1, 1, 9, SPLIT_AT, "合股 8 : 1", key(strike, type), "ZEXA1", 100, "ZEXA",
                shares, cash == null ? null : new BigDecimal(cash));
    }

    @Test
    void deliverableSharesRoundDown() {
        assertThat(AdjustedContract.deliverableShares(100, 8, 1)).isEqualTo(12);
        assertThat(AdjustedContract.deliverableShares(100, 1, 2)).isEqualTo(200);
        assertThat(AdjustedContract.deliverableShares(100, 3, 2)).isEqualTo(66);
        assertThat(AdjustedContract.deliverableShares(100, 1000, 1)).isZero();
    }

    @Test
    void labels() {
        assertThat(adjusted("5", OptionType.CALL, 12, null).adjustmentLabel()).isEqualTo("调整后（每张 12 股 + 现金）");
        assertThat(adjusted("5", OptionType.CALL, 12, "22.5").adjustmentLabel())
                .isEqualTo("调整后（每张 12 股 + 现金 22.50）");
        assertThat(adjusted("5", OptionType.CALL, 12, "0").adjustmentLabel()).isEqualTo("调整后（每张 12 股）");
        assertThat(adjusted("5", OptionType.CALL, 0, null).adjustmentLabel()).isEqualTo("调整后（每张现金）");
        assertThat(adjusted("5", OptionType.CALL, 0, "0").adjustmentLabel()).isEqualTo("调整后（每张现金 0.00）");
        assertThat(adjusted("5", OptionType.CALL, 12, null).contract().shortLabel()).isEqualTo("ZEXA1 2027-01-15 5C");
    }

    @Test
    void valuePerContract() {
        AdjustedContract call = adjusted("5", OptionType.CALL, 12, null);
        assertThat(call.valuePerContract(new BigDecimal("40.00"))).isEqualByComparingTo("0");
        assertThat(call.valuePerContract(new BigDecimal("45.00"))).isEqualByComparingTo("40.00");
        assertThat(adjusted("5", OptionType.CALL, 12, "22.50").valuePerContract(new BigDecimal("40.00")))
                .isEqualByComparingTo("2.50");
        AdjustedContract put = adjusted("5", OptionType.PUT, 12, null);
        assertThat(put.valuePerContract(new BigDecimal("40.00"))).isEqualByComparingTo("20.00");
        assertThat(put.valuePerContract(new BigDecimal("50.00"))).isEqualByComparingTo("0");
        assertThat(AdjustedContract.displayValue(new BigDecimal("1.005"))).isEqualByComparingTo("1.01");
    }

    @Test
    void splitRemoveClosesWithoutPnlAndSplitOpenCarriesTheOriginalLot() {
        Instant opened = MarketTime.toInstant(LocalDateTime.parse("2026-11-25T10:00"));
        LotTrade sto = new LotTrade(1, opened, TradeAction.STO, 1, 100, new BigDecimal("13.80"),
                new BigDecimal("500.00"), null);
        LotTrade remove = new LotTrade(2, SPLIT_AT, TradeAction.SPLIT_REMOVE, 1, LotTrade.INHERIT_MULTIPLIER,
                BigDecimal.ZERO, BigDecimal.ZERO, null);
        ContractHistory old = ContractReplay.replay(List.of(sto, remove));
        CloseMatch match = old.step(2).match().orElseThrow();
        assertThat(old.step(2).isValid()).isTrue();
        assertThat(match.realizedPnl()).isEqualByComparingTo("0");
        assertThat(match.releasedFrozen()).isEqualByComparingTo("0");
        assertThat(old.openLots()).isEmpty();

        LotTrade carried = new LotTrade(3, SPLIT_AT, TradeAction.STO, 1, 100, new BigDecimal("13.80"),
                new BigDecimal("500.00"), null, null, new LotTrade.Carry(1, TradeAction.STO, opened));
        ContractHistory adjustedHistory = ContractReplay.replay(List.of(carried));
        PositionLot lot = adjustedHistory.openLots().get(0);
        assertThat(lot.displayAction()).isEqualTo(TradeAction.SPLIT_OPEN);
        assertThat(lot.openedAt()).isEqualTo(opened);
        assertThat(lot.tradedAt()).isEqualTo(SPLIT_AT);
        assertThat(lot.remainingNetAmount()).isEqualByComparingTo("13.80");
    }
}
