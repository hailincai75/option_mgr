package com.optionmgr.quote.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** FEAT-064 rule 7: the window of a trading day, and what counts as its close price. */
class CloseWindowTest {

    /** 2026-12-25 (Friday) is a holiday. */
    static final Predicate<LocalDate> TRADING = d -> d.getDayOfWeek() != DayOfWeek.SATURDAY
            && d.getDayOfWeek() != DayOfWeek.SUNDAY && !d.equals(LocalDate.parse("2026-12-25"));

    @ParameterizedTest
    @CsvSource({
            "2026-12-17T16:19:59, ",
            "2026-12-17T16:20:00, 2026-12-17",
            "2026-12-17T23:59:59, 2026-12-17",
            "2026-12-18T00:00:00, 2026-12-17",
            "2026-12-18T09:29:59, 2026-12-17",
            "2026-12-18T09:30:00, ",
            // weekend, holiday
            "2026-12-19T12:00:00, 2026-12-18",
            "2026-12-21T09:00:00, 2026-12-18",
            "2026-12-24T16:20:00, 2026-12-24",
            "2026-12-25T16:30:00, 2026-12-24",
            "2026-12-28T09:29:00, 2026-12-24"})
    void dayAt(LocalDateTime now, LocalDate expected) {
        assertThat(CloseWindow.dayAt(now, TRADING).orElse(null)).isEqualTo(expected);
    }

    @Test
    void missingAndManualRules() {
        LocalDate d = LocalDate.parse("2026-12-17");
        BigDecimal one = BigDecimal.ONE;
        ClosePrice auto = new ClosePrice(d, null, one, d);
        ClosePrice older = new ClosePrice(d, null, one, d.minusDays(1));
        ClosePrice noMark = new ClosePrice(d, null, null, d);
        ClosePrice manual = new ClosePrice(d, one, null, null);
        assertThat(ClosePrice.missing(null)).isTrue();
        assertThat(ClosePrice.missing(older)).isTrue();
        assertThat(ClosePrice.missing(noMark)).isTrue();
        assertThat(ClosePrice.missing(auto)).isFalse();
        assertThat(ClosePrice.missing(manual)).isFalse();
        // Q349: a manual value corrects a manual one, never a recorded automatic close price
        assertThat(ClosePrice.acceptsManual(null)).isTrue();
        assertThat(ClosePrice.acceptsManual(older)).isTrue();
        assertThat(ClosePrice.acceptsManual(manual)).isTrue();
        assertThat(ClosePrice.acceptsManual(auto)).isFalse();
    }
}
