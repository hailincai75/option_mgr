package com.optionmgr.statistics.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.trade.domain.ClosedRecordType;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** FEAT-031 pure calculations (Q273 - Q283). Fictional tickers. */
class StatisticsDomainTest {

    static final LocalDate TODAY = LocalDate.of(2026, 11, 24);

    // ------------------------------------------------------------------ range / month axis

    @Test
    void rangesResolveAgainstToday() {
        StatisticsRange last12 = StatisticsRange.resolve(StatisticsRange.Type.LAST_12_MONTHS, TODAY, null, null, null);
        assertThat(last12.startDate()).isEqualTo("2025-12-01");
        assertThat(last12.endDate()).isEqualTo(TODAY);
        assertThat(last12.months()).hasSize(12).startsWith(YearMonth.of(2025, 12)).endsWith(YearMonth.of(2026, 11));

        StatisticsRange year = StatisticsRange.resolve(StatisticsRange.Type.THIS_YEAR, TODAY, null, null, null);
        assertThat(year.startDate()).isEqualTo("2026-01-01");
        assertThat(year.months()).hasSize(11);

        StatisticsRange all = StatisticsRange.resolve(StatisticsRange.Type.ALL, TODAY, null, null,
                LocalDate.of(2026, 9, 2));
        assertThat(all.startDate()).isEqualTo("2026-09-01");
        assertThat(all.months()).containsExactly(YearMonth.of(2026, 9), YearMonth.of(2026, 10),
                YearMonth.of(2026, 11));

        StatisticsRange empty = StatisticsRange.resolve(StatisticsRange.Type.ALL, TODAY, null, null, null);
        assertThat(empty.startDate()).isNull();
        assertThat(empty.months()).isEmpty();

        StatisticsRange custom = StatisticsRange.resolve(StatisticsRange.Type.CUSTOM, TODAY,
                LocalDate.of(2026, 10, 1), LocalDate.of(2027, 1, 31), null);
        assertThat(custom.months()).hasSize(4);
    }

    @Test
    void lastTwelveMonthsInJanuary() {
        StatisticsRange r = StatisticsRange.resolve(StatisticsRange.Type.LAST_12_MONTHS, LocalDate.of(2027, 1, 3),
                null, null, null);
        assertThat(r.startDate()).isEqualTo("2026-02-01");
        assertThat(r.months()).hasSize(12);
    }

    // ------------------------------------------------------------------ scenario S records

    static Instant ny(String local) {
        return java.time.LocalDateTime.parse(local).atZone(java.time.ZoneId.of("America/New_York")).toInstant();
    }

    static RealizedStatistics.Record opt(TradeAction a, String sym, String nyTime, String pnl, int contracts) {
        return new RealizedStatistics.Record(ClosedRecordType.OPTION, a, sym, ny(nyTime), new BigDecimal(pnl),
                contracts);
    }

    static RealizedStatistics.Record stock(String sym, String nyTime, String pnl) {
        return new RealizedStatistics.Record(ClosedRecordType.STOCK, null, sym, ny(nyTime), new BigDecimal(pnl), 0);
    }

    static List<RealizedStatistics.Record> scenarioS() {
        return new ArrayList<>(List.of(
                opt(TradeAction.BTC, "IXQZ", "2026-09-10T10:00", "80.00", 1),
                opt(TradeAction.STC, "QRTL", "2026-10-05T10:00", "-120.00", 2),
                opt(TradeAction.EXP, "ZVNX", "2026-10-16T16:00", "90.00", 1),
                opt(TradeAction.ASG, "IXQZ", "2026-10-16T16:00", "0.00", 1),
                opt(TradeAction.ASG, "IXQZ", "2026-11-20T16:00", "0.00", 1),
                stock("IXQZ", "2026-11-20T16:00", "235.00")));
    }

    @Test
    void monthlyRealizedWithCumulative() {
        List<YearMonth> axis = List.of(YearMonth.of(2026, 8), YearMonth.of(2026, 9), YearMonth.of(2026, 10),
                YearMonth.of(2026, 11));
        RealizedStatistics.MonthlyRealized m = RealizedStatistics.monthly(scenarioS(), axis);
        assertThat(m.closedCount()).isEqualTo(6);
        assertThat(m.realizedPnlTotal()).isEqualByComparingTo("285.00");
        assertThat(m.months()).extracting(r -> r.month() + " " + r.closedCount() + " " + r.realizedPnl() + " "
                + r.cumulativeRealizedPnl()).containsExactly("2026-08 0 0.00 0.00", "2026-09 1 80.00 80.00",
                "2026-10 3 -30.00 50.00", "2026-11 2 235.00 285.00");
    }

    @Test
    void lateNightCloseBelongsToNewYorkMonth() {
        var r = List.of(opt(TradeAction.BTC, "IXQZ", "2026-10-31T23:30", "10.00", 1));
        var m = RealizedStatistics.monthly(r, List.of(YearMonth.of(2026, 10), YearMonth.of(2026, 11)));
        assertThat(m.months().get(0).closedCount()).isEqualTo(1);
        assertThat(m.months().get(1).closedCount()).isZero();
    }

    @Test
    void bySymbolHighestFirstTiesBySymbol() {
        List<RealizedStatistics.Record> records = scenarioS();
        records.add(opt(TradeAction.BTC, "AAAQ", "2026-10-01T10:00", "90.00", 1));
        assertThat(RealizedStatistics.bySymbol(records)).extracting(g -> g.symbol() + " "
                + g.breakdown().all().closedCount() + " " + g.breakdown().all().realizedPnl() + " "
                + g.breakdown().option().realizedPnl() + "/" + g.breakdown().stock().realizedPnl())
                .containsExactly("IXQZ 4 315.00 80.00/235.00", "AAAQ 1 90.00 90.00/0.00", "ZVNX 1 90.00 90.00/0.00",
                        "QRTL 1 -120.00 -120.00/0.00");
    }

    @Test
    void winLossOfScenarioS() {
        RealizedStatistics.WinLoss w = RealizedStatistics.winLoss(scenarioS());
        // FEAT-061 Q330: assignment / exercise rows are counted like any other closing record
        assertThat(w.includedCount()).isEqualTo(6);
        assertThat(w.excludedCount()).isZero();
        assertThat(w.excluded()).isEmpty();
        assertThat(w.winCount()).isEqualTo(3);
        assertThat(w.lossCount()).isEqualTo(1);
        assertThat(w.breakevenCount()).isEqualTo(2);
        assertThat(w.winRatePercent()).hasToString("50.0");
        assertThat(w.averageWin()).hasToString("135.00");
        assertThat(w.averageLoss()).hasToString("-120.00");
        assertThat(w.winLossRatio()).hasToString("1.13");
        assertThat(w.largestWin()).hasToString("235.00");
        assertThat(w.largestLoss()).hasToString("-120.00");
        assertThat(w.histogram().binWidth().toPlainString()).isEqualTo("50");
        assertThat(w.histogram().bins()).extracting(b -> b.lower().toPlainString() + ".." + b.upper().toPlainString()
                + "=" + b.count()).containsExactly("-150..-100=1", "-100..-50=0", "-50..0=0", "0..50=2", "50..100=2",
                "100..150=0", "150..200=0", "200..250=1");
    }

    @Test
    void breakevenCountsInDenominatorAndAssignmentExerciseAreIncluded() {
        var w = RealizedStatistics.winLoss(List.of(
                opt(TradeAction.BTC, "IXQZ", "2026-10-01T10:00", "0.00", 1),
                opt(TradeAction.STC, "IXQZ", "2026-10-02T10:00", "30.00", 1),
                opt(TradeAction.EXR, "IXQZ", "2026-10-16T16:00", "0.00", 1),
                opt(TradeAction.ASG, "IXQZ", "2026-10-16T16:00", "0.00", 1)));
        assertThat(w.includedCount()).isEqualTo(4);
        assertThat(w.breakevenCount()).isEqualTo(3);
        assertThat(w.winRatePercent()).hasToString("25.0");
        assertThat(w.averageLoss()).isNull();
        assertThat(w.winLossRatio()).isNull();
        assertThat(w.largestLoss()).isNull();
        assertThat(w.excludedCount()).isZero();
        assertThat(w.excluded()).isEmpty();
        // 0.00 falls in [0, 10)
        assertThat(w.histogram().binWidth().toPlainString()).isEqualTo("10");
        assertThat(w.histogram().bins().get(0).lower().toPlainString()).isEqualTo("0");
        assertThat(w.histogram().bins().get(0).count()).isEqualTo(3);
        assertThat(w.histogram().bins()).hasSize(4);
    }

    @Test
    void feat061_assignmentWinAndExerciseLossAreCounted() {
        var w = RealizedStatistics.winLoss(List.of(
                opt(TradeAction.ASG, "ZEXA", "2026-12-18T16:00", "150.00", 1),
                opt(TradeAction.EXR, "ZEXA", "2026-12-18T16:00", "-460.00", 3)));
        assertThat(w.includedCount()).isEqualTo(2);
        assertThat(w.winCount()).isEqualTo(1);
        assertThat(w.lossCount()).isEqualTo(1);
        assertThat(w.largestWin()).hasToString("150.00");
        assertThat(w.largestLoss()).hasToString("-460.00");
        assertThat(w.excludedCount()).isZero();
        assertThat(w.excluded()).isEmpty();
    }

    @Test
    void emptyWinLoss() {
        var w = RealizedStatistics.winLoss(List.of());
        assertThat(w.includedCount()).isZero();
        assertThat(w.winRatePercent()).isNull();
        assertThat(w.averageWin()).isNull();
        assertThat(w.largestWin()).isNull();
        assertThat(w.histogram().binWidth()).isNull();
        assertThat(w.histogram().bins()).isEmpty();
    }

    @Test
    void histogramWidthSeries() {
        assertThat(List.of(0, 1, 2, 3, 4, 5, 6).stream().map(i -> RealizedStatistics.binWidth(i).toPlainString()))
                .containsExactly("10", "20", "50", "100", "200", "500", "1000");
        // custom-range example: -120 .. 90 needs 50 (20 would give 11 bins)
        var h = RealizedStatistics.histogram(List.of(new BigDecimal("-120.00"), new BigDecimal("90.00")));
        assertThat(h.binWidth().toPlainString()).isEqualTo("50");
        assertThat(h.bins()).hasSize(5);
        // a value exactly on a boundary goes to the upper bin (left-closed)
        var b = RealizedStatistics.histogram(List.of(new BigDecimal("-10.00"), new BigDecimal("50.00")));
        assertThat(b.binWidth().toPlainString()).isEqualTo("10");
        assertThat(b.bins()).hasSize(7);
        assertThat(b.bins().get(0).lower().toPlainString()).isEqualTo("-10");
        assertThat(b.bins().get(6).lower().toPlainString()).isEqualTo("50");
        assertThat(b.bins().get(6).count()).isEqualTo(1);
    }

    @Test
    void endingsByContracts() {
        var e = RealizedStatistics.endings(scenarioS());
        assertThat(e.totalContracts()).isEqualTo(6);
        assertThat(e.totalCount()).isEqualTo(5);
        assertThat(e.byType()).extracting(t -> t.type() + " " + t.contracts() + " " + t.count() + " " + t.percent())
                .containsExactly("CLOSE 3 2 50.0", "EXPIRE 1 1 16.7", "ASSIGN 2 2 33.3", "EXERCISE 0 0 0.0");
        var empty = RealizedStatistics.endings(List.of());
        assertThat(empty.byType()).hasSize(4).allSatisfy(t -> assertThat(t.percent()).isNull());
    }

    // ------------------------------------------------------------------ chart B

    @Test
    void monthlyPremium() {
        List<PremiumStatistics.Trade> trades = List.of(
                new PremiumStatistics.Trade(TradeAction.STO, new BigDecimal("120.00"), ny("2026-09-02T10:00")),
                new PremiumStatistics.Trade(TradeAction.BTC, new BigDecimal("40.00"), ny("2026-09-10T10:00")),
                new PremiumStatistics.Trade(TradeAction.BTO, new BigDecimal("300.00"), ny("2026-09-15T10:00")),
                new PremiumStatistics.Trade(TradeAction.STC, new BigDecimal("180.00"), ny("2026-10-05T10:00")));
        var p = PremiumStatistics.monthly(trades, List.of(YearMonth.of(2026, 9), YearMonth.of(2026, 10),
                YearMonth.of(2026, 11)));
        assertThat(p.total().tradeCount()).isEqualTo(4);
        assertThat(p.total().received()).hasToString("300.00");
        assertThat(p.total().paid()).hasToString("340.00");
        assertThat(p.total().net()).hasToString("-40.00");
        assertThat(p.months()).extracting(m -> m.month() + " " + m.sums().tradeCount() + " " + m.sums().received()
                + " " + m.sums().paid() + " " + m.sums().net())
                .containsExactly("2026-09 3 120.00 340.00 -220.00", "2026-10 1 180.00 0.00 180.00",
                        "2026-11 0 0.00 0.00 0.00");
    }

    // ------------------------------------------------------------------ chart F

    @Test
    void expirationWeeks() {
        var r = ExpirationWeeks.of(List.of(
                new ExpirationWeeks.Position(LocalDate.of(2026, 12, 18), 1, new BigDecimal("4500.00")),
                new ExpirationWeeks.Position(LocalDate.of(2027, 1, 15), 2, new BigDecimal("5000.00")),
                new ExpirationWeeks.Position(LocalDate.of(2026, 12, 18), 1, new BigDecimal("0.00")),
                new ExpirationWeeks.Position(LocalDate.of(2026, 10, 16), 1, new BigDecimal("3000.00")),
                // today (Tuesday) is this week, Sunday expiry too, Monday yesterday is expired
                new ExpirationWeeks.Position(TODAY, 1, new BigDecimal("100.00")),
                new ExpirationWeeks.Position(LocalDate.of(2026, 11, 29), 1, new BigDecimal("0.00")),
                new ExpirationWeeks.Position(LocalDate.of(2026, 11, 23), 3, new BigDecimal("10.00"))), TODAY);
        assertThat(r.total()).isEqualTo(new ExpirationWeeks.Group(7, 10, new BigDecimal("12610.00")));
        assertThat(r.expiredUnprocessed()).isEqualTo(new ExpirationWeeks.Group(2, 4, new BigDecimal("3010.00")));
        assertThat(r.weeks()).extracting(w -> w.weekStart() + "~" + w.weekEnd() + " " + w.group().positionCount()
                + " " + w.group().contracts() + " " + w.group().frozen()).containsExactly(
                "2026-11-23~2026-11-29 2 2 100.00", "2026-12-14~2026-12-20 2 2 4500.00",
                "2027-01-11~2027-01-17 1 2 5000.00");

        var none = ExpirationWeeks.of(List.of(), TODAY);
        assertThat(none.total().positionCount()).isZero();
        assertThat(none.total().frozen()).hasToString("0.00");
        assertThat(none.expiredUnprocessed()).isNull();
        assertThat(none.weeks()).isEmpty();
    }
}
