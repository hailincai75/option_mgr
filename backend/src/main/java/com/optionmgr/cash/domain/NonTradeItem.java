package com.optionmgr.cash.domain;

import com.optionmgr.common.time.MarketTime;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/**
 * Cash that is a gain or a loss without belonging to any trade, as entered by the user: an account fee (FEAT-067), a
 * dividend or interest (FEAT-068).
 *
 * @param amount positive, whatever the type
 * @param symbol of a dividend, null when not entered; always null for the other types
 */
public record NonTradeItem(TransferType type, Instant at, BigDecimal amount, String symbol) {

    /** The New York date the item belongs to. */
    public LocalDate date() {
        return MarketTime.toLocal(at).toLocalDate();
    }

    /** Its part of the P&amp;L: dividends and interest positive, fees negative. */
    public BigDecimal pnl() {
        return type.signedAmount(amount);
    }
}
