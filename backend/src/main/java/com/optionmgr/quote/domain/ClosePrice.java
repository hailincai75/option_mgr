package com.optionmgr.quote.domain;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * FEAT-064: one close record (one underlying or contract on one trading day).
 *
 * @param snapshotDate the trading day it was recorded for
 * @param manual       the manual value in force for that day; null = none
 * @param automatic    the automatic price / mark (Q139 / Q271); null = none
 * @param quoteDate    New York date of the automatic quote (may be earlier than {@code snapshotDate}: a kept quote,
 *                     Q265); null without an automatic quote
 */
public record ClosePrice(LocalDate snapshotDate, BigDecimal manual, BigDecimal automatic, LocalDate quoteDate) {

    /** An automatic price quoted on the day itself. */
    public boolean automaticOfDay() {
        return automatic != null && snapshotDate.equals(quoteDate);
    }

    /** The day has a close price (rule 6): a manual value, or an automatic price quoted on that day. */
    public boolean complete() {
        return manual != null || automaticOfDay();
    }

    /** Rule 7: nothing recorded, or nothing that counts as the day's close price. */
    public static boolean missing(ClosePrice stored) {
        return stored == null || !stored.complete();
    }

    /**
     * Whether a manual value set in the day's window is written into its close record: it fills a missing price, and
     * (Q349) corrects a recorded manual value. A recorded automatic close price is never replaced.
     */
    public static boolean acceptsManual(ClosePrice stored) {
        return missing(stored) || stored.manual() != null;
    }
}
