package com.optionmgr.trade.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;

/** FEAT-028 rule 9 (Q320): option positions open at a split point; records at the point count as before it. */
class OpenContractsAtTest {

    static final Instant SPLIT_AT = Instant.parse("2026-12-07T14:30:00Z");
    static final ContractKey CALL = new ContractKey("ZEXA", LocalDate.of(2026, 12, 18), new BigDecimal("10"),
            OptionType.CALL);
    static final ContractKey PUT = new ContractKey("ZEXA", LocalDate.of(2026, 12, 4), new BigDecimal("10"),
            OptionType.PUT);

    private static OpenContractsAt.Leg leg(ContractKey c, TradeAction a, int n, String at) {
        return new OpenContractsAt.Leg(c, a, n, Instant.parse(at));
    }

    @Test
    void closeAt0930SharpIsBeforeTheSplit() {
        assertThat(OpenContractsAt.at(List.of(
                leg(CALL, TradeAction.STO, 1, "2026-11-25T15:00:00Z"),
                leg(CALL, TradeAction.BTC, 1, "2026-12-07T14:30:00Z")), SPLIT_AT)).isEmpty();
    }

    @Test
    void closeAfterTheSplitLeavesThePositionOpenAtIt() {
        assertThat(OpenContractsAt.at(List.of(
                leg(CALL, TradeAction.STO, 1, "2026-11-25T15:00:00Z"),
                leg(CALL, TradeAction.BTC, 1, "2026-12-07T14:31:00Z")), SPLIT_AT))
                .extracting(OpenContractsAt.Open::label).containsExactly("2026-12-18 10C 空头 1 张");
    }

    @Test
    void expiredButUnprocessedCountsAndPositionsSortByExpiration() {
        assertThat(OpenContractsAt.at(List.of(
                leg(CALL, TradeAction.STO, 1, "2026-11-25T15:05:00Z"),
                leg(PUT, TradeAction.STO, 1, "2026-11-25T15:00:00Z")), SPLIT_AT))
                .extracting(OpenContractsAt.Open::label)
                .containsExactly("2026-12-04 10P 空头 1 张", "2026-12-18 10C 空头 1 张");
    }

    @Test
    void openingAfterTheSplitIsIgnored() {
        assertThat(OpenContractsAt.at(List.of(leg(PUT, TradeAction.BTO, 2, "2026-12-07T15:00:00Z")), SPLIT_AT))
                .isEmpty();
    }
}
