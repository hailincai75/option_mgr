package com.optionmgr.statistics.service;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.period.domain.AnalysisPeriod;
import com.optionmgr.period.domain.AnalysisRange;
import com.optionmgr.period.service.FirstRecordService;
import com.optionmgr.statistics.domain.ExpirationWeeks;
import com.optionmgr.statistics.domain.PremiumStatistics;
import com.optionmgr.statistics.domain.RealizedStatistics;
import com.optionmgr.trade.domain.ClosedRecordFilter;
import com.optionmgr.trade.domain.ClosedRecordType;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.TradeFilter;
import com.optionmgr.trade.repository.OptionTradeRepository;
import com.optionmgr.trade.repository.OptionTradeSpecifications;
import com.optionmgr.trade.service.ClosedTradeService;
import com.optionmgr.trade.service.OptionPositionService;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-031: statistics charts of one account, computed on read. The realized records are exactly the closed-trades
 * rows ({@link ClosedTradeService}, FEAT-006 / 040) of the same range, so chart A / C equal the P&amp;L summary
 * (FEAT-008); chart F is the positions page replay ({@link OptionPositionService}, FEAT-003). "Today" is the New York
 * date of the injected clock.
 */
@Service
public class StatisticsService {

    private final ClosedTradeService closedTrades;
    private final OptionTradeRepository trades;
    private final OptionPositionService positions;
    private final FirstRecordService firstRecords;
    private final Clock clock;

    public StatisticsService(ClosedTradeService closedTrades, OptionTradeRepository trades,
                             OptionPositionService positions, FirstRecordService firstRecords, Clock clock) {
        this.closedTrades = closedTrades;
        this.trades = trades;
        this.positions = positions;
        this.firstRecords = firstRecords;
        this.clock = clock;
    }

    /**
     * Charts A - E of one range.
     *
     * @param startDate the period's start date, except for ALL: the 1st of the first month of the axis (null = none)
     */
    public record Statistics(AnalysisPeriod period, LocalDate startDate, RealizedStatistics.MonthlyRealized realized,
                             PremiumStatistics.MonthlyPremium premium, List<PnlSummary.SymbolGroup> bySymbol,
                             RealizedStatistics.WinLoss winLoss, RealizedStatistics.Endings endings) {
    }

    /** Chart F. */
    public record Weeks(LocalDate asOfDate, ExpirationWeeks.Result result) {
    }

    /**
     * @param customStart CUSTOM only (validated by the caller); null = no lower bound
     * @param customEnd   CUSTOM only; null = no upper bound
     */
    @Transactional(readOnly = true)
    public Statistics statistics(long accountId, AnalysisRange.Type type, LocalDate customStart,
                                 LocalDate customEnd) {
        LocalDate today = MarketTime.toLocal(clock.instant()).toLocalDate();
        AnalysisRange range = AnalysisRange.of(type, today, customStart, customEnd);

        List<RealizedStatistics.Record> records = closedTrades.all(accountId, new ClosedRecordFilter(new TradeFilter(
                        null, null, null, null, Set.of(), range.startDate(), range.endDate()), null)).stream()
                .map(StatisticsService::record).toList();
        List<PremiumStatistics.Trade> premiumTrades = trades.findAll(OptionTradeSpecifications.matching(accountId,
                        new TradeFilter(null, null, null, null, FirstRecordService.PREMIUM_ACTIONS, range.startDate(),
                                range.endDate()))).stream()
                .map(t -> new PremiumStatistics.Trade(t.getAction(), t.getNetAmount(), t.getTradedAt())).toList();

        List<LocalDate> dates = Stream.concat(records.stream().map(RealizedStatistics.Record::closedAt),
                        premiumTrades.stream().map(PremiumStatistics.Trade::tradedAt))
                .map(StatisticsService::nyDate).sorted().toList();
        List<YearMonth> axis = dates.isEmpty() ? range.months(null, null)
                : range.months(dates.get(0), dates.get(dates.size() - 1));
        AnalysisPeriod period = range.period(firstRecords.firstRecordDate(List.of(accountId)));
        LocalDate startDate = type != AnalysisRange.Type.ALL ? period.startDate()
                : axis.isEmpty() ? null : axis.get(0).atDay(1);
        return new Statistics(period, startDate, RealizedStatistics.monthly(records, axis),
                PremiumStatistics.monthly(premiumTrades, axis), RealizedStatistics.bySymbol(records),
                RealizedStatistics.winLoss(records), RealizedStatistics.endings(records));
    }

    /** Chart F: every current option position (incl. expired, unprocessed ones), as on the positions page. */
    @Transactional(readOnly = true)
    public Weeks expirationWeeks(long accountId) {
        OptionPositionService.PositionSummary ps = positions.currentPositions(accountId);
        List<ExpirationWeeks.Position> rows = ps.positions().stream()
                .map(p -> new ExpirationWeeks.Position(p.contract().expirationDate(), p.contracts(), p.frozenCash()))
                .toList();
        return new Weeks(ps.asOfDate(), ExpirationWeeks.of(rows, ps.asOfDate()));
    }

    private static RealizedStatistics.Record record(ClosedTradeService.ClosedRecordView v) {
        return switch (v) {
            case ClosedTradeService.ClosedTradeView o -> new RealizedStatistics.Record(ClosedRecordType.OPTION,
                    o.trade().trade().getAction(), o.symbol(), o.key().closedAt(), o.realizedPnl(),
                    o.figures().contracts());
            case ClosedTradeService.StockSaleView s -> new RealizedStatistics.Record(ClosedRecordType.STOCK, null,
                    s.symbol(), s.key().closedAt(), s.realizedPnl(), 0);
        };
    }

    private static LocalDate nyDate(Instant instant) {
        return MarketTime.toLocal(instant).toLocalDate();
    }
}
