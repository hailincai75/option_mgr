package com.optionmgr.statistics.domain;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * FEAT-031 (Q273 / Q274): the effective date range of the statistics page (New York dates, both ends included) and
 * its month axis. Pure Java.
 *
 * @param type      the range kind
 * @param startDate first day; null only for {@link Type#ALL} without any record
 * @param endDate   last day
 */
public record StatisticsRange(Type type, LocalDate startDate, LocalDate endDate) {

    /** The selectable ranges; {@link #LAST_12_MONTHS} is the default (Q273). */
    public enum Type {
        THIS_YEAR, LAST_12_MONTHS, ALL, CUSTOM
    }

    public static final Type DEFAULT = Type.LAST_12_MONTHS;

    public StatisticsRange {
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(endDate, "endDate");
        if (startDate != null && startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("startDate after endDate");
        }
    }

    /**
     * @param asOfDate       today (New York)
     * @param customStart    CUSTOM only
     * @param customEnd      CUSTOM only
     * @param earliestRecord ALL only: New York date of the earliest relevant record; null when there is none
     */
    public static StatisticsRange resolve(Type type, LocalDate asOfDate, LocalDate customStart, LocalDate customEnd,
                                          LocalDate earliestRecord) {
        return switch (type) {
            case THIS_YEAR -> new StatisticsRange(type, asOfDate.withDayOfYear(1), asOfDate);
            case LAST_12_MONTHS -> new StatisticsRange(type, YearMonth.from(asOfDate).minusMonths(11).atDay(1),
                    asOfDate);
            case ALL -> new StatisticsRange(type,
                    earliestRecord == null ? null : YearMonth.from(earliestRecord).atDay(1), asOfDate);
            case CUSTOM -> new StatisticsRange(type, Objects.requireNonNull(customStart, "customStart"),
                    Objects.requireNonNull(customEnd, "customEnd"));
        };
    }

    /** True for ALL: the records are read without a date filter. */
    public boolean unbounded() {
        return type == Type.ALL;
    }

    /**
     * Every New York calendar month from the start month to {@code lastMonth}, ascending (Q274); empty when there is
     * no start date.
     */
    public List<YearMonth> months(YearMonth lastMonth) {
        List<YearMonth> out = new ArrayList<>();
        if (startDate == null) {
            return out;
        }
        for (YearMonth m = YearMonth.from(startDate); !m.isAfter(lastMonth); m = m.plusMonths(1)) {
            out.add(m);
        }
        return out;
    }

    /** The month axis: start month to end month. */
    public List<YearMonth> months() {
        return months(YearMonth.from(endDate));
    }
}
