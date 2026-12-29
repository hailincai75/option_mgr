package com.optionmgr.trade.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.YearMonth;
import java.util.List;
import org.junit.jupiter.api.Test;

/** FEAT-069: the month series with empty months and the symbol ranking (Q274, Q365). Fictional tickers. */
class PnlSummaryRowsTest {

    static PnlSummary.Entry e(ClosedRecordType type, String symbol, String at, String pnl) {
        return new PnlSummary.Entry(type, symbol, Instant.parse(at), new BigDecimal(pnl));
    }

    @Test
    void monthSeries_isEveryMonthOfTheAxis_ascending() {
        PnlSummary s = PnlSummary.of(List.of(
                e(ClosedRecordType.OPTION, "ZEXA", "2026-10-20T15:00:00Z", "98.70"),
                // 23:30 New York on 10-31
                e(ClosedRecordType.STOCK, "ZEXA", "2026-11-01T03:30:00Z", "-10.00"),
                e(ClosedRecordType.OPTION, "QRTV", "2026-12-10T15:00:00Z", "-80.30")));
        List<YearMonth> axis = List.of(YearMonth.of(2026, 9), YearMonth.of(2026, 10), YearMonth.of(2026, 11),
                YearMonth.of(2026, 12));
        List<PnlSummary.MonthGroup> series = s.monthSeries(axis);
        assertThat(series).extracting(m -> m.month() + " " + m.breakdown().all().closedCount() + " "
                        + m.breakdown().all().realizedPnl() + " " + m.breakdown().option().realizedPnl() + "/"
                        + m.breakdown().stock().realizedPnl())
                .containsExactly("2026-09 0 0.00 0.00/0.00", "2026-10 2 88.70 98.70/-10.00",
                        "2026-11 0 0.00 0.00/0.00", "2026-12 1 -80.30 -80.30/0.00");
        assertThat(series).containsAll(s.byMonth());
        assertThat(s.monthSeries(List.of())).isEmpty();
    }

    @Test
    void symbolRanking_byTheTotal_tiesBySymbol() {
        PnlSummary s = PnlSummary.of(List.of(
                e(ClosedRecordType.OPTION, "ZEXA", "2026-10-20T15:00:00Z", "50.00"),
                e(ClosedRecordType.STOCK, "MNOX", "2026-10-20T15:00:00Z", "50.00"),
                e(ClosedRecordType.OPTION, "QRTV", "2026-10-20T15:00:00Z", "-20.00"),
                e(ClosedRecordType.STOCK, "QRTV", "2026-10-20T15:00:00Z", "70.00"),
                e(ClosedRecordType.OPTION, "AAAQ", "2026-10-20T15:00:00Z", "-1.00"),
                e(ClosedRecordType.OPTION, "TOPQ", "2026-10-20T15:00:00Z", "100.00")));
        assertThat(s.symbolRanking()).extracting(PnlSummary.SymbolGroup::symbol)
                .containsExactly("TOPQ", "MNOX", "QRTV", "ZEXA", "AAAQ");
        assertThat(s.symbolRanking()).containsExactlyInAnyOrderElementsOf(s.bySymbol());
        assertThat(PnlSummary.of(List.of()).symbolRanking()).isEmpty();
    }
}
