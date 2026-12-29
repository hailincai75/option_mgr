package com.optionmgr.valuation.domain;

import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;

/**
 * FEAT-069 rule 4: the cumulative P&amp;L since the first record at the latest quotes = realized + current unrealized -
 * account fees, and its parts. Excluded positions (no quote, expired pending) are not in it. Scale 2. Pure Java.
 *
 * @param beforeFees  options + stocks; null when there never was a fee
 * @param accountFees negative; null when there never was a fee
 * @param total       {@code total.pnl} is the cumulative P&amp;L, after fees
 */
public record AllTimePnl(Row option, Row stock, Row beforeFees, BigDecimal accountFees, Row total) {

    public record Row(BigDecimal realizedPnl, BigDecimal unrealizedPnl, BigDecimal pnl) {
        static Row of(BigDecimal realized, BigDecimal unrealized) {
            return new Row(realized, unrealized, realized.add(unrealized));
        }
    }

    /**
     * @param realized    of every closed record
     * @param accountFees all fees, negative; null = none
     */
    public static AllTimePnl of(PnlSummary.Breakdown realized, UnrealizedSummary unrealized, BigDecimal accountFees) {
        Row option = Row.of(realized.option().realizedPnl(), unrealized.option().unrealizedPnl());
        Row stock = Row.of(realized.stock().realizedPnl(), unrealized.stock().unrealizedPnl());
        Row both = Row.of(realized.all().realizedPnl(), unrealized.total().unrealizedPnl());
        return accountFees == null ? new AllTimePnl(option, stock, null, null, both)
                : new AllTimePnl(option, stock, both, accountFees,
                        new Row(both.realizedPnl(), both.unrealizedPnl(), both.pnl().add(accountFees)));
    }
}
