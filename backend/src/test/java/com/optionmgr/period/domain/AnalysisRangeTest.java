package com.optionmgr.period.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.optionmgr.period.domain.AnalysisRange.Type;
import java.time.LocalDate;
import java.time.YearMonth;
import org.junit.jupiter.api.Test;

/** FEAT-069: the shared time ranges, their effective dates and month axis. */
class AnalysisRangeTest {

    static final LocalDate TODAY = d("2026-12-29");
    static final LocalDate FIRST = d("2026-10-05");

    static LocalDate d(String date) {
        return date == null ? null : LocalDate.parse(date);
    }

    static String period(Type type, String today, String start, String end, LocalDate first) {
        AnalysisPeriod p = AnalysisRange.of(type, d(today), d(start), d(end)).period(first);
        assertThat(p.asOfDate()).isEqualTo(today);
        assertThat(p.range()).isEqualTo(type);
        return p.startDate() + " ~ " + p.endDate();
    }

    static String months(AnalysisRange r, String earliest, String latest) {
        var m = r.months(d(earliest), d(latest));
        return m.isEmpty() ? "-" : m.get(0) + " ~ " + m.get(m.size() - 1) + " " + m.size();
    }

    static AnalysisRange custom(String start, String end) {
        return AnalysisRange.of(Type.CUSTOM, TODAY, d(start), d(end));
    }

    @Test
    void presets() {
        assertThat(period(Type.LAST_1_MONTH, "2026-12-29", null, null, FIRST)).isEqualTo("2026-11-29 ~ 2026-12-29");
        assertThat(period(Type.LAST_3_MONTHS, "2026-12-29", null, null, FIRST)).isEqualTo("2026-09-29 ~ 2026-12-29");
        assertThat(period(Type.THIS_YEAR, "2026-12-29", null, null, FIRST)).isEqualTo("2026-01-01 ~ 2026-12-29");
        assertThat(period(Type.LAST_12_MONTHS, "2026-12-29", null, null, FIRST)).isEqualTo("2026-01-01 ~ 2026-12-29");
        assertThat(period(Type.LAST_12_MONTHS, "2027-01-03", null, null, null)).isEqualTo("2026-02-01 ~ 2027-01-03");
        assertThat(period(Type.ALL, "2026-12-29", null, null, FIRST)).isEqualTo("2026-10-05 ~ 2026-12-29");
        assertThat(period(Type.ALL, "2026-12-29", null, null, null)).isEqualTo("null ~ 2026-12-29");
    }

    @Test
    void monthEnd_usesTheLastDayOfAShorterMonth() {
        assertThat(period(Type.LAST_1_MONTH, "2027-05-31", null, null, null)).isEqualTo("2027-04-30 ~ 2027-05-31");
        assertThat(period(Type.LAST_3_MONTHS, "2027-05-31", null, null, null)).isEqualTo("2027-02-28 ~ 2027-05-31");
        assertThat(period(Type.LAST_1_MONTH, "2028-03-31", null, null, null)).isEqualTo("2028-02-29 ~ 2028-03-31");
        assertThat(period(Type.LAST_1_MONTH, "2028-02-29", null, null, null)).isEqualTo("2028-01-29 ~ 2028-02-29");
        assertThat(period(Type.LAST_12_MONTHS, "2027-05-31", null, null, null)).isEqualTo("2026-06-01 ~ 2027-05-31");
    }

    @Test
    void custom_oneOrBothDates() {
        assertThat(period(Type.CUSTOM, "2026-12-29", "2026-12-10", "2026-12-28", FIRST))
                .isEqualTo("2026-12-10 ~ 2026-12-28");
        assertThat(period(Type.CUSTOM, "2026-12-29", "2026-12-01", null, FIRST)).isEqualTo("2026-12-01 ~ 2026-12-29");
        assertThat(period(Type.CUSTOM, "2026-12-29", null, "2026-11-30", FIRST)).isEqualTo("2026-10-05 ~ 2026-11-30");
        // before the first record; no record at all
        assertThat(period(Type.CUSTOM, "2026-12-29", null, "2026-10-04", FIRST)).isEqualTo("null ~ 2026-10-04");
        assertThat(period(Type.CUSTOM, "2026-12-29", null, "2026-10-05", FIRST)).isEqualTo("2026-10-05 ~ 2026-10-05");
        assertThat(period(Type.CUSTOM, "2026-12-29", null, "2026-11-30", null)).isEqualTo("null ~ 2026-11-30");
        // after today
        assertThat(period(Type.CUSTOM, "2026-12-29", "2027-02-01", null, FIRST)).isEqualTo("2027-02-01 ~ 2027-02-01");
        assertThat(period(Type.CUSTOM, "2026-12-29", "2027-02-01", "2027-03-01", FIRST))
                .isEqualTo("2027-02-01 ~ 2027-03-01");
        assertThatThrownBy(() -> custom(null, null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> custom("2026-12-28", "2026-12-10")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void ofDates_isAllWithoutDates_otherwiseCustom() {
        assertThat(AnalysisRange.ofDates(TODAY, null, null)).isEqualTo(AnalysisRange.of(Type.ALL, TODAY, null, null));
        assertThat(AnalysisRange.ofDates(TODAY, FIRST, null)).isEqualTo(custom("2026-10-05", null));
        assertThat(AnalysisRange.ofDates(TODAY, null, FIRST)).isEqualTo(custom(null, "2026-10-05"));
    }

    @Test
    void contains_onlyTheGivenBounds() {
        AnalysisRange all = AnalysisRange.of(Type.ALL, TODAY, null, null);
        assertThat(all.contains(d("1990-01-01"))).isTrue();
        assertThat(all.contains(d("2099-01-01"))).isTrue();
        AnalysisRange both = custom("2026-12-10", "2026-12-28");
        assertThat(both.contains(d("2026-12-09"))).isFalse();
        assertThat(both.contains(d("2026-12-10"))).isTrue();
        assertThat(both.contains(d("2026-12-28"))).isTrue();
        assertThat(both.contains(d("2026-12-29"))).isFalse();
        AnalysisPeriod noStart = custom(null, "2026-10-04").period(FIRST);
        assertThat(noStart.contains(d("2026-10-04"))).isFalse();
        assertThat(both.period(FIRST).contains(d("2026-12-10"))).isTrue();
        assertThat(both.period(FIRST).contains(d("2026-12-29"))).isFalse();
    }

    @Test
    void months_withAStartDate() {
        assertThat(months(AnalysisRange.of(Type.LAST_12_MONTHS, TODAY, null, null), null, null))
                .isEqualTo("2026-01 ~ 2026-12 12");
        assertThat(months(custom("2026-11-30", "2026-12-01"), null, null)).isEqualTo("2026-11 ~ 2026-12 2");
        assertThat(months(custom("2026-12-01", null), "2026-10-07", null)).isEqualTo("2026-12 ~ 2026-12 1");
        assertThat(months(custom("2026-12-01", "2027-02-01"), null, null)).isEqualTo("2026-12 ~ 2027-02 3");
        assertThat(months(custom("2027-02-01", null), null, null)).isEqualTo("2027-02 ~ 2027-02 1");
    }

    @Test
    void months_withoutAStartDate_beginAtTheFirstRelevantRecord() {
        AnalysisRange all = AnalysisRange.of(Type.ALL, TODAY, null, null);
        assertThat(all.months(d("2026-10-07"), d("2026-12-10")))
                .containsExactly(YearMonth.of(2026, 10), YearMonth.of(2026, 11), YearMonth.of(2026, 12));
        assertThat(months(all, null, null)).isEqualTo("-");
        // a record later than today is never left off
        assertThat(months(all, "2026-12-01", "2027-01-04")).isEqualTo("2026-12 ~ 2027-01 2");
        assertThat(months(custom(null, "2026-11-15"), "2026-10-07", null)).isEqualTo("2026-10 ~ 2026-11 2");
        assertThat(months(custom(null, "2026-10-06"), "2026-10-07", null)).isEqualTo("-");
    }
}
