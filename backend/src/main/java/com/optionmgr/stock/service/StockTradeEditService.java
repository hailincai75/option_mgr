package com.optionmgr.stock.service;

import com.optionmgr.audit.domain.AuditObjectType;
import com.optionmgr.audit.domain.AuditOperation;
import com.optionmgr.audit.domain.FieldChange;
import com.optionmgr.audit.domain.FieldChanges;
import com.optionmgr.audit.domain.SideEffect;
import com.optionmgr.audit.service.AuditService;
import com.optionmgr.cash.domain.CashMovement;
import com.optionmgr.cash.domain.CashReplay;
import com.optionmgr.cash.domain.CashShortfallMessages;
import com.optionmgr.cash.domain.CashSourceType;
import com.optionmgr.cash.domain.ReplayStep;
import com.optionmgr.cash.repository.CashLedgerEntryEntity;
import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.common.error.ErrorResponse;
import com.optionmgr.stock.domain.LotMode;
import com.optionmgr.stock.domain.LotSale;
import com.optionmgr.stock.domain.LotTake;
import com.optionmgr.stock.domain.SaleMatch;
import com.optionmgr.stock.domain.StockMessages;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.service.CoverageService;
import com.optionmgr.trade.domain.Symbols;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-011: edit or delete a stock record. The change is applied to the whole history and replayed (holdings of the
 * symbol, Q15; the account's cash ledger, Q19) before anything is written; audited like FEAT-005 (no side effects:
 * stocks never freeze cash).
 */
@Service
public class StockTradeEditService {

    public static final String NO_CHANGES_MESSAGE = "没有修改";
    public static final String FROM_ASSIGNMENT_MESSAGE = "该股票记录由被指派生成，请在交易列表删除对应的被指派记录";
    public static final String FROM_EXERCISE_MESSAGE = "该股票记录由行权生成，请在交易列表删除对应的行权记录";

    private static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");

    private final StockTradeService stocks;
    private final StockTradeRepository trades;
    private final CashLedgerService ledger;
    private final AuditService audit;
    private final CoverageService coverage;
    private final StockSellLotStore sellLots;
    private final StockSplitGuard splitGuard;
    private final Clock clock;

    public StockTradeEditService(StockTradeService stocks, StockTradeRepository trades, CashLedgerService ledger,
                                 AuditService audit, CoverageService coverage, StockSellLotStore sellLots,
                                 StockSplitGuard splitGuard, Clock clock) {
        this.splitGuard = splitGuard;
        this.sellLots = sellLots;
        this.coverage = coverage;
        this.stocks = stocks;
        this.trades = trades;
        this.ledger = ledger;
        this.audit = audit;
        this.clock = clock;
    }

    /**
     * Editable fields (whole replacement: a missing note clears it). {@code symbol} / {@code type} are optional and
     * must equal the stored ones when given.
     */
    public record EditCommand(Integer shares, BigDecimal amount, LocalDateTime tradedAtLocal, LocalDate tradeDate,
                              String note, String symbol, StockTradeType type, LotMode lotMode,
                              List<LotTake> selectedLots) {
        public EditCommand {
            Objects.requireNonNull(amount, "amount");
        }

        public EditCommand(int shares, BigDecimal amount, LocalDateTime tradedAtLocal, LocalDate tradeDate,
                           String note, String symbol, StockTradeType type) {
            this(shares, amount, tradedAtLocal, tradeDate, note, symbol, type, null, null);
        }
    }

    public static final String LOTS_ONLY_FOR_SALE = "只有卖出可以选择批次";
    public static final String NO_LOTS_SELECTED = "请至少选择一个批次";
    public static final String NO_LOTS_WITH_FIFO = "按 FIFO 时不能指定批次";
    private static final String SHARES_REQUIRED = "股数不能为空";

    @Transactional
    public StockTradeService.StockTradeView update(long accountId, long id, EditCommand cmd) {
        ledger.lockAccount(accountId);
        StockTradeEntity trade = stocks.find(accountId, id);
        rejectGenerated(trade);
        StockTradeType type = trade.getType();
        Instant tradedAt = StockTradeService.resolveTime(type, cmd.tradedAtLocal(), cmd.tradeDate(), clock);
        // FEAT-054: lot fields by the stored type
        boolean specified = cmd.lotMode() == LotMode.SPECIFIED || (cmd.lotMode() == null && cmd.selectedLots() != null);
        if (type != StockTradeType.SELL) {
            if (cmd.lotMode() != null) {
                throw fieldError("lotMode", LOTS_ONLY_FOR_SALE);
            }
            if (cmd.selectedLots() != null) {
                throw fieldError("selectedLots", LOTS_ONLY_FOR_SALE);
            }
        } else if (cmd.lotMode() == LotMode.SPECIFIED && cmd.selectedLots() == null) {
            throw fieldError("selectedLots", NO_LOTS_SELECTED);
        } else if (cmd.lotMode() == LotMode.FIFO && cmd.selectedLots() != null) {
            throw fieldError("selectedLots", NO_LOTS_WITH_FIFO);
        }
        Integer requestedShares = cmd.shares();
        if (requestedShares == null && specified) {
            requestedShares = cmd.selectedLots().stream().mapToInt(LotTake::shares).sum();
        }
        if (requestedShares == null) {
            throw fieldError("shares", SHARES_REQUIRED);
        }
        int shares = requestedShares;
        if ((cmd.type() != null && cmd.type() != type)
                || (cmd.symbol() != null && !Symbols.normalize(cmd.symbol()).equals(trade.getSymbol()))) {
            throw new ApiException(ErrorCode.STOCK_TRADE_IDENTITY_NOT_EDITABLE, StockMessages.IDENTITY_NOT_EDITABLE);
        }
        splitGuard.checkStockLock(accountId, trade.getSymbol(), trade.getTradedAt(), tradedAt); // FEAT-028 R7
        BigDecimal amount = Money.of(cmd.amount());
        String note = StockTradeService.blankToNull(cmd.note());

        List<StockRecord> current = stocks.records(accountId, trade.getSymbol());
        StockRecord stored = current.stream().filter(r -> r.id() == id).findFirst().orElseThrow();
        Optional<SaleMatch> currentMatch = type == StockTradeType.SELL
                ? StockReplay.replay(current).step(id).flatMap(StockReplay.Step::sale)
                : Optional.empty();
        List<LotTake> selection = null;
        LotMode mode = null;
        if (type == StockTradeType.SELL) {
            if (specified) {
                selection = cmd.selectedLots();
                mode = LotMode.SPECIFIED;
            } else if (cmd.lotMode() == LotMode.FIFO) {
                mode = LotMode.FIFO;
            } else if (shares == trade.getShares() || stored.mode() == LotMode.SPECIFIED) {
                // nothing about lots in the request: keep the stored selection (a specified one must still add up)
                selection = stored.selection();
                mode = stored.mode();
            } else {
                mode = LotMode.FIFO; // a FIFO sale with other shares: matched FIFO again
            }
        }
        StockRecord edited = new StockRecord(id, type, tradedAt, shares, amount, note, selection, mode);
        java.util.function.UnaryOperator<List<StockRecord>> change =
                records -> records.stream().map(r -> r.id() == id ? edited : r).toList();
        if (shares == trade.getShares() && amount.compareTo(trade.getAmount()) == 0
                && tradedAt.equals(trade.getTradedAt()) && Objects.equals(note, trade.getNote())
                && sameLots(currentMatch, StockReplay.replay(change.apply(current)).step(id)
                        .flatMap(StockReplay.Step::sale))) {
            throw new ApiException(ErrorCode.NO_CHANGES, NO_CHANGES_MESSAGE);
        }

        Optional<SaleMatch> newMatch = stocks.checkHoldings(accountId, trade.getSymbol(), change, id, "修改")
                .step(id).flatMap(StockReplay.Step::sale);
        // FEAT-039: E2 for an edited sale, then E3 from the earlier of the old and new time
        CoverageService.Snapshot coverageSnapshot = coverage.snapshot(accountId, trade.getSymbol(),
                CoverageService.Proposal.stock(change));
        if (type == StockTradeType.SELL) {
            coverage.checkSale(coverageSnapshot, id, shares);
        }
        coverage.checkInvariant(coverageSnapshot,
                tradedAt.isBefore(trade.getTradedAt()) ? tradedAt : trade.getTradedAt(), "修改");
        Optional<CashLedgerEntryEntity> entry = entryOf(trade);
        BigDecimal cashChange = type.cashChange(amount);
        if (entry.isPresent()) {
            long ledgerId = entry.get().getId();
            rejectNegative(ledger.replayWithChanges(accountId,
                    Map.of(ledgerId, new CashMovement(tradedAt, ledgerId, cashChange, Money.ZERO)), Set.of()), "修改");
        }

        Map<String, Object> before = snapshot(trade, currentMatch);
        List<SideEffect> effects = new ArrayList<>(stocks.assignedSaleCostEffects(accountId, trade.getSymbol(),
                change));
        trade.update(shares, amount, tradedAt, note);
        trade.markAudited();
        entry.ifPresent(e -> ledger.updateEntry(accountId, e.getId(), tradedAt, e.getSourceType(), cashChange,
                Money.ZERO, type.describe(shares, trade.getSymbol()), note));
        trades.flush();
        effects.addAll(coverage.includeLegacy(accountId, trade.getSymbol()));
        if (newMatch.isPresent()) {
            sellLots.replace(accountId, id, newMatch.get().mode(), newMatch.get().takes()); // FEAT-054
        }
        Map<String, Object> after = snapshot(trade, newMatch);
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.UPDATE, AuditObjectType.STOCK_TRADE, id,
                summary(before), before, after,
                changes(type, before, after, currentMatch.orElse(null), newMatch.orElse(null)), effects));
        return stocks.views(accountId, List.of(trade)).get(0);
    }

    @Transactional
    public void delete(long accountId, long id) {
        ledger.lockAccount(accountId);
        StockTradeEntity trade = stocks.find(accountId, id);
        rejectGenerated(trade);
        splitGuard.checkStockLock(accountId, trade.getSymbol(), trade.getTradedAt()); // FEAT-028 R7
        stocks.checkHoldings(accountId, trade.getSymbol(),
                records -> records.stream().filter(r -> r.id() != id).toList(), -1, "删除");
        coverage.checkInvariant(coverage.snapshot(accountId, trade.getSymbol(),
                CoverageService.Proposal.stock(records -> records.stream().filter(r -> r.id() != id).toList())),
                trade.getTradedAt(), "删除");
        Optional<CashLedgerEntryEntity> entry = entryOf(trade);
        if (entry.isPresent()) {
            rejectNegative(ledger.replayWithChanges(accountId, Map.of(), Set.of(entry.get().getId())), "删除");
        }

        Map<String, Object> before = snapshot(trade, trade.getType() == StockTradeType.SELL
                ? StockReplay.replay(stocks.records(accountId, trade.getSymbol())).step(id).flatMap(StockReplay.Step::sale)
                : Optional.empty());
        List<SideEffect> effects = new ArrayList<>(stocks.assignedSaleCostEffects(accountId, trade.getSymbol(),
                records -> records.stream().filter(r -> r.id() != id).toList()));
        entry.ifPresent(e -> ledger.deleteEntry(accountId, e.getId()));
        sellLots.delete(id); // FEAT-054: its lots get their shares back
        trades.delete(trade);
        effects.addAll(coverage.includeLegacy(accountId, trade.getSymbol()));
        audit.record(new AuditService.NewAuditRecord(accountId, AuditOperation.DELETE, AuditObjectType.STOCK_TRADE, id,
                summary(before), before, null, List.of(), effects));
    }

    /** FEAT-013 / FEAT-041: a record generated by an assignment is edited / deleted only through that assignment. */
    private static void rejectGenerated(StockTradeEntity t) {
        if (t.getType().isFromSplit()) {
            throw new ApiException(ErrorCode.STOCK_TRADE_FROM_SPLIT, com.optionmgr.stock.domain.SplitMessages.FROM_SPLIT);
        }
        if (t.getType().isFromExercise()) {
            throw new ApiException(ErrorCode.STOCK_TRADE_FROM_EXERCISE, FROM_EXERCISE_MESSAGE);
        }
        if (t.getType().isGenerated()) {
            throw new ApiException(ErrorCode.STOCK_TRADE_FROM_ASSIGNMENT, FROM_ASSIGNMENT_MESSAGE);
        }
    }

    private Optional<CashLedgerEntryEntity> entryOf(StockTradeEntity t) {
        Optional<CashSourceType> source = t.getType().ledgerSource();
        if (source.isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(Optional.ofNullable(ledger.findBySources(t.getAccountId(), Set.of(source.get()),
                        List.of(t.getId())).get(t.getId()))
                .orElseThrow(() -> new IllegalStateException("ledger entry missing for stock trade " + t.getId())));
    }

    private static void rejectNegative(List<ReplayStep> steps, String verb) {
        CashReplay.firstViolation(steps).ifPresent(v -> {
            throw new ApiException(ErrorCode.CASH_INSUFFICIENT, CashShortfallMessages.afterChange(verb, v));
        });
    }

    /** Full content for the audit record. */
    private static Map<String, Object> snapshot(StockTradeEntity t, Optional<SaleMatch> sale) {
        Map<String, Object> m = snapshot(t);
        if (t.getType() == StockTradeType.SELL) {
            StockLotAudit.put(m, sale.orElse(null)); // FEAT-054
        }
        return m;
    }

    /** FEAT-054: same lots and shares (as a set) and same mode. */
    private static boolean sameLots(Optional<SaleMatch> a, Optional<SaleMatch> b) {
        if (a.isEmpty() || b.isEmpty()) {
            return a.isEmpty() && b.isEmpty();
        }
        return a.get().mode() == b.get().mode()
                && new java.util.HashSet<>(a.get().takes()).equals(new java.util.HashSet<>(b.get().takes()));
    }

    private static ApiException fieldError(String field, String message) {
        return new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed",
                List.of(new ErrorResponse.FieldError(field, message)));
    }

    private static Map<String, Object> snapshot(StockTradeEntity t) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", t.getId());
        m.put("type", t.getType());
        m.put("symbol", t.getSymbol());
        m.put("shares", t.getShares());
        m.put("amount", Money.of(t.getAmount()));
        m.put("tradedAt", t.getTradedAt());
        m.put("tradedAtLocal", LOCAL_SECONDS.format(MarketTime.toLocal(t.getTradedAt())));
        m.put("tradeDate", t.getType() == StockTradeType.TRANSFER_IN
                ? StockTimes.marketDate(t.getTradedAt()).toString() : null);
        m.put("note", t.getNote());
        m.put("cashChange", t.getType().cashChange(t.getAmount()));
        return m;
    }

    /** "买入 IXQZ 200 股" (values before the change). */
    private static String summary(Map<String, Object> s) {
        return ((StockTradeType) s.get("type")).label() + " " + s.get("symbol") + " " + s.get("shares") + " 股";
    }

    private static List<FieldChange> changes(StockTradeType type, Map<String, Object> b, Map<String, Object> a,
                                             SaleMatch lotsBefore, SaleMatch lotsAfter) {
        FieldChanges c = new FieldChanges()
                .compare("selectedLots", "被卖出批次", StockLotAudit.display(lotsBefore), StockLotAudit.display(lotsAfter))
                .compare("shares", "股数", String.valueOf(b.get("shares")), String.valueOf(a.get("shares")))
                .compare("amount", type == StockTradeType.TRANSFER_IN ? "总成本" : "金额",
                        Money.display((BigDecimal) b.get("amount")), Money.display((BigDecimal) a.get("amount")));
        if (type == StockTradeType.TRANSFER_IN) {
            c.compare("tradeDate", "日期", (String) b.get("tradeDate"), (String) a.get("tradeDate"));
        } else {
            c.compare("tradedAt", "时间", MarketTime.displayMinute((Instant) b.get("tradedAt")),
                    MarketTime.displayMinute((Instant) a.get("tradedAt")));
        }
        return c.compare("note", "备注", (String) b.get("note"), (String) a.get("note")).list();
    }
}
