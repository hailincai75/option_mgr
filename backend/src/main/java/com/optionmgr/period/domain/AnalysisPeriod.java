package com.optionmgr.period.domain;

import java.time.LocalDate;
import java.util.Objects;

/**
 * FEAT-069: the effective dates of an {@link AnalysisRange}, both ends included. Pure Java.
 *
 * @param asOfDate  today (New York)
 * @param startDate null when there is no lower bound and no record up to {@code endDate}
 */
public record AnalysisPeriod(LocalDate asOfDate, AnalysisRange.Type range, LocalDate startDate, LocalDate endDate) {

    public AnalysisPeriod {
        Objects.requireNonNull(asOfDate, "asOfDate");
        Objects.requireNonNull(range, "range");
        Objects.requireNonNull(endDate, "endDate");
        if (startDate != null && startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("startDate after endDate");
        }
    }

    public boolean contains(LocalDate date) {
        return startDate != null && !date.isBefore(startDate) && !date.isAfter(endDate);
    }
}
