package com.optionmgr.stock.service;

import com.optionmgr.audit.domain.SideEffect;
import com.optionmgr.cash.domain.CashShortfallMessages;
import com.optionmgr.cash.domain.CashSourceType;
import com.optionmgr.cash.domain.InsertionCheck;
import com.optionmgr.cash.repository.CashLedgerEntryEntity;
import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.cash.service.NewLedgerEntry;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.LotMode;
import com.optionmgr.stock.domain.LotProblem;
import com.optionmgr.stock.domain.LotTake;
import com.optionmgr.stock.domain.SaleMatch;
import com.optionmgr.stock.domain.StockLot;
import com.optionmgr.stock.domain.StockMessages;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeFilter;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.stock.repository.StockTradeSpecifications;
import com.optionmgr.trade.repository.OptionTradeEntity;
import com.optionmgr.trade.repository.OptionTradeRepository;
import com.optionmgr.trade.service.CoverageService;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.Function;
import java.util.function.UnaryOperator;
import java.util.stream.Collectors;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-011: record a stock trade (buy / sell / transfer-in), read one back, list. Holdings (Q15) are checked by a
 * FIFO replay of the symbol's records, cash (Q68 / Q19) by the shared cash-ledger replay; both under the account's
 * cash lock, so checks and writes are serialized with every other cash-changing write of the account.
 */
@Service
public class StockTradeService {

    public static final String FUTURE_TIME_MESSAGE = "成交时间不能晚于当前时间";
    public static final String MISSING_TIME_MESSAGE = "成交时间不能为空";
    public static final String FUTURE_DATE_MESSAGE = "日期不能晚于今天";
    public static final String MISSING_DATE_MESSAGE = "日期不能为空";

    /** Ledger source types of stock records (they share the stock_trade id space). */
    public static final Set<CashSourceType> STOCK_SOURCE_TYPES = Set.of(CashSourceType.STOCK_BUY,
            CashSourceType.STOCK_SELL, CashSourceType.STOCK_FRACTION_CASH);

    /** Newest first, same instant: later entered first; FEAT-046 (Q229): then account id (ids are global). */
    static final Sort LIST_ORDER = Sort.by(Sort.Order.desc("tradedAt"), Sort.Order.desc("id"), Sort.Order.asc("accountId"));

    private final StockTradeRepository trades;
    private final CashLedgerService ledger;
    private final OptionTradeRepository optionTrades;
    private final CoverageService coverage;
    private final StockSellLotStore sellLots;
    private final StockSplitGuard splitGuard;
    private final com.optionmgr.trade.service.SplitOptionService splitOptions;
    private final Clock clock;

    public StockTradeService(StockTradeRepository trades, CashLedgerService ledger,
                             OptionTradeRepository optionTrades, CoverageService coverage,
                             StockSellLotStore sellLots, StockSplitGuard splitGuard,
                             com.optionmgr.trade.service.SplitOptionService splitOptions, Clock clock) {
        this.splitOptions = splitOptions;
        this.splitGuard = splitGuard;
        this.coverage = coverage;
        this.trades = trades;
        this.ledger = ledger;
        this.optionTrades = optionTrades;
        this.sellLots = sellLots;
        this.clock = clock;
    }

    /**
     * A new stock record whose request-level fields already passed validation (web layer).
     *
     * @param tradedAtLocal New York time of a BUY / SELL (ignored for TRANSFER_IN)
     * @param tradeDate     New York date of a TRANSFER_IN (ignored for BUY / SELL)
     * @param selectedLots  FEAT-054: lots a SELL takes (null = FIFO)
     */
    public record CreateCommand(StockTradeType type, String symbol, int shares, BigDecimal amount,
                                LocalDateTime tradedAtLocal, LocalDate tradeDate, String note,
                                List<LotTake> selectedLots) {
        public CreateCommand {
            Objects.requireNonNull(type, "type");
            Objects.requireNonNull(symbol, "symbol");
            Objects.requireNonNull(amount, "amount");
        }

        public CreateCommand(StockTradeType type, String symbol, int shares, BigDecimal amount,
                             LocalDateTime tradedAtLocal, LocalDate tradeDate, String note) {
            this(type, symbol, shares, amount, tradedAtLocal, tradeDate, note, null);
        }
    }

    /**
     * FEAT-054: the lots open right before an outflow.
     *
     * @param sellTradeId the edited SELL ({@code /{id}/lot-choices}), else null
     * @param mode        its stored mode, else null
     * @param selected    shares it currently takes per lot id (empty for a new outflow)
     */
    public record LotChoices(String symbol, Long sellTradeId, LotMode mode, Instant tradedAt, List<StockLot> lots,
                             Map<Long, Integer> selected) {
    }

    /**
     * A record with what is derived on read.
     *
     * @param ledgerEntryId its cash ledger entry (BUY / SELL), null for TRANSFER_IN
     * @param sale          FIFO match of a SELL under the current history; FEAT-028: for a FRACTION_CASH its
     *                      fractional share's cost and realized P&amp;L (no lots); empty otherwise
     * @param split         FEAT-028: a SPLIT's outcome, or the outcome of a FRACTION_CASH's split
     * @param fractionCash  FEAT-028: a SPLIT's FRACTION_CASH record (settled), else null
     */
    public record StockTradeView(StockTradeEntity trade, Long ledgerEntryId, Optional<SaleMatch> sale,
                                 Optional<com.optionmgr.stock.domain.SplitOutcome> split,
                                 StockTradeEntity fractionCash,
                                 List<com.optionmgr.trade.domain.SplitOption> options) {

        public StockTradeView {
            options = options == null ? List.of() : List.copyOf(options);
        }

        public StockTradeView(StockTradeEntity trade, Long ledgerEntryId, Optional<SaleMatch> sale,
                              Optional<com.optionmgr.stock.domain.SplitOutcome> split, StockTradeEntity fractionCash) {
            this(trade, ledgerEntryId, sale, split, fractionCash, List.of());
        }

        public StockTradeView(StockTradeEntity trade, Long ledgerEntryId, Optional<SaleMatch> sale) {
            this(trade, ledgerEntryId, sale, Optional.empty(), null);
        }

        /** FEAT-028: the fractional share of a SPLIT / FRACTION_CASH (empty without one). */
        public Optional<com.optionmgr.stock.domain.SplitOutcome.Fraction> fraction() {
            return split.flatMap(com.optionmgr.stock.domain.SplitOutcome::fraction);
        }

        public BigDecimal cashChange() {
            return trade.getType().cashChange(trade.getAmount());
        }
    }

    public record StockTradePage(List<StockTradeView> items, int page, int size, long totalItems, int totalPages) {
    }

    @Transactional
    public StockTradeView create(long accountId, CreateCommand cmd) {
        Instant tradedAt = resolveTime(cmd.type(), cmd.tradedAtLocal(), cmd.tradeDate(), clock);
        BigDecimal amount = Money.of(cmd.amount());
        String note = blankToNull(cmd.note());

        ledger.lockAccount(accountId);
        splitGuard.checkStockLock(accountId, cmd.symbol(), tradedAt); // FEAT-028 R7
        StockRecord pending = new StockRecord(StockRecord.NOT_YET_ENTERED, cmd.type(), tradedAt, cmd.shares(), amount,
                note, cmd.selectedLots(), cmd.selectedLots() == null ? LotMode.FIFO : LotMode.SPECIFIED);
        SaleMatch match = null;
        if (cmd.type() == StockTradeType.SELL) {
            match = checkHoldings(accountId, cmd.symbol(), records -> {
                List<StockRecord> all = new ArrayList<>(records);
                all.add(pending);
                return all;
            }, StockRecord.NOT_YET_ENTERED, "补录").step(StockRecord.NOT_YET_ENTERED)
                    .flatMap(StockReplay.Step::sale).orElseThrow();
            // FEAT-039: E2 at the sale (covered shares cannot be sold), then E3 for later points
            CoverageService.Snapshot snapshot = coverage.snapshot(accountId, cmd.symbol(),
                    CoverageService.Proposal.stock(records -> {
                        List<StockRecord> all = new ArrayList<>(records);
                        all.add(pending);
                        return all;
                    }));
            coverage.checkSale(snapshot, StockRecord.NOT_YET_ENTERED, cmd.shares());
            coverage.checkInvariant(snapshot, tradedAt, "补录");
        }
        if (cmd.type() == StockTradeType.BUY) {
            InsertionCheck check = ledger.checkInsertion(accountId, tradedAt, cmd.type().cashChange(amount),
                    Money.ZERO);
            check.firstViolation().ifPresent(v -> {
                throw new ApiException(ErrorCode.CASH_INSUFFICIENT, CashShortfallMessages.insufficientAt(amount, v));
            });
        }

        StockTradeEntity saved = trades.save(new StockTradeEntity(accountId, cmd.type(), cmd.symbol(), cmd.shares(),
                amount, tradedAt, note, clock.instant()));
        Long ledgerEntryId = null;
        Optional<CashSourceType> source = cmd.type().ledgerSource();
        if (source.isPresent()) {
            CashLedgerEntryEntity entry = ledger.append(new NewLedgerEntry(accountId, tradedAt, source.get(),
                    saved.getId(), cmd.type().cashChange(amount), Money.ZERO,
                    cmd.type().describe(cmd.shares(), cmd.symbol()), note));
            ledgerEntryId = entry.getId();
        }
        if (match != null) {
            sellLots.replace(accountId, saved.getId(), match.mode(), match.takes()); // FEAT-054 (Q296 A)
        }
        coverage.includeLegacy(accountId, cmd.symbol()); // FEAT-039 Q101: more shares may cover legacy lots
        return views(accountId, List.of(saved)).get(0);
    }

    @Transactional(readOnly = true)
    public StockTradeView get(long accountId, long id) {
        return views(accountId, List.of(find(accountId, id))).get(0);
    }

    /** Newest first (same instant: later entry first), 1-based page. */
    @Transactional(readOnly = true)
    public StockTradePage list(long accountId, StockTradeFilter filter, int page, int size) {
        return list(List.of(accountId), filter, page, size);
    }

    /**
     * FEAT-046: one page of the records of several accounts - one database query over all of them (pagination of
     * the merged list); each row is computed in its own account (FIFO per account + symbol, Q53), page order kept.
     */
    @Transactional(readOnly = true)
    public StockTradePage list(List<Long> accountIds, StockTradeFilter filter, int page, int size) {
        Page<StockTradeEntity> result = trades.findAll(StockTradeSpecifications.matching(accountIds, filter),
                PageRequest.of(page - 1, size, LIST_ORDER));
        List<StockTradeEntity> rows = result.getContent();
        Map<Long, List<StockTradeEntity>> byAccount = new java.util.LinkedHashMap<>();
        rows.forEach(t -> byAccount.computeIfAbsent(t.getAccountId(), a -> new ArrayList<>()).add(t));
        Map<Long, StockTradeView> byId = new HashMap<>();
        byAccount.forEach((accountId, part) -> views(accountId, part).forEach(v -> byId.put(v.trade().getId(), v)));
        return new StockTradePage(rows.stream().map(t -> byId.get(t.getId())).toList(), page, size,
                result.getTotalElements(), result.getTotalPages());
    }

    StockTradeEntity find(long accountId, long id) {
        return trades.findByIdAndAccountId(id, accountId)
                .orElseThrow(() -> ApiException.notFound("Stock trade " + id + " not found"));
    }

    /** Views of some records of one account: one ledger query, one FIFO replay per symbol that has a sale. */
    @Transactional(readOnly = true)
    public List<StockTradeView> views(long accountId, List<StockTradeEntity> page) {
        Map<Long, CashLedgerEntryEntity> entries = ledger.findBySources(accountId, STOCK_SOURCE_TYPES,
                page.stream().map(StockTradeEntity::getId).toList());
        Map<String, StockReplay.History> histories = new HashMap<>();
        for (String symbol : page.stream().filter(t -> t.getType().isSale() || t.getType().isFromSplit())
                .map(StockTradeEntity::getSymbol).collect(Collectors.toSet())) {
            histories.put(symbol, StockReplay.replay(records(accountId, symbol)));
        }
        // FEAT-028: the settled cash of the splits on the page
        Map<Long, StockTradeEntity> cashBySplit = new HashMap<>();
        List<Long> splitIds = page.stream().filter(t -> t.getType() == StockTradeType.SPLIT)
                .map(StockTradeEntity::getId).toList();
        Map<Long, List<com.optionmgr.trade.domain.SplitOption>> optionsBySplit = new HashMap<>();
        if (!splitIds.isEmpty()) {
            trades.findBySplitTradeIdIn(splitIds).forEach(c -> cashBySplit.put(c.getSplitTradeId(), c));
            optionsBySplit.putAll(splitOptions.saved(splitIds)); // FEAT-062
        }
        return page.stream().map(t -> {
            Long entryId = Optional.ofNullable(entries.get(t.getId())).map(CashLedgerEntryEntity::getId).orElse(null);
            if (t.getType() == StockTradeType.SPLIT) {
                return new StockTradeView(t, entryId, Optional.empty(),
                        histories.get(t.getSymbol()).step(t.getId()).flatMap(StockReplay.Step::split),
                        cashBySplit.get(t.getId()), optionsBySplit.get(t.getId()));
            }
            if (t.getType() == StockTradeType.FRACTION_CASH) {
                Optional<com.optionmgr.stock.domain.SplitOutcome> split = histories.get(t.getSymbol())
                        .step(t.getSplitTradeId()).flatMap(StockReplay.Step::split);
                Optional<SaleMatch> sale = split.flatMap(com.optionmgr.stock.domain.SplitOutcome::fraction)
                        .map(f -> new SaleMatch(List.of(), f.cost(), Money.of(t.getAmount()).subtract(f.cost())));
                return new StockTradeView(t, entryId, sale, split, null);
            }
            return new StockTradeView(t, entryId, t.getType().isSale()
                    ? histories.get(t.getSymbol()).step(t.getId()).flatMap(StockReplay.Step::sale)
                    : Optional.empty());
        }).toList();
    }

    /** The account's records of a symbol as replay input. */
    public List<StockRecord> records(long accountId, String symbol) {
        return sellLots.records(trades.findByAccountIdAndSymbolOrderByTradedAtAscIdAsc(accountId, symbol));
    }

    /**
     * FEAT-054: lots open right before an outflow of {@code symbol} at {@code tradedAt} - a new one (entered after the
     * records at that time) or, with {@code sellTradeId}, that stored SELL (left out of the replay; its entry order).
     */
    @Transactional(readOnly = true)
    public LotChoices lotChoices(long accountId, String symbol, Instant tradedAt, Long sellTradeId) {
        List<StockRecord> records = records(accountId, symbol);
        if (sellTradeId == null) {
            return new LotChoices(symbol, null, null, tradedAt,
                    StockReplay.openLotsBefore(records, tradedAt, StockRecord.NOT_YET_ENTERED), Map.of());
        }
        StockRecord self = records.stream().filter(r -> r.id() == sellTradeId).findFirst().orElseThrow();
        List<StockRecord> others = records.stream().filter(r -> r.id() != sellTradeId).toList();
        Map<Long, Integer> selected = new HashMap<>();
        if (self.selection() != null) {
            self.selection().forEach(t -> selected.put(t.lotId(), t.shares()));
        } else {
            StockReplay.replay(records).step(sellTradeId).flatMap(StockReplay.Step::sale)
                    .ifPresent(m -> m.lots().forEach(l -> selected.put(l.sourceId(), l.shares())));
        }
        return new LotChoices(symbol, sellTradeId, self.mode(), tradedAt,
                StockReplay.openLotsBefore(others, tradedAt, sellTradeId), selected);
    }

    /**
     * Q15 and (FEAT-054) the outflows' lots: replays the symbol's records after {@code change}. The {@code subjectId}
     * record is checked first - holdings ("持股不足：…"), then its selected lots (rule 3, {@code STOCK_LOTS_INVALID});
     * then every other outflow in replay order: holdings ("{@code verb}后 … 将超过当时持股 …", a stored call assignment /
     * put exercise "{@code verb}后 … 的被指派 … 请先删除该被指派"), then its stored lots (rule 6,
     * "{@code verb}后，… 选中的批次 … 当时只剩 50 股").
     *
     * @return the replay after the change (no problem in it)
     */
    public StockReplay.History checkHoldings(long accountId, String symbol, UnaryOperator<List<StockRecord>> change,
                                             long subjectId, String verb) {
        return checkHoldings(accountId, symbol, change, subjectId, verb,
                step -> StockMessages.saleExceedsHolding(symbol, step));
    }

    /** As above; the {@code subjectId} record's own holdings violation is worded by {@code subjectMessage}. */
    public StockReplay.History checkHoldings(long accountId, String symbol, UnaryOperator<List<StockRecord>> change,
                                             long subjectId, String verb,
                                             Function<StockReplay.Step, String> subjectMessage) {
        List<StockRecord> before = records(accountId, symbol);
        List<StockRecord> after = change.apply(before);
        StockReplay.History history = StockReplay.replay(after);
        Map<Long, StockRecord> afterById = new HashMap<>();
        after.forEach(r -> afterById.put(r.id(), r));
        Map<Long, StockRecord> beforeById = new HashMap<>();
        before.forEach(r -> beforeById.put(r.id(), r));

        Optional<StockReplay.Step> subject = history.step(subjectId);
        if (subject.isPresent()) {
            StockReplay.Step s = subject.get();
            if (s.violated()) {
                throw new ApiException(ErrorCode.SHARES_INSUFFICIENT, subjectMessage.apply(s));
            }
            s.lotProblem().ifPresent(p -> {
                throw new ApiException(ErrorCode.STOCK_LOTS_INVALID,
                        StockMessages.selectionProblem(symbol, s.record(), p, afterById.get(p.lotId())));
            });
        }
        for (StockReplay.Step step : history.steps()) {
            if (step.record().id() == subjectId) {
                continue;
            }
            if (step.violated()) {
                String message;
                if (step.record().type().isGenerated()) {
                    // FEAT-041 call assignment / FEAT-014 put exercise
                    OptionTradeEntity assignment = assignmentOf(step.record().id());
                    message = StockMessages.laterRecordExceedsHolding(verb, assignment.getAction().displayName(),
                            assignment.getContracts(), assignment.contract().label(), step);
                } else {
                    message = StockMessages.laterSaleExceedsHolding(verb, symbol, step);
                }
                throw new ApiException(ErrorCode.SHARES_INSUFFICIENT, message);
            }
            if (step.lotProblem().isPresent()) {
                LotProblem p = step.lotProblem().get();
                StockRecord lot = afterById.get(p.lotId());
                boolean deleted = lot == null;
                throw new ApiException(ErrorCode.STOCK_LOTS_INVALID, StockMessages.storedSelectionProblem(verb,
                        outflowLabel(symbol, step.record()), p, deleted ? beforeById.get(p.lotId()) : lot, deleted));
            }
        }
        return history;
    }

    /** FEAT-054: "2026-11-24 10:00 卖出 QRTV 100 股" or "… 被指派 3 张 QRTV 2026-12-18 7 C（交出 300 股）". */
    private String outflowLabel(String symbol, StockRecord outflow) {
        if (!outflow.type().isGenerated()) {
            return StockMessages.saleLabel(symbol, outflow);
        }
        OptionTradeEntity option = assignmentOf(outflow.id());
        return StockMessages.optionOutflowLabel(option.getAction().displayName(), option.getContracts(),
                option.contract().label(), outflow);
    }

    /**
     * FEAT-041 (Q42 extended): the stored call assignments (ASSIGN_SELL records) of a symbol whose delivered shares'
     * cost (FIFO sold cost) differs after {@code change}, as audit side effects "被指派 #4 交出成本 2,550.00 → 2,350.00".
     * Records removed by the change are not reported.
     */
    public List<SideEffect> assignedSaleCostEffects(long accountId, String symbol,
                                                    UnaryOperator<List<StockRecord>> change) {
        List<StockRecord> current = records(accountId, symbol);
        if (current.stream().noneMatch(r -> r.type().isSale() && r.type().isGenerated())) {
            return List.of();
        }
        StockReplay.History before = StockReplay.replay(current);
        StockReplay.History after = StockReplay.replay(change.apply(current));
        List<SideEffect> effects = new ArrayList<>();
        for (StockReplay.Step b : before.steps()) {
            if (!b.record().type().isSale() || !b.record().type().isGenerated() || b.sale().isEmpty()) {
                continue;
            }
            Optional<SaleMatch> a = after.step(b.record().id()).flatMap(StockReplay.Step::sale);
            BigDecimal was = b.sale().get().soldCost();
            if (a.isPresent() && a.get().soldCost().compareTo(was) != 0) {
                OptionTradeEntity assignment = assignmentOf(b.record().id());
                effects.add(new SideEffect(assignment.getId(), assignment.getAction().name(),
                        assignment.contract().label(),
                        SideEffect.SOLD_COST, Money.display(was), Money.display(a.get().soldCost())));
            }
        }
        return effects;
    }

    /** The ASG / EXR option record that generated the stock record {@code stockTradeId}. */
    private OptionTradeEntity assignmentOf(long stockTradeId) {
        Long optionTradeId = trades.findById(stockTradeId).map(StockTradeEntity::getOptionTradeId)
                .orElseThrow(() -> new IllegalStateException("stock trade " + stockTradeId + " has no assignment"));
        return optionTrades.findById(optionTradeId)
                .orElseThrow(() -> new IllegalStateException("assignment " + optionTradeId + " missing"));
    }

    /**
     * The stored time of a record: BUY / SELL = New York time (required, not later than now); TRANSFER_IN = 00:00
     * New York of its date (required, not later than today in New York, Q86).
     *
     * @throws ApiException VALIDATION_ERROR on the time field
     */
    static Instant resolveTime(StockTradeType type, LocalDateTime tradedAtLocal, LocalDate tradeDate, Clock clock) {
        Instant now = clock.instant();
        if (type == StockTradeType.TRANSFER_IN) {
            if (tradeDate == null) {
                throw fieldError("tradeDate", MISSING_DATE_MESSAGE);
            }
            if (tradeDate.isAfter(StockTimes.marketDate(now))) {
                throw fieldError("tradeDate", FUTURE_DATE_MESSAGE);
            }
            return StockTimes.transferInstant(tradeDate);
        }
        if (tradedAtLocal == null) {
            throw fieldError("tradedAtLocal", MISSING_TIME_MESSAGE);
        }
        Instant tradedAt = MarketTime.toInstant(tradedAtLocal);
        if (tradedAt.isAfter(now)) {
            throw fieldError("tradedAtLocal", FUTURE_TIME_MESSAGE);
        }
        return tradedAt;
    }

    static String blankToNull(String note) {
        return note == null || note.isBlank() ? null : note;
    }

    private static ApiException fieldError(String field, String message) {
        return new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed",
                List.of(new ErrorResponse.FieldError(field, message)));
    }
}
