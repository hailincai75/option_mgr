package com.optionmgr.performance.domain;

import java.time.LocalDate;
import java.util.Objects;

/**
 * FEAT-064: the effective date range of the account value history (New York dates, both ends included). Pure Java.
 *
 * @param startDate null only for {@link Type#ALL} without any record
 */
public record PerformanceRange(Type type, LocalDate startDate, LocalDate endDate) {

    public enum Type {
        LAST_1_MONTH, LAST_3_MONTHS, THIS_YEAR, ALL, CUSTOM
    }

    public static final Type DEFAULT = Type.ALL;

    /**
     * @param today       New York date of now
     * @param firstRecord date of the earliest record in scope; null = none
     * @param customStart CUSTOM only
     * @param customEnd   CUSTOM only
     */
    public static PerformanceRange resolve(Type type, LocalDate today, LocalDate firstRecord, LocalDate customStart,
                                           LocalDate customEnd) {
        return switch (type) {
            case LAST_1_MONTH -> new PerformanceRange(type, today.minusMonths(1), today);
            case LAST_3_MONTHS -> new PerformanceRange(type, today.minusMonths(3), today);
            case THIS_YEAR -> new PerformanceRange(type, today.withDayOfYear(1), today);
            case ALL -> new PerformanceRange(type, firstRecord, today);
            case CUSTOM -> new PerformanceRange(type, Objects.requireNonNull(customStart, "customStart"),
                    Objects.requireNonNull(customEnd, "customEnd"));
        };
    }

    public boolean contains(LocalDate date) {
        return startDate != null && !date.isBefore(startDate) && !date.isAfter(endDate);
    }
}
