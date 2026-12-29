package com.optionmgr.performance.domain;

import com.optionmgr.period.domain.AnalysisPeriod;
import com.optionmgr.quote.domain.FetchSchedule;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

/**
 * FEAT-064: the daily points of one or several accounts over their whole history, and the summary of a range. Pure
 * Java.
 *
 * @param points every trading day from the first record to the last closed day, ascending
 */
public record ValueCurve(List<DayValue> points) {

    public ValueCurve {
        points = List.copyOf(points);
    }

    /**
     * @param accounts by account id ascending
     * @param now      New York time: today's point exists from 16:20, and only once its close prices are recorded
     */
    public static ValueCurve of(List<AccountHistory> accounts, ClosePrices prices, TradingDays days,
                                LocalDateTime now) {
        LocalDate first = firstRecordDate(accounts);
        List<DayValue> out = new ArrayList<>();
        if (first == null) {
            return new ValueCurve(out);
        }
        LocalDate today = now.toLocalDate();
        for (LocalDate d : days.from(first)) {
            if (d.isAfter(today) || (d.equals(today) && now.toLocalTime().isBefore(FetchSchedule.CLOSE_RUN))) {
                break;
            }
            DayValue v = DayValue.sum(d, accounts.stream()
                    .filter(a -> a.firstRecordDate() != null && !a.firstRecordDate().isAfter(d))
                    .map(a -> a.at(d, prices)).toList());
            if (d.equals(today) && v.noCloseRecord()) {
                break;
            }
            out.add(v);
        }
        return new ValueCurve(out);
    }

    /** The earliest record of all accounts; null = no records. */
    public static LocalDate firstRecordDate(List<AccountHistory> accounts) {
        return accounts.stream().map(AccountHistory::firstRecordDate).filter(d -> d != null)
                .min(LocalDate::compareTo).orElse(null);
    }

    public ValueCurve within(AnalysisPeriod period) {
        return new ValueCurve(points.stream().filter(p -> period.contains(p.date())).toList());
    }

    /** The first point with a total value; null = none. */
    public DayValue firstValued() {
        return points.stream().filter(DayValue::valued).findFirst().orElse(null);
    }

    /** The last point with a total value; null = none. */
    public DayValue lastValued() {
        return points.stream().filter(DayValue::valued).reduce((a, b) -> b).orElse(null);
    }

    public int count(DayValue.Status status) {
        return (int) points.stream().filter(p -> p.status() == status).count();
    }

    public int valuedCount() {
        return points.size() - count(DayValue.Status.GAP);
    }

    /** Rule 4: cumulative P&amp;L of the last valued point - of the first; null with fewer than 2 valued points. */
    public BigDecimal rangePnl() {
        RangeBreakdown b = breakdown();
        return b == null ? null : b.rangePnl();
    }

    /** FEAT-066: the range P&amp;L by source, from the same two points; null with fewer than 2 valued points. */
    public RangeBreakdown breakdown() {
        return valuedCount() < 2 ? null : RangeBreakdown.of(firstValued(), lastValued());
    }
}
