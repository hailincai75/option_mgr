package com.optionmgr.performance.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;

/**
 * FEAT-066: where the cumulative P&amp;L of one valued day comes from, taken from the replayed records and the day's
 * market values (not from the cash). All amounts have scale 2. For every valued day
 * <pre>cumulative P&amp;L = stockRealized + optionRealized + stockUnrealized + optionUnrealized - pendingFractionCost
 *                  + dividends + interest - accountFees</pre>
 *
 * @param stockRealized       realized since the first record: stock sales and fraction cash (minus its cost)
 * @param optionRealized      realized since the first record: closes, expirations, assignments, exercises
 * @param stockUnrealized     market value - remaining cost
 * @param optionUnrealized    opening net + market value
 * @param pendingFractionCost cost of fractional shares whose cash is not received yet (Q318)
 * @param dividends           FEAT-068: dividends since the first record
 * @param interest            FEAT-068: interest received since the first record
 * @param accountFees         FEAT-067: account fees since the first record, positive
 */
public record PnlParts(BigDecimal stockRealized, BigDecimal optionRealized, BigDecimal stockUnrealized,
                       BigDecimal optionUnrealized, BigDecimal pendingFractionCost, BigDecimal dividends,
                       BigDecimal interest, BigDecimal accountFees) {

    static final PnlParts ZERO = new PnlParts(Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO, Money.ZERO,
            Money.ZERO, Money.ZERO, Money.ZERO);

    PnlParts plus(PnlParts o) {
        return new PnlParts(stockRealized.add(o.stockRealized), optionRealized.add(o.optionRealized),
                stockUnrealized.add(o.stockUnrealized), optionUnrealized.add(o.optionUnrealized),
                pendingFractionCost.add(o.pendingFractionCost), dividends.add(o.dividends),
                interest.add(o.interest), accountFees.add(o.accountFees));
    }
}
