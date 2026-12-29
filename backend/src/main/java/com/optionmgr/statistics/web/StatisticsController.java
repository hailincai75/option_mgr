package com.optionmgr.statistics.web;

import com.optionmgr.account.web.AccountRef;
import com.optionmgr.period.domain.AnalysisRange;
import com.optionmgr.period.web.PeriodPart;
import com.optionmgr.period.web.PeriodQuery;
import com.optionmgr.statistics.domain.ExpirationWeeks;
import com.optionmgr.statistics.domain.PremiumStatistics;
import com.optionmgr.statistics.domain.RealizedStatistics;
import com.optionmgr.statistics.service.StatisticsService;
import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * FEAT-031: statistics charts (read-only, one account; {@code X-Account-Id: ALL} is rejected by {@link AccountRef}
 * with ALL_ACCOUNTS_NOT_SUPPORTED, Q272). See docs/api/FEAT-031.md.
 */
@RestController
public class StatisticsController {

    private final StatisticsService service;

    public StatisticsController(StatisticsService service) {
        this.service = service;
    }

    // ------------------------------------------------------------------ GET /api/statistics

    public record MonthRealizedRow(String month, int closedCount, BigDecimal realizedPnl,
                                   BigDecimal cumulativeRealizedPnl) {
    }

    public record MonthlyRealizedPart(int closedCount, BigDecimal realizedPnlTotal, List<MonthRealizedRow> months) {
    }

    public record MonthPremiumRow(String month, int tradeCount, BigDecimal received, BigDecimal paid,
                                  BigDecimal net) {
    }

    public record MonthlyPremiumPart(int tradeCount, BigDecimal received, BigDecimal paid, BigDecimal net,
                                     List<MonthPremiumRow> months) {
    }

    public record TypePart(int closedCount, BigDecimal realizedPnl) {
        static TypePart of(PnlSummary.Group g) {
            return new TypePart(g.closedCount(), g.realizedPnl());
        }
    }

    public record SymbolRow(String symbol, int closedCount, BigDecimal realizedPnl, TypePart option,
                            TypePart stock) {
    }

    public record ExcludedRow(String reason, int count) {
    }

    public record BinRow(BigDecimal lower, BigDecimal upper, int count) {
    }

    public record HistogramPart(BigDecimal binWidth, List<BinRow> bins) {
    }

    public record WinLossPart(int includedCount, int excludedCount, List<ExcludedRow> excluded, int winCount,
                              int lossCount, int breakevenCount, BigDecimal winRatePercent, BigDecimal averageWin,
                              BigDecimal averageLoss, BigDecimal winLossRatio, BigDecimal largestWin,
                              BigDecimal largestLoss, HistogramPart histogram) {
    }

    public record EndingRow(String type, int contracts, int count, BigDecimal percent) {
    }

    public record EndingsPart(int totalContracts, int totalCount, List<EndingRow> byType) {
    }

    public record StatisticsResponse(String range, String startDate, String endDate, String asOfDate, PeriodPart period,
                                     MonthlyRealizedPart monthlyRealized, MonthlyPremiumPart monthlyPremium,
                                     List<SymbolRow> bySymbol, WinLossPart winLoss, EndingsPart endings) {
    }

    @GetMapping("/api/statistics")
    public StatisticsResponse statistics(AccountRef account, @RequestParam(required = false) String range,
                                         @RequestParam(required = false) String startDate,
                                         @RequestParam(required = false) String endDate) {
        PeriodQuery q = PeriodQuery.parse(range, startDate, endDate, AnalysisRange.Type.LAST_12_MONTHS);
        StatisticsService.Statistics s = service.statistics(account.id(), q.type(), q.startDate(), q.endDate());

        RealizedStatistics.MonthlyRealized r = s.realized();
        MonthlyRealizedPart realized = new MonthlyRealizedPart(r.closedCount(), r.realizedPnlTotal(),
                r.months().stream().map(m -> new MonthRealizedRow(m.month().toString(), m.closedCount(),
                        m.realizedPnl(), m.cumulativeRealizedPnl())).toList());

        PremiumStatistics.MonthlyPremium p = s.premium();
        MonthlyPremiumPart premium = new MonthlyPremiumPart(p.total().tradeCount(), p.total().received(),
                p.total().paid(), p.total().net(),
                p.months().stream().map(m -> new MonthPremiumRow(m.month().toString(), m.sums().tradeCount(),
                        m.sums().received(), m.sums().paid(), m.sums().net())).toList());

        List<SymbolRow> bySymbol = s.bySymbol().stream().map(g -> new SymbolRow(g.symbol(),
                g.breakdown().all().closedCount(), g.breakdown().all().realizedPnl(),
                TypePart.of(g.breakdown().option()), TypePart.of(g.breakdown().stock()))).toList();

        RealizedStatistics.WinLoss w = s.winLoss();
        WinLossPart winLoss = new WinLossPart(w.includedCount(), w.excludedCount(),
                w.excluded().stream().map(e -> new ExcludedRow(e.reason().name(), e.count())).toList(),
                w.winCount(), w.lossCount(), w.breakevenCount(), w.winRatePercent(), w.averageWin(),
                w.averageLoss(), w.winLossRatio(), w.largestWin(), w.largestLoss(),
                new HistogramPart(w.histogram().binWidth(), w.histogram().bins().stream()
                        .map(b -> new BinRow(b.lower(), b.upper(), b.count())).toList()));

        RealizedStatistics.Endings e = s.endings();
        EndingsPart endings = new EndingsPart(e.totalContracts(), e.totalCount(), e.byType().stream()
                .map(t -> new EndingRow(t.type().name(), t.contracts(), t.count(), t.percent())).toList());

        PeriodPart period = PeriodPart.of(s.period());
        return new StatisticsResponse(period.range(), date(s.startDate()), date(period.endDate()),
                period.asOfDate().toString(), period, realized, premium, bySymbol, winLoss, endings);
    }

    // ------------------------------------------------------------------ GET /api/statistics/expiration-weeks

    public record GroupPart(int positionCount, int contracts, BigDecimal frozen) {
        static GroupPart of(ExpirationWeeks.Group g) {
            return g == null ? null : new GroupPart(g.positionCount(), g.contracts(), g.frozen());
        }
    }

    public record WeekRow(String weekStart, String weekEnd, int positionCount, int contracts, BigDecimal frozen) {
    }

    public record ExpirationWeeksResponse(String asOfDate, int positionCount, int contracts, BigDecimal frozenTotal,
                                          GroupPart expiredUnprocessed, List<WeekRow> weeks) {
    }

    @GetMapping("/api/statistics/expiration-weeks")
    public ExpirationWeeksResponse expirationWeeks(AccountRef account) {
        StatisticsService.Weeks w = service.expirationWeeks(account.id());
        ExpirationWeeks.Result r = w.result();
        return new ExpirationWeeksResponse(w.asOfDate().toString(), r.total().positionCount(), r.total().contracts(),
                r.total().frozen(), GroupPart.of(r.expiredUnprocessed()),
                r.weeks().stream().map(k -> new WeekRow(k.weekStart().toString(), k.weekEnd().toString(),
                        k.group().positionCount(), k.group().contracts(), k.group().frozen())).toList());
    }

    private static String date(LocalDate d) {
        return d == null ? null : d.toString();
    }
}
