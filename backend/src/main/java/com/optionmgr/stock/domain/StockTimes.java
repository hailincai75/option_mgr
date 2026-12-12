package com.optionmgr.stock.domain;

import com.optionmgr.common.time.MarketTime;
import java.time.Instant;
import java.time.LocalDate;

/** FEAT-011 time rules of stock records. Pure Java, no Spring. */
public final class StockTimes {

    private StockTimes() {
    }

    /**
     * Q86: a transfer-in is recorded at 00:00 New York of its date (EDT: 04:00Z, EST: 05:00Z). Midnight always
     * exists in New York (DST switches at 02:00), so this is exact.
     */
    public static Instant transferInstant(LocalDate date) {
        return date.atStartOfDay(MarketTime.ZONE).toInstant();
    }

    /** FEAT-028 (Q316): a split takes effect at 09:30 New York of its effective date. */
    public static Instant splitInstant(LocalDate date) {
        return date.atTime(9, 30).atZone(MarketTime.ZONE).toInstant();
    }

    /** FEAT-028 (Q323): the cash of a fractional share is recorded at 16:00 New York of the received date. */
    public static Instant fractionCashInstant(LocalDate date) {
        return date.atTime(16, 0).atZone(MarketTime.ZONE).toInstant();
    }

    /** The New York date of an instant (the date of a transfer-in). */
    public static LocalDate marketDate(Instant instant) {
        return MarketTime.toLocal(instant).toLocalDate();
    }
}
