package com.optionmgr.valuation.service;

import com.optionmgr.cash.domain.AccountFees;
import com.optionmgr.cash.service.AccountFeeService;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.period.domain.AnalysisPeriod;
import com.optionmgr.period.domain.AnalysisRange;
import com.optionmgr.period.service.FirstRecordService;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.trade.domain.PnlSummary;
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
 * time of the last successful quote run + the all-time sums + the account fees of the range (FEAT-067, not part of any
 * realized number) + the FEAT-069 additions. The closed records are read once and the range is applied in memory, so
 * the all-time and the ranged numbers agree. Everything in one read-only transaction, so the realized
 * and unrealized parts come from the same read.
 */
@Service
public class PnlWithUnrealizedService {

    private final PnlSummaryService realized;
    private final UnrealizedValuationService unrealized;
    private final QuoteQueryService quotes;
    private final AccountFeeService fees;
    private final FirstRecordService firstRecords;
    private final Clock clock;

    public PnlWithUnrealizedService(PnlSummaryService realized, UnrealizedValuationService unrealized,
                                    QuoteQueryService quotes, AccountFeeService fees,
                                    FirstRecordService firstRecords, Clock clock) {
        this.realized = realized;
        this.unrealized = unrealized;
        this.quotes = quotes;
        this.fees = fees;
        this.firstRecords = firstRecords;
        this.clock = clock;
    }

    /**
     * @param range                  the filter applied to the realized records and the fees
     * @param realizedPlusUnrealized null unless both dates are absent (Q339 A)
     * @param accountFees            FEAT-067: -(fees of the date range); null = none
     * @param afterFees              FEAT-067: the all-time total after fees; null with a date bound or without fees
     * @param allTime                FEAT-069: the cumulative P&amp;L and its parts, whatever the range
     * @param monthSeries            FEAT-069: every month of the range, ascending, months without records included
     */
    public record Result(AnalysisRange range, AnalysisPeriod period, PnlSummary realized, UnrealizedValuationService.Summary unrealized,
                         Instant quotesLastSuccessAt, RealizedPlusUnrealized realizedPlusUnrealized,
                         BigDecimal accountFees, BigDecimal afterFees, AllTimePnl allTime,
                         List<PnlSummary.MonthGroup> monthSeries) {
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
        AccountFees allFees = fees.fees(accountIds);
        BigDecimal accountFees = allFees.total(range.startDate(), range.endDate());

        LocalDate firstClose = records.stream().map(PnlWithUnrealizedService::nyDate).min(LocalDate::compareTo)
                .orElse(null);
        LocalDate lastClose = records.stream().map(PnlWithUnrealizedService::nyDate).max(LocalDate::compareTo)
                .orElse(null);
        LocalDate firstRelevant = Stream.of(firstClose, firstRecords.firstPremiumTradeDate(accountIds))
                .filter(Objects::nonNull).min(LocalDate::compareTo).orElse(null);
        return new Result(range, range.period(firstRecords.firstRecordDate(accountIds)), r, u, lastSuccess, both,
                accountFees, both == null ? null : both.totalAfterFees(accountFees),
                AllTimePnl.of(all.total(), u.totals(), allFees.total(null, null)),
                r.monthSeries(range.months(firstRelevant, lastClose)));
    }

    private static LocalDate nyDate(PnlSummary.Entry e) {
        return MarketTime.toLocal(e.closedAt()).toLocalDate();
    }
}
