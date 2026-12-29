package com.optionmgr.valuation.service;

import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.cash.service.NonTradeItemService;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.period.domain.AnalysisPeriod;
import com.optionmgr.period.domain.AnalysisRange;
import com.optionmgr.period.service.FirstRecordService;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.SymbolTable;
import com.optionmgr.trade.service.PnlSummaryService;
import com.optionmgr.valuation.domain.AllTimePnl;
import com.optionmgr.valuation.domain.RealizedPlusUnrealized;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-063: {@code GET /api/pnl-summary} = the realized summary (FEAT-008 / 040, unchanged) + the current unrealized
 * snapshot (exactly {@link UnrealizedValuationService#summary(List)}, the code behind
 * {@code GET /api/positions/unrealized-summary}, so FEAT-035 ALL and FEAT-062 adjusted contracts are included) + the
 * time of the last successful quote run + the all-time sums + the account fees, dividends and interest of the range
 * (FEAT-067 / FEAT-068, not part of any realized number) + the FEAT-069 additions + the dividends by symbol (FEAT-070).
 * The closed records are read once and the range is applied in memory, so the all-time and the ranged numbers agree.
 * Everything in one read-only transaction, so the realized and unrealized parts come from the same read.
 */
@Service
public class PnlWithUnrealizedService {

    private final PnlSummaryService realized;
    private final UnrealizedValuationService unrealized;
    private final QuoteQueryService quotes;
    private final NonTradeItemService nonTradeItems;
    private final FirstRecordService firstRecords;
    private final Clock clock;

    public PnlWithUnrealizedService(PnlSummaryService realized, UnrealizedValuationService unrealized,
                                    QuoteQueryService quotes, NonTradeItemService nonTradeItems,
                                    FirstRecordService firstRecords, Clock clock) {
        this.realized = realized;
        this.unrealized = unrealized;
        this.quotes = quotes;
        this.nonTradeItems = nonTradeItems;
        this.firstRecords = firstRecords;
        this.clock = clock;
    }

    /**
     * @param range                  the filter applied to the realized records, fees, dividends and interest
     * @param realizedPlusUnrealized null unless both dates are absent (Q339 A)
     * @param nonTrade               fees (FEAT-067), dividends and interest (FEAT-068) of the date range
     * @param afterFees              FEAT-067: the all-time total after fees, with dividends and interest; null with a
     *                               date bound or without fees
     * @param allTime                FEAT-069: the cumulative P&amp;L and its parts, whatever the range
     * @param monthSeries            FEAT-069: every month of the range, ascending, months without records included
     * @param symbolTable            FEAT-070: realized P&amp;L and dividends of the range by symbol
     */
    public record Result(AnalysisRange range, AnalysisPeriod period, PnlSummary realized,
                         UnrealizedValuationService.Summary unrealized, Instant quotesLastSuccessAt,
                         RealizedPlusUnrealized realizedPlusUnrealized, NonTradeItems.Totals nonTrade,
                         BigDecimal afterFees, AllTimePnl allTime, List<PnlSummary.MonthGroup> monthSeries,
                         SymbolTable symbolTable) {
    }

    /**
     * @param type      null = from the dates: ALL without any date, otherwise CUSTOM
     * @param startDate CUSTOM (or null type) only (validated by the caller); null = no lower bound
     * @param endDate   CUSTOM (or null type) only; null = no upper bound
     */
    @Transactional(readOnly = true)
    public Result summary(List<Long> accountIds, AnalysisRange.Type type, LocalDate startDate, LocalDate endDate) {
        LocalDate today = MarketTime.toLocal(clock.instant()).toLocalDate();
        AnalysisRange range = type == null ? AnalysisRange.ofDates(today, startDate, endDate)
                : AnalysisRange.of(type, today, startDate, endDate);
        List<PnlSummary.Entry> records = realized.entries(accountIds, null, null);
        PnlSummary all = PnlSummary.of(records);
        PnlSummary r = PnlSummary.of(records.stream().filter(e -> range.contains(nyDate(e))).toList());

        UnrealizedValuationService.Summary u = unrealized.summary(accountIds);
        Instant lastSuccess = quotes.lastSuccessAt();
        RealizedPlusUnrealized both = RealizedPlusUnrealized.of(r.total(), u.totals(),
                range.startDate() == null && range.endDate() == null);
        NonTradeItems items = nonTradeItems.items(accountIds);
        NonTradeItems.Totals nonTrade = items.totals(range.startDate(), range.endDate());

        LocalDate firstClose = records.stream().map(PnlWithUnrealizedService::nyDate).min(LocalDate::compareTo)
                .orElse(null);
        LocalDate lastClose = records.stream().map(PnlWithUnrealizedService::nyDate).max(LocalDate::compareTo)
                .orElse(null);
        LocalDate firstRelevant = Stream.of(firstClose, firstRecords.firstPremiumTradeDate(accountIds))
                .filter(Objects::nonNull).min(LocalDate::compareTo).orElse(null);
        return new Result(range, range.period(firstRecords.firstRecordDate(accountIds)), r, u, lastSuccess, both,
                nonTrade, both == null ? null : both.totalAfterFees(nonTrade),
                AllTimePnl.of(all.total(), u.totals(), items.totals(null, null)),
                r.monthSeries(range.months(firstRelevant, lastClose)),
                SymbolTable.of(r.symbolRanking(), items.dividendsBySymbol(range.startDate(), range.endDate())));
    }

    private static LocalDate nyDate(PnlSummary.Entry e) {
        return MarketTime.toLocal(e.closedAt()).toLocalDate();
    }
}
