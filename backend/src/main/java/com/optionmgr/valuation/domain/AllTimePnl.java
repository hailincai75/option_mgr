package com.optionmgr.valuation.domain;

import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;

/**
 * FEAT-069 rule 4: the cumulative P&amp;L since the first record at the latest quotes = realized + current unrealized
 * + dividends + interest (FEAT-068) - account fees, and its parts. Excluded positions (no quote, expired pending) are not in it. Scale 2. Pure Java.
 *
 * @param dividends   positive; null when there never was one; {@code interest} likewise
 * @param beforeFees  options + stocks, {@code pnl} also with dividends and interest; null when there never was a fee
 * @param accountFees negative; null when there never was a fee
 * @param total       {@code total.pnl} is the cumulative P&amp;L with everything; the other two are options + stocks
 */
public record AllTimePnl(Row option, Row stock, BigDecimal dividends, BigDecimal interest, Row beforeFees, BigDecimal accountFees, Row total) {

    public record Row(BigDecimal realizedPnl, BigDecimal unrealizedPnl, BigDecimal pnl) {
        static Row of(BigDecimal realized, BigDecimal unrealized) {
            return new Row(realized, unrealized, realized.add(unrealized));
        }

        private Row plus(BigDecimal amount) {
            return new Row(realizedPnl, unrealizedPnl, pnl.add(amount));
        }
    }

    /**
     * @param realized of every closed record
     * @param nonTrade all fees, dividends and interest
     */
    public static AllTimePnl of(PnlSummary.Breakdown realized, UnrealizedSummary unrealized,
                                NonTradeItems.Totals nonTrade) {
        Row option = Row.of(realized.option().realizedPnl(), unrealized.option().unrealizedPnl());
        Row stock = Row.of(realized.stock().realizedPnl(), unrealized.stock().unrealizedPnl());
        Row both = Row.of(realized.all().realizedPnl(), unrealized.total().unrealizedPnl());
        return new AllTimePnl(option, stock, nonTrade.dividends(), nonTrade.interest(),
                nonTrade.accountFees() == null ? null : both.plus(nonTrade.income()), nonTrade.accountFees(),
                both.plus(nonTrade.all()));
    }
}
