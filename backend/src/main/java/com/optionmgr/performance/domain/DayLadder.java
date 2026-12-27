package com.optionmgr.performance.domain;

import java.time.LocalDate;
import java.util.Map;
import java.util.TreeMap;

/** FEAT-064: a value that changes on some dates: the value at the end of each New York day. Pure Java. */
final class DayLadder<T> {

    private final TreeMap<LocalDate, T> steps = new TreeMap<>();
    private final T initial;

    DayLadder(T initial) {
        this.initial = initial;
    }

    /** The value from the end of {@code date} on; a later call for the same date replaces it. */
    void set(LocalDate date, T value) {
        steps.put(date, value);
    }

    T at(LocalDate date) {
        Map.Entry<LocalDate, T> e = steps.floorEntry(date);
        return e == null ? initial : e.getValue();
    }

    T last() {
        return steps.isEmpty() ? initial : steps.lastEntry().getValue();
    }
}
