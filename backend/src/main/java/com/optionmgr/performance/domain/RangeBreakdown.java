package com.optionmgr.performance.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;

/**
 * FEAT-066: the range P&amp;L split by source, from the first and the last valued point of the range. Exact additions
 * of scale-2 amounts: nothing is rounded here ({@link Money#of} throws instead). Pure Java.
 *
 * @param dividends       FEAT-068: dividends after the first point up to the last, 0.00 without any
 * @param interest        FEAT-068: interest, likewise
 * @param accountFees     FEAT-067: -(account fees after the first point up to the last), 0.00 without fees
 * @param pendingFraction pending fraction cost at the start - at the end (rule 5); may be 0.00
 * @param unclassified    range P&amp;L - every other row (rule 6): compares cash + market values with the replayed
 *                        records, 0.00 for consistent data
 */
public record RangeBreakdown(DayValue from, DayValue to, BigDecimal totalValueChange, BigDecimal netInvestedChange,
                             BigDecimal rangePnl, Row stock, Row option, Row total, BigDecimal dividends,
                             BigDecimal interest, BigDecimal accountFees, BigDecimal pendingFraction,
                             BigDecimal unclassified) {

    /** One row; for the total row {@code pnl} also contains the dividends, interest, fees, pending fraction and unclassified amount. */
    public record Row(BigDecimal realizedPnl, BigDecimal unrealizedPnlFrom, BigDecimal unrealizedPnlTo,
                      BigDecimal pnl) {

        static Row of(BigDecimal realized, BigDecimal unrealizedFrom, BigDecimal unrealizedTo) {
            return new Row(Money.of(realized), Money.of(unrealizedFrom), Money.of(unrealizedTo),
                    Money.of(realized.add(unrealizedTo).subtract(unrealizedFrom)));
        }

        public BigDecimal unrealizedPnlChange() {
            return unrealizedPnlTo.subtract(unrealizedPnlFrom);
        }
    }

    /** Both points must be valued (not a GAP). */
    public static RangeBreakdown of(DayValue from, DayValue to) {
        PnlParts a = from.parts();
        PnlParts b = to.parts();
        Row stock = Row.of(b.stockRealized().subtract(a.stockRealized()), a.stockUnrealized(), b.stockUnrealized());
        Row option =
                Row.of(b.optionRealized().subtract(a.optionRealized()), a.optionUnrealized(), b.optionUnrealized());
        BigDecimal rangePnl = Money.of(to.cumulativePnl().subtract(from.cumulativePnl()));
        BigDecimal pending = Money.of(a.pendingFractionCost().subtract(b.pendingFractionCost()));
        BigDecimal fees = Money.of(a.accountFees().subtract(b.accountFees()));
        BigDecimal dividends = Money.of(b.dividends().subtract(a.dividends()));
        BigDecimal interest = Money.of(b.interest().subtract(a.interest()));
        BigDecimal classified = stock.pnl().add(option.pnl()).add(dividends).add(interest).add(fees).add(pending);
        BigDecimal unclassified = rangePnl.subtract(classified);
        Row total = new Row(stock.realizedPnl().add(option.realizedPnl()),
                stock.unrealizedPnlFrom().add(option.unrealizedPnlFrom()),
                stock.unrealizedPnlTo().add(option.unrealizedPnlTo()),
                classified.add(unclassified));
        return new RangeBreakdown(from, to, Money.of(to.totalValue().subtract(from.totalValue())),
                Money.of(to.netInvested().subtract(from.netInvested())), rangePnl, stock, option, total,
                dividends, interest, fees, pending, unclassified);
    }
}
