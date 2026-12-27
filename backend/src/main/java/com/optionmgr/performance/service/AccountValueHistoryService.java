package com.optionmgr.performance.service;

import com.optionmgr.account.web.AccountScope;
import com.optionmgr.calendar.domain.TradingCalendar;
import com.optionmgr.calendar.service.TradingCalendarService;
import com.optionmgr.cash.domain.CashSourceType;
import com.optionmgr.cash.repository.CashLedgerEntryRepository;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.performance.domain.AccountHistory;
import com.optionmgr.performance.domain.ClosePrices;
import com.optionmgr.performance.domain.PerformanceRange;
import com.optionmgr.performance.domain.TradingDays;
import com.optionmgr.performance.domain.ValueCurve;
import com.optionmgr.quote.repository.OptionQuoteCloseRepository;
import com.optionmgr.quote.repository.UnderlyingQuoteCloseRepository;
import com.optionmgr.stock.service.StockPositionService;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.repository.ExpirationAdjustmentEntity;
import com.optionmgr.trade.repository.ExpirationAdjustmentRepository;
import com.optionmgr.trade.service.AdjustedContractService;
import com.optionmgr.trade.service.OptionPositionService;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-064: the account value history, computed on read from the current records and the stored close prices (rule 5:
 * nothing of it is stored). The whole history is always computed (first / last valued dates), then cut to the range.
 */
@Service
public class AccountValueHistoryService {

    /** Calendar days read before the first record: more than 5 trading days in any calendar. */
    private static final int CARRY_LOOKBACK_DAYS = 21;

    private final CashLedgerEntryRepository ledger;
    private final OptionPositionService options;
    private final StockPositionService stocks;
    private final AdjustedContractService adjusted;
    private final ExpirationAdjustmentRepository expirationAdjustments;
    private final UnderlyingQuoteCloseRepository underlyingCloses;
    private final OptionQuoteCloseRepository optionCloses;
    private final TradingCalendarService calendar;
    private final Clock clock;

    public AccountValueHistoryService(CashLedgerEntryRepository ledger, OptionPositionService options,
                                      StockPositionService stocks, AdjustedContractService adjusted,
                                      ExpirationAdjustmentRepository expirationAdjustments,
                                      UnderlyingQuoteCloseRepository underlyingCloses,
                                      OptionQuoteCloseRepository optionCloses, TradingCalendarService calendar,
                                      Clock clock) {
        this.ledger = ledger;
        this.options = options;
        this.stocks = stocks;
        this.adjusted = adjusted;
        this.expirationAdjustments = expirationAdjustments;
        this.underlyingCloses = underlyingCloses;
        this.optionCloses = optionCloses;
        this.calendar = calendar;
        this.clock = clock;
    }

    /**
     * @param all    every point of the history
     * @param inRange the points of {@code range}
     */
    public record Result(LocalDate asOfDate, PerformanceRange range, ValueCurve all, ValueCurve inRange) {
    }

    /**
     * @param accounts    by id ascending
     * @param customStart CUSTOM only (validated by the caller)
     * @param customEnd   CUSTOM only
     */
    @Transactional(readOnly = true)
    public Result history(List<AccountScope.Member> accounts, PerformanceRange.Type type, LocalDate customStart,
                          LocalDate customEnd) {
        LocalDateTime now = MarketTime.toLocal(clock.instant());
        LocalDate today = now.toLocalDate();
        List<AccountHistory> histories = accounts.stream().map(this::load).toList();
        LocalDate first = ValueCurve.firstRecordDate(histories);
        ValueCurve curve = new ValueCurve(List.of());
        if (first != null && !first.isAfter(today)) {
            LocalDate from = first.minusDays(CARRY_LOOKBACK_DAYS);
            TradingCalendar cal = calendar.calendar();
            TradingDays days = TradingDays.between(from, today, cal::isTradingDay);
            ClosePrices prices = new ClosePrices(days);
            underlyingCloses.findBySnapshotDateBetween(from, today)
                    .forEach(e -> prices.add(e.getSymbol(), e.toClosePrice()));
            optionCloses.findBySnapshotDateBetween(from, today)
                    .forEach(e -> prices.add(e.contract(), e.toClosePrice()));
            curve = ValueCurve.of(histories, prices, days, now);
        }
        PerformanceRange range = PerformanceRange.resolve(type, today, first, customStart, customEnd);
        return new Result(today, range, curve, curve.within(range));
    }

    private AccountHistory load(AccountScope.Member account) {
        long id = account.id();
        List<AccountHistory.CashEntry> cash = ledger.findAllByAccountIdOrderByOccurredAtAscIdAsc(id).stream()
                .map(e -> new AccountHistory.CashEntry(e.getOccurredAt(), e.getAmount(),
                        e.getSourceType() == CashSourceType.DEPOSIT || e.getSourceType() == CashSourceType.WITHDRAWAL))
                .toList();
        Map<ContractKey, ContractKey> oldContracts = expirationAdjustments.findByAccountId(id).stream()
                .collect(Collectors.toMap(ExpirationAdjustmentEntity::newContract,
                        ExpirationAdjustmentEntity::oldContract));
        return new AccountHistory(id, account.name(), cash, options.replayInput(id), stocks.bySymbol(id),
                adjusted.byAccount(id), oldContracts);
    }
}
