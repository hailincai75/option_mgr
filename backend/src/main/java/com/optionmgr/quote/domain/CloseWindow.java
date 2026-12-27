package com.optionmgr.quote.domain;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.Optional;
import java.util.function.Predicate;

/**
 * FEAT-064 rule 7 (Q343): the close prices of trading day D can be recorded from D 16:20 (inclusive) to the next
 * trading day's 09:30 (exclusive), New York; weekends and holidays in between belong to the window. Pure.
 */
public final class CloseWindow {

    private static final int MAX_LOOKBACK_DAYS = 30;

    private CloseWindow() {
    }

    /** The trading day whose window contains this New York time; empty between 09:30 and 16:20 of a trading day. */
    public static Optional<LocalDate> dayAt(LocalDateTime newYork, Predicate<LocalDate> isTradingDay) {
        LocalDate today = newYork.toLocalDate();
        LocalTime time = newYork.toLocalTime();
        if (isTradingDay.test(today)) {
            if (!time.isBefore(FetchSchedule.CLOSE_RUN)) {
                return Optional.of(today);
            }
            if (!time.isBefore(FetchSchedule.OPEN)) {
                return Optional.empty();
            }
        }
        for (int i = 1; i <= MAX_LOOKBACK_DAYS; i++) {
            LocalDate d = today.minusDays(i);
            if (isTradingDay.test(d)) {
                return Optional.of(d);
            }
        }
        return Optional.empty();
    }
}
