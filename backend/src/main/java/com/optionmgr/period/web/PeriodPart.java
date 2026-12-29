package com.optionmgr.period.web;

import com.optionmgr.period.domain.AnalysisPeriod;
import java.time.LocalDate;

/** FEAT-069: the {@code period} object of the three responses. */
public record PeriodPart(LocalDate asOfDate, String range, LocalDate startDate, LocalDate endDate) {

    public static PeriodPart of(AnalysisPeriod p) {
        return new PeriodPart(p.asOfDate(), p.range().name(), p.startDate(), p.endDate());
    }
}
