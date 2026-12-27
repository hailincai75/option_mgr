package com.optionmgr.performance.domain;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * FEAT-064: the price a position is valued with on a day.
 *
 * @param carriedFrom null = the day's own close price; otherwise the (earlier) date of the price used (estimated)
 * @param manual      the price is a manual value
 */
public record DayPrice(BigDecimal value, LocalDate carriedFrom, boolean manual) {

    public boolean estimated() {
        return carriedFrom != null;
    }
}
