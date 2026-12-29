package com.optionmgr.cash.domain;

import com.optionmgr.common.time.MarketTime;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/**
 * FEAT-067: a fee the broker charged outside any trade, as entered by the user.
 *
 * @param amount positive
 */
public record AccountFee(Instant at, BigDecimal amount) {

    /** The New York date the fee belongs to. */
    public LocalDate date() {
        return MarketTime.toLocal(at).toLocalDate();
    }
}
