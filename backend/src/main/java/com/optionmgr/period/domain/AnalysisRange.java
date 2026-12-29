package com.optionmgr.period.domain;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * FEAT-069: the time range shared by the P&amp;L summary, the account value history and the statistics, as the
 * condition records are filtered with (New York dates, both ends included). The dates shown to the user are the
 * {@link AnalysisPeriod} of {@link #period}. Pure Java.
 *
 * @param type      the selected range
 * @param asOfDate  today (New York)
 * @param startDate first day; null = no lower bound
 * @param endDate   last day; null = no upper bound
 */
public record AnalysisRange(Type type, LocalDate asOfDate, LocalDate startDate, LocalDate endDate) {

    /** The selectable ranges, in the order they are listed to the user. */
    public enum Type {
        LAST_1_MONTH, LAST_3_MONTHS, THIS_YEAR, LAST_12_MONTHS, ALL, CUSTOM
    }

    public AnalysisRange {
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(asOfDate, "asOfDate");
        if (startDate != null && endDate != null && startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("startDate after endDate");
        }
    }

    /**
     * @param customStart CUSTOM only; null = no lower bound
     * @param customEnd   CUSTOM only; null = no upper bound (at least one of the two is given)
     */
    public static AnalysisRange of(Type type, LocalDate asOfDate, LocalDate customStart, LocalDate customEnd) {
        return switch (type) {
            // minusMonths: the same day of the month, or the last day of a shorter month
            case LAST_1_MONTH -> new AnalysisRange(type, asOfDate, asOfDate.minusMonths(1), asOfDate);
            case LAST_3_MONTHS -> new AnalysisRange(type, asOfDate, asOfDate.minusMonths(3), asOfDate);
            case THIS_YEAR -> new AnalysisRange(type, asOfDate, asOfDate.withDayOfYear(1), asOfDate);
            case LAST_12_MONTHS -> new AnalysisRange(type, asOfDate,
                    YearMonth.from(asOfDate).minusMonths(11).atDay(1), asOfDate);
            case ALL -> new AnalysisRange(type, asOfDate, null, null);
            case CUSTOM -> {
                if (customStart == null && customEnd == null) {
                    throw new IllegalArgumentException("CUSTOM without dates");
                }
                yield new AnalysisRange(type, asOfDate, customStart, customEnd);
            }
        };
    }

    /** The range of two optional dates: ALL without any date, otherwise CUSTOM. */
    public static AnalysisRange ofDates(LocalDate asOfDate, LocalDate startDate, LocalDate endDate) {
        return of(startDate == null && endDate == null ? Type.ALL : Type.CUSTOM, asOfDate, startDate, endDate);
    }

    public boolean contains(LocalDate date) {
        return (startDate == null || !date.isBefore(startDate)) && (endDate == null || !date.isAfter(endDate));
    }

    /**
     * The effective dates. Without a lower bound the period starts at the first record; without an upper bound it ends
     * today, or on the start date when that is later (an empty period).
     *
     * @param firstRecord New York date of the first record of any kind in scope; null = none
     */
    public AnalysisPeriod period(LocalDate firstRecord) {
        LocalDate end = lastDay();
        LocalDate start = startDate != null ? startDate
                : firstRecord == null || firstRecord.isAfter(end) ? null : firstRecord;
        return new AnalysisPeriod(asOfDate, type, start, end);
    }

    /**
     * Q274: every calendar month of the range, ascending. Without a lower bound it starts at the month of the first
     * relevant record (FEAT-031: closed records and option trades carrying premium), so it is empty when the range has
     * none.
     *
     * @param earliestRelevant New York date of the earliest relevant record; null = none
     * @param latestRelevant   New York date of the latest one: never left off the axis of a range without upper bound
     */
    public List<YearMonth> months(LocalDate earliestRelevant, LocalDate latestRelevant) {
        LocalDate last = lastDay();
        if (endDate == null && latestRelevant != null && latestRelevant.isAfter(last)) {
            last = latestRelevant;
        }
        LocalDate first = startDate != null ? startDate : earliestRelevant;
        List<YearMonth> out = new ArrayList<>();
        if (first == null || first.isAfter(last)) {
            return out;
        }
        YearMonth lastMonth = YearMonth.from(last);
        for (YearMonth m = YearMonth.from(first); !m.isAfter(lastMonth); m = m.plusMonths(1)) {
            out.add(m);
        }
        return out;
    }

    private LocalDate lastDay() {
        if (endDate != null) {
            return endDate;
        }
        return startDate != null && startDate.isAfter(asOfDate) ? startDate : asOfDate;
    }
}
