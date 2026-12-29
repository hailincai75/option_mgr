package com.optionmgr.valuation.domain;

import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;

/**
 * FEAT-063 rule 3: realized (the P&amp;L summary total, Q91 split) + current unrealized (FEAT-017 account totals),
 * for options, stocks and both. Excluded positions (no quote, expired pending) are not in the unrealized totals and
 * so not here either. Only defined for all time (Q339 A): {@link #of} returns {@code null} when a date bound is set.
 * Amounts scale 2 (both addends are scale 2). Pure Java.
 */
public record RealizedPlusUnrealized(BigDecimal option, BigDecimal stock, BigDecimal total) {

    public static RealizedPlusUnrealized of(PnlSummary.Breakdown realized, UnrealizedSummary unrealized,
                                            boolean allTime) {
        if (!allTime) {
            return null;
        }
        return new RealizedPlusUnrealized(
                realized.option().realizedPnl().add(unrealized.option().unrealizedPnl()),
                realized.stock().realizedPnl().add(unrealized.stock().unrealizedPnl()),
                realized.all().realizedPnl().add(unrealized.total().unrealizedPnl()));
    }

    /**
     * FEAT-067: the total after the account fees; FEAT-068: and with the dividends and interest. They are in none of the
     * three sums.
     *
     * @return null without fees, even with dividends or interest
     */
    public BigDecimal totalAfterFees(NonTradeItems.Totals nonTrade) {
        return nonTrade.accountFees() == null ? null : total.add(nonTrade.all());
    }
}
