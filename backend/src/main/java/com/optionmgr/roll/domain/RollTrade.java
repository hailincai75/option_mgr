package com.optionmgr.roll.domain;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Comparator;

/**
 * FEAT-024: one option record as the roll chains see it.
 *
 * @param action     as stored (SPLIT_OPEN for a carried lot)
 * @param underlying the deliverable symbol (FEAT-062)
 * @param cashChange signed cash of the option leg (0 for EXP / ASG / EXR / split records)
 */
public record RollTrade(long id, Instant tradedAt, TradeAction action, int contracts, ContractKey contract,
                        String underlying, BigDecimal cashChange) {

    public static final Comparator<RollTrade> ORDER =
            Comparator.comparing(RollTrade::tradedAt).thenComparingLong(RollTrade::id);

    /** New York trade date. */
    public LocalDate date() {
        return MarketTime.toLocal(tradedAt).toLocalDate();
    }

    public boolean isUserOpen() {
        return action == TradeAction.BTO || action == TradeAction.STO;
    }

    /** "STO #18 IXQZ 2027-01-15 32 C" (audit text). */
    public String reference() {
        return action.name() + " #" + id + " " + contract.label();
    }
}
