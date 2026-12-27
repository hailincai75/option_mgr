package com.optionmgr.performance.domain;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.function.Predicate;

/** FEAT-064: the trading days of a date span, numbered, so distances need no day-by-day counting. Pure Java. */
public final class TradingDays {

    private final NavigableMap<LocalDate, Integer> index = new TreeMap<>();

    private TradingDays() {
    }

    /** The trading days in [from, to]. */
    public static TradingDays between(LocalDate from, LocalDate to, Predicate<LocalDate> isTradingDay) {
        TradingDays out = new TradingDays();
        for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) {
            if (isTradingDay.test(d)) {
                out.index.put(d, out.index.size());
            }
        }
        return out;
    }

    /** The trading days on or after {@code from}, ascending. */
    public List<LocalDate> from(LocalDate from) {
        return List.copyOf(index.tailMap(from, true).keySet());
    }

    /** Trading days in (after, upTo]; a date before the span counts from the span's start. */
    public int count(LocalDate after, LocalDate upTo) {
        return position(upTo) - position(after);
    }

    private int position(LocalDate d) {
        Map.Entry<LocalDate, Integer> e = index.floorEntry(d);
        return e == null ? -1 : e.getValue();
    }
}
