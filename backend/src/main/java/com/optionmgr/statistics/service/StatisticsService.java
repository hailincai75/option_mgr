package com.optionmgr.statistics.service;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.statistics.domain.ExpirationWeeks;
import com.optionmgr.statistics.domain.PremiumStatistics;
import com.optionmgr.statistics.domain.RealizedStatistics;
import com.optionmgr.statistics.domain.StatisticsRange;
import com.optionmgr.trade.domain.ClosedRecordFilter;
import com.optionmgr.trade.domain.ClosedRecordType;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.trade.domain.TradeFilter;
import com.optionmgr.trade.repository.OptionTradeRepository;
import com.optionmgr.trade.repository.OptionTradeSpecifications;
import com.optionmgr.trade.service.ClosedTradeService;
import com.optionmgr.trade.service.OptionPositionService;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.EnumSet;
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

    /** Q280: the trades carrying premium. */
    static final Set<TradeAction> PREMIUM_ACTIONS =
            EnumSet.of(TradeAction.BTO, TradeAction.STO, TradeAction.BTC, TradeAction.STC);

    private final ClosedTradeService closedTrades;
    private final OptionTradeRepository trades;
    private final OptionPositionService positions;
    private final Clock clock;

    public StatisticsService(ClosedTradeService closedTrades, OptionTradeRepository trades,
                             OptionPositionService positions, Clock clock) {
        this.closedTrades = closedTrades;
        this.trades = trades;
        this.positions = positions;
        this.clock = clock;
    }

    /** Charts A - E of one range. */
    public record Statistics(StatisticsRange range, LocalDate asOfDate, RealizedStatistics.MonthlyRealized realized,
                             PremiumStatistics.MonthlyPremium premium, List<PnlSummary.SymbolGroup> bySymbol,
                             RealizedStatistics.WinLoss winLoss, RealizedStatistics.Endings endings) {
    }

    /** Chart F. */
    public record Weeks(LocalDate asOfDate, ExpirationWeeks.Result result) {
    }

    /**
     * @param customStart CUSTOM only (validated by the caller: present and not after {@code customEnd})
     * @param customEnd   CUSTOM only
     */
    @Transactional(readOnly = true)
    public Statistics statistics(long accountId, StatisticsRange.Type type, LocalDate customStart,
                                 LocalDate customEnd) {
        LocalDate today = MarketTime.toLocal(clock.instant()).toLocalDate();
        // ALL reads every record; its start date depends on the earliest record
        StatisticsRange bounded = type == StatisticsRange.Type.ALL ? null
                : StatisticsRange.resolve(type, today, customStart, customEnd, null);
        LocalDate start = bounded == null ? null : bounded.startDate();
        LocalDate end = bounded == null ? null : bounded.endDate();

        List<RealizedStatistics.Record> records = closedTrades.all(accountId, new ClosedRecordFilter(
                        new TradeFilter(null, null, null, null, Set.of(), start, end), null)).stream()
                .map(StatisticsService::record).toList();
        List<PremiumStatistics.Trade> premiumTrades = trades.findAll(OptionTradeSpecifications.matching(accountId,
                        new TradeFilter(null, null, null, null, PREMIUM_ACTIONS, start, end))).stream()
                .map(t -> new PremiumStatistics.Trade(t.getAction(), t.getNetAmount(), t.getTradedAt())).toList();

        StatisticsRange range = bounded;
        YearMonth lastMonth;
        if (bounded == null) {
            List<LocalDate> dates = Stream.concat(
                    records.stream().map(RealizedStatistics.Record::closedAt),
                    premiumTrades.stream().map(PremiumStatistics.Trade::tradedAt))
                    .map(StatisticsService::nyDate).sorted().toList();
            range = StatisticsRange.resolve(type, today, null, null, dates.isEmpty() ? null : dates.get(0));
            // never leave a record off the axis (no record should be later than today)
            YearMonth endMonth = YearMonth.from(today);
            YearMonth latest = dates.isEmpty() ? endMonth : YearMonth.from(dates.get(dates.size() - 1));
            lastMonth = latest.isAfter(endMonth) ? latest : endMonth;
        } else {
            lastMonth = YearMonth.from(bounded.endDate());
        }
        List<YearMonth> axis = range.months(lastMonth);
        return new Statistics(range, today, RealizedStatistics.monthly(records, axis),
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
