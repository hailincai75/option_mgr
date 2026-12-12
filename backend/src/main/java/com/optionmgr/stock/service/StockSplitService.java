package com.optionmgr.stock.service;

import com.optionmgr.audit.domain.AuditObjectType;
import com.optionmgr.audit.domain.AuditOperation;
import com.optionmgr.audit.domain.FieldChanges;
import com.optionmgr.audit.service.AuditService;
import com.optionmgr.cash.domain.CashMovement;
import com.optionmgr.cash.domain.CashReplay;
import com.optionmgr.cash.domain.CashShortfallMessages;
import com.optionmgr.cash.domain.CashSourceType;
import com.optionmgr.cash.domain.ReplayStep;
import com.optionmgr.cash.repository.CashLedgerEntryEntity;
import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.cash.service.NewLedgerEntry;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.SplitMessages;
import com.optionmgr.stock.domain.SplitOutcome;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.domain.StockSplitRatio;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.service.CoverageService;
import com.optionmgr.trade.service.SplitOptionService;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-028: stock splits / reverse splits (preview, save, note edit, delete) and the cash received for a split's
 * fractional share (enter, edit, delete). Writes hold the account's cash lock; every figure is derived by the stock
 * replay ({@link StockReplay}), nothing about the split's outcome is stored.
 */
@Service
public class StockSplitService {

    private static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");
    private static final long MAX_SHARES = 10_000_000L;
    private static final LocalTime OPEN = LocalTime.of(9, 30);

    private final StockTradeService stocks;
    private final StockTradeRepository trades;
    private final CashLedgerService ledger;
    private final AuditService audit;
    private final CoverageService coverage;
    private final StockSplitGuard guard;
    private final SplitOptionService splitOptions;
    private final Clock clock;

    public StockSplitService(StockTradeService stocks, StockTradeRepository trades, CashLedgerService ledger,
                             AuditService audit, CoverageService coverage, StockSplitGuard guard,
                             SplitOptionService splitOptions, Clock clock) {
        this.splitOptions = splitOptions;
        this.stocks = stocks;
        this.trades = trades;
        this.ledger = ledger;
        this.audit = audit;
        this.coverage = coverage;
        this.guard = guard;
        this.clock = clock;
    }

    /** A split to preview / save; request-level fields (symbol, ratio) already validated by the web layer. */
    public record SplitCommand(String symbol, LocalDate effectiveDate, StockSplitRatio ratio, String note,
                               List<SplitOptionService.Requested> optionAdjustments) {
        public SplitCommand {
            Objects.requireNonNull(symbol, "symbol");
            Objects.requireNonNull(effectiveDate, "effectiveDate");
            Objects.requireNonNull(ratio, "ratio");
            optionAdjustments = optionAdjustments == null ? List.of() : List.copyOf(optionAdjustments);
        }

        public SplitCommand(String symbol, LocalDate effectiveDate, StockSplitRatio ratio, String note) {
            this(symbol, effectiveDate, ratio, note, List.of());
        }
    }

    /** A checked split: its outcome and (FEAT-062) its option side. */
    public record Checked(SplitOutcome outcome, SplitOptionService.Plan options) {
    }

    /** Cash received for a fractional share. */
    public record FractionCashCommand(BigDecimal amount, LocalDate receivedDate, String note) {
        public FractionCashCommand {
            Objects.requireNonNull(amount, "amount");
            Objects.requireNonNull(receivedDate, "receivedDate");
        }
    }

    // ------------------------------------------------------------------ split

    /** Checks 1-7 of the save, nothing written; the outcome has splitId NOT_YET_ENTERED. */
    @Transactional
    public Checked preview(long accountId, SplitCommand cmd) {
        ledger.lockAccount(accountId);
        return check(accountId, cmd, true);
    }

    @Transactional
    public StockTradeService.StockTradeView create(long accountId, SplitCommand cmd) {
        ledger.lockAccount(accountId);
        Checked checked = check(accountId, cmd, false);
        Instant at = StockTimes.splitInstant(cmd.effectiveDate());
        StockTradeEntity saved = trades.save(StockTradeEntity.split(accountId, cmd.symbol(), cmd.ratio(),
                at, StockTradeService.blankToNull(cmd.note()), clock.instant()));
        trades.flush();
        splitOptions.apply(accountId, saved.getId(), at, checked.options()); // FEAT-062
        return stocks.views(accountId, List.of(saved)).get(0);
    }

    @Transactional(readOnly = true)
    public StockTradeService.StockTradeView get(long accountId, long id) {
        return stocks.views(accountId, List.of(findSplit(accountId, id))).get(0);
    }

    /**
     * Rule 11: the note only. {@code effectiveDate} / {@code ratio} / {@code symbol} when given must equal the stored
     * ones.
     */
    @Transactional
    public StockTradeService.StockTradeView updateNote(long accountId, long id, String note, String symbol,
                                                       LocalDate effectiveDate, Integer ratioOld, Integer ratioNew) {
        ledger.lockAccount(accountId);
        StockTradeEntity split = findSplit(accountId, id);
        StockSplitRatio ratio = split.splitRatio();
        if ((symbol != null && !com.optionmgr.trade.domain.Symbols.normalize(symbol).equals(split.getSymbol()))
                || (effectiveDate != null && !effectiveDate.equals(StockTimes.marketDate(split.getTradedAt())))
                || (ratioOld != null && ratioOld != ratio.ratioOld())
                || (ratioNew != null && ratioNew != ratio.ratioNew())) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_NOT_EDITABLE, SplitMessages.NOT_EDITABLE);
        }
        String newNote = StockTradeService.blankToNull(note);
        if (Objects.equals(newNote, split.getNote())) {
            throw new ApiException(ErrorCode.NO_CHANGES, StockTradeEditService.NO_CHANGES_MESSAGE);
        }
        Optional<SplitOutcome> outcome = outcome(accountId, split);
        Map<String, Object> before = splitSnapshot(split, outcome);
        split.changeNote(newNote);
        split.markAudited();
        trades.flush();
        Map<String, Object> after = splitSnapshot(split, outcome);
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.UPDATE, AuditObjectType.STOCK_TRADE,
                id, splitSummary(split), before, after,
                new FieldChanges().compare("note", "备注", (String) before.get("note"), (String) after.get("note"))
                        .list(), List.of()));
        return stocks.views(accountId, List.of(split)).get(0);
    }

    /** Rule 12 (Q322): the latest split only, nothing after it, its fractional share not settled. */
    @Transactional
    public void delete(long accountId, long id) {
        ledger.lockAccount(accountId);
        StockTradeEntity split = findSplit(accountId, id);
        String symbol = split.getSymbol();
        List<StockTradeEntity> all = trades.findByAccountIdAndSymbolOrderByTradedAtAscIdAsc(accountId, symbol);
        Optional<StockTradeEntity> later = all.stream()
                .filter(t -> t.getType() != StockTradeType.FRACTION_CASH && t.getId() != id
                        && t.getTradedAt().isAfter(split.getTradedAt()))
                .findFirst();
        if (later.isPresent()) {
            StockTradeEntity l = later.get();
            String label = l.getType() == StockTradeType.SPLIT
                    ? SplitMessages.splitLabel(StockTimes.marketDate(l.getTradedAt()), l.splitRatio())
                    : SplitMessages.recordLabel(l.getType(), l.getTradedAt(), l.getShares());
            throw new ApiException(ErrorCode.STOCK_SPLIT_NOT_DELETABLE, SplitMessages.notDeletable(symbol, label));
        }
        Optional<StockTradeEntity> cash = fractionCash(id);
        if (cash.isPresent()) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_FRACTION_SETTLED, SplitMessages.fractionSettled(symbol,
                    StockTimes.marketDate(cash.get().getTradedAt()), cash.get().getAmount()));
        }
        // FEAT-062: adjusted contracts unused, restored old contracts replay
        String verb = SplitMessages.deleteVerb(split.splitRatio());
        CoverageService.SplitOptions restored = splitOptions.checkDelete(accountId, id, verb);
        // FEAT-039 E3: calls opened after the split may need its shares (no stock record can come later)
        coverage.checkInvariant(coverage.snapshot(accountId, symbol, CoverageService.Proposal.stock(
                records -> records.stream().filter(r -> r.id() != id).toList()).withSplitOptions(restored)),
                split.getTradedAt(), "删除");
        Map<String, Object> before = splitSnapshot(split, outcome(accountId, split));
        before.put("options", SplitOptionService.auditOptions(splitOptions.saved(id)));
        splitOptions.remove(accountId, id);
        trades.delete(split);
        trades.flush();
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.DELETE, AuditObjectType.STOCK_TRADE,
                id, splitSummary(split), before, null, List.of(), List.of()));
    }

    /** R1, R2, then 2-7 of the contract's save order (FEAT-062 steps 3-6); returns the outcome of the new split. */
    private Checked check(long accountId, SplitCommand cmd, boolean preview) {
        Instant now = clock.instant();
        LocalDate today = StockTimes.marketDate(now);
        if (cmd.effectiveDate().isAfter(today)) {
            throw fieldError("effectiveDate", SplitMessages.effectiveDateFuture(today));
        }
        if (cmd.effectiveDate().equals(today) && MarketTime.toLocal(now).toLocalTime().isBefore(OPEN)) {
            throw fieldError("effectiveDate", SplitMessages.BEFORE_OPEN);
        }
        String symbol = cmd.symbol();
        Instant at = StockTimes.splitInstant(cmd.effectiveDate());
        List<StockTradeEntity> splits = guard.splits(accountId, symbol);
        if (splits.stream().anyMatch(s -> s.getTradedAt().equals(at))) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_DUPLICATE,
                    SplitMessages.duplicate(symbol, cmd.effectiveDate()));
        }
        Optional<StockTradeEntity> laterSplit = splits.stream().filter(s -> s.getTradedAt().isAfter(at))
                .reduce((a, b) -> b);
        if (laterSplit.isPresent()) {
            throw StockSplitGuard.locked(symbol, laterSplit.get());
        }
        List<StockRecord> records = stocks.records(accountId, symbol);
        long held = StockReplay.openLotsBefore(records, at, StockRecord.NOT_YET_ENTERED).stream()
                .mapToLong(com.optionmgr.stock.domain.StockLot::remainingShares).sum();
        if (held == 0) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_NO_SHARES, SplitMessages.noShares(symbol, at));
        }
        long after = held * cmd.ratio().ratioNew() / cmd.ratio().ratioOld();
        if (after > MAX_SHARES) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_SHARES_TOO_LARGE, SplitMessages.tooManyShares(symbol, after));
        }
        String verb = SplitMessages.recordVerb(cmd.ratio());
        // FEAT-062 steps 3-5 (R6 no longer applies)
        SplitOptionService.Plan options = splitOptions.plan(accountId, symbol, at, cmd.ratio().ratioOld(),
                cmd.ratio().ratioNew(), cmd.optionAdjustments(), verb, preview);
        StockRecord pending = StockRecord.split(StockRecord.NOT_YET_ENTERED, at, cmd.ratio());
        UnaryOperator<List<StockRecord>> change = rs -> {
            List<StockRecord> all = new ArrayList<>(rs);
            all.add(pending);
            return all;
        };
        StockReplay.History history = stocks.checkHoldings(accountId, symbol, change, StockRecord.NOT_YET_ENTERED,
                verb);
        coverage.checkInvariant(coverage.snapshot(accountId, symbol, CoverageService.Proposal.stock(change)
                .withSplitOptions(options.coverage())), at, verb);
        return new Checked(history.step(StockRecord.NOT_YET_ENTERED).flatMap(StockReplay.Step::split).orElseThrow(),
                options);
    }

    // ------------------------------------------------------------------ fraction cash

    @Transactional
    public StockTradeService.StockTradeView createFractionCash(long accountId, long splitId, FractionCashCommand cmd) {
        ledger.lockAccount(accountId);
        StockTradeEntity split = findSplit(accountId, splitId);
        Instant receivedAt = checkReceived(split, cmd.receivedDate());
        SplitOutcome.Fraction fraction = outcome(accountId, split).flatMap(SplitOutcome::fraction)
                .orElseThrow(() -> new ApiException(ErrorCode.STOCK_SPLIT_NO_FRACTION, SplitMessages.NO_FRACTION));
        if (fractionCash(splitId).isPresent()) {
            throw new ApiException(ErrorCode.STOCK_SPLIT_FRACTION_ALREADY_SETTLED, SplitMessages.ALREADY_SETTLED);
        }
        BigDecimal amount = Money.of(cmd.amount());
        String note = StockTradeService.blankToNull(cmd.note());
        StockTradeEntity saved = trades.save(StockTradeEntity.fractionCash(accountId, split.getSymbol(), splitId,
                amount, receivedAt, note, clock.instant()));
        ledger.append(new NewLedgerEntry(accountId, receivedAt, CashSourceType.STOCK_FRACTION_CASH, saved.getId(),
                amount, Money.ZERO, cashDescription(split, fraction), note));
        trades.flush();
        return stocks.views(accountId, List.of(saved)).get(0);
    }

    @Transactional
    public StockTradeService.StockTradeView updateFractionCash(long accountId, long splitId, FractionCashCommand cmd) {
        ledger.lockAccount(accountId);
        StockTradeEntity split = findSplit(accountId, splitId);
        StockTradeEntity cash = fractionCash(splitId).orElseThrow(
                () -> new ApiException(ErrorCode.STOCK_SPLIT_FRACTION_NOT_SETTLED, SplitMessages.NOT_SETTLED));
        Instant receivedAt = checkReceived(split, cmd.receivedDate());
        BigDecimal amount = Money.of(cmd.amount());
        String note = StockTradeService.blankToNull(cmd.note());
        if (amount.compareTo(cash.getAmount()) == 0 && receivedAt.equals(cash.getTradedAt())
                && Objects.equals(note, cash.getNote())) {
            throw new ApiException(ErrorCode.NO_CHANGES, StockTradeEditService.NO_CHANGES_MESSAGE);
        }
        CashLedgerEntryEntity entry = entryOf(cash);
        rejectNegative(ledger.replayWithChanges(accountId, Map.of(entry.getId(),
                new CashMovement(receivedAt, entry.getId(), amount, Money.ZERO)), Set.of()), "修改");
        StockTradeService.StockTradeView beforeView = stocks.views(accountId, List.of(cash)).get(0);
        Map<String, Object> before = cashSnapshot(beforeView);
        SplitOutcome.Fraction fraction = beforeView.fraction().orElseThrow();
        cash.update(0, amount, receivedAt, note);
        cash.markAudited();
        ledger.updateEntry(accountId, entry.getId(), receivedAt, CashSourceType.STOCK_FRACTION_CASH, amount,
                Money.ZERO, cashDescription(split, fraction), note);
        trades.flush();
        StockTradeService.StockTradeView afterView = stocks.views(accountId, List.of(cash)).get(0);
        Map<String, Object> after = cashSnapshot(afterView);
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.UPDATE, AuditObjectType.STOCK_TRADE,
                cash.getId(), cashSummary(beforeView), before, after, new FieldChanges()
                .compare("amount", "金额", Money.display((BigDecimal) before.get("amount")),
                        Money.display((BigDecimal) after.get("amount")))
                .compare("receivedDate", "到账日期", (String) before.get("receivedDate"),
                        (String) after.get("receivedDate"))
                .compare("note", "备注", (String) before.get("note"), (String) after.get("note")).list(), List.of()));
        return afterView;
    }

    @Transactional
    public void deleteFractionCash(long accountId, long splitId) {
        ledger.lockAccount(accountId);
        findSplit(accountId, splitId);
        StockTradeEntity cash = fractionCash(splitId).orElseThrow(
                () -> new ApiException(ErrorCode.STOCK_SPLIT_FRACTION_NOT_SETTLED, SplitMessages.NOT_SETTLED));
        CashLedgerEntryEntity entry = entryOf(cash);
        rejectNegative(ledger.replayWithChanges(accountId, Map.of(), Set.of(entry.getId())), "删除");
        StockTradeService.StockTradeView view = stocks.views(accountId, List.of(cash)).get(0);
        Map<String, Object> before = cashSnapshot(view);
        ledger.deleteEntry(accountId, entry.getId());
        trades.delete(cash);
        trades.flush();
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.DELETE, AuditObjectType.STOCK_TRADE,
                cash.getId(), cashSummary(view), before, null, List.of(), List.of()));
    }

    /** R10 and "not later than today" (today itself allowed even before 16:00); the record time = 16:00 New York. */
    private Instant checkReceived(StockTradeEntity split, LocalDate receivedDate) {
        LocalDate effective = StockTimes.marketDate(split.getTradedAt());
        if (receivedDate.isBefore(effective)) {
            throw fieldError("receivedDate", SplitMessages.receivedBeforeEffective(effective));
        }
        if (receivedDate.isAfter(StockTimes.marketDate(clock.instant()))) {
            throw fieldError("receivedDate", SplitMessages.RECEIVED_DATE_FUTURE);
        }
        return StockTimes.fractionCashInstant(receivedDate);
    }

    // ------------------------------------------------------------------ helpers

    private StockTradeEntity findSplit(long accountId, long id) {
        return trades.findByIdAndAccountId(id, accountId).filter(t -> t.getType() == StockTradeType.SPLIT)
                .orElseThrow(() -> ApiException.notFound("Stock split " + id + " not found"));
    }

    private Optional<StockTradeEntity> fractionCash(long splitId) {
        return trades.findBySplitTradeIdIn(List.of(splitId)).stream().findFirst();
    }

    private Optional<SplitOutcome> outcome(long accountId, StockTradeEntity split) {
        return StockReplay.replay(stocks.records(accountId, split.getSymbol())).step(split.getId())
                .flatMap(StockReplay.Step::split);
    }

    private CashLedgerEntryEntity entryOf(StockTradeEntity cash) {
        CashLedgerEntryEntity e = ledger.findBySources(cash.getAccountId(), Set.of(CashSourceType.STOCK_FRACTION_CASH),
                List.of(cash.getId())).get(cash.getId());
        if (e == null) {
            throw new IllegalStateException("ledger entry missing for fraction cash " + cash.getId());
        }
        return e;
    }

    private static void rejectNegative(List<ReplayStep> steps, String verb) {
        CashReplay.firstViolation(steps).ifPresent(v -> {
            throw new ApiException(ErrorCode.CASH_INSUFFICIENT, CashShortfallMessages.afterChange(verb, v));
        });
    }

    /** "零股现金 0.5000 股 ZEXA（合股 8 : 1）". */
    static String cashDescription(StockTradeEntity split, SplitOutcome.Fraction fraction) {
        return "零股现金 " + fraction.shares().display().toPlainString() + " 股 " + split.getSymbol() + "（"
                + split.splitRatio().label() + "）";
    }

    /** "合股 ZEXA 8 : 1（生效日 2026-12-07）". */
    private static String splitSummary(StockTradeEntity split) {
        StockSplitRatio r = split.splitRatio();
        return r.kindLabel() + " " + split.getSymbol() + " " + r.ratioText() + "（生效日 "
                + StockTimes.marketDate(split.getTradedAt()) + "）";
    }

    private static Map<String, Object> splitSnapshot(StockTradeEntity split, Optional<SplitOutcome> outcome) {
        Map<String, Object> m = new LinkedHashMap<>();
        StockSplitRatio r = split.splitRatio();
        m.put("id", split.getId());
        m.put("type", StockTradeType.SPLIT);
        m.put("symbol", split.getSymbol());
        m.put("effectiveDate", StockTimes.marketDate(split.getTradedAt()).toString());
        m.put("effectiveAt", split.getTradedAt());
        m.put("effectiveAtLocal", local(split.getTradedAt()));
        m.put("ratioOld", r.ratioOld());
        m.put("ratioNew", r.ratioNew());
        m.put("sharesBefore", outcome.map(SplitOutcome::sharesBefore).orElse(null));
        m.put("sharesAfter", outcome.map(SplitOutcome::sharesAfter).orElse(null));
        Optional<SplitOutcome.Fraction> f = outcome.flatMap(SplitOutcome::fraction);
        m.put("fractionalShares", f.map(x -> x.shares().display()).orElse(null));
        m.put("fractionCost", f.map(SplitOutcome.Fraction::cost).orElse(null));
        m.put("note", split.getNote());
        return m;
    }

    /** "零股现金 ZEXA 0.5000 股（合股 8 : 1）". */
    private static String cashSummary(StockTradeService.StockTradeView v) {
        String shares = v.fraction().map(f -> f.shares().display().toPlainString()).orElse("—");
        String ratio = v.split().map(o -> o.ratio().label()).orElse("");
        return "零股现金 " + v.trade().getSymbol() + " " + shares + " 股（" + ratio + "）";
    }

    private static Map<String, Object> cashSnapshot(StockTradeService.StockTradeView v) {
        StockTradeEntity t = v.trade();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", t.getId());
        m.put("type", StockTradeType.FRACTION_CASH);
        m.put("symbol", t.getSymbol());
        m.put("splitTradeId", t.getSplitTradeId());
        m.put("fractionalShares", v.fraction().map(f -> f.shares().display()).orElse(null));
        m.put("amount", Money.of(t.getAmount()));
        m.put("receivedDate", StockTimes.marketDate(t.getTradedAt()).toString());
        m.put("tradedAt", t.getTradedAt());
        m.put("tradedAtLocal", local(t.getTradedAt()));
        m.put("cost", v.sale().map(com.optionmgr.stock.domain.SaleMatch::soldCost).orElse(null));
        m.put("realizedPnl", v.sale().map(com.optionmgr.stock.domain.SaleMatch::realizedPnl).orElse(null));
        m.put("cashChange", Money.of(t.getAmount()));
        m.put("note", t.getNote());
        return m;
    }

    private static String local(Instant instant) {
        LocalDateTime l = MarketTime.toLocal(instant);
        return LOCAL_SECONDS.format(l);
    }

    private static ApiException fieldError(String field, String message) {
        return new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed",
                List.of(new ErrorResponse.FieldError(field, message)));
    }
}
