package com.optionmgr.trade.service;

import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.money.Money;
import com.optionmgr.stock.domain.SplitMessages;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractHistory;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.ContractReplay;
import com.optionmgr.trade.domain.CoverageStatus;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OpenTradeTerms;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.trade.domain.ReplayedTrade;
import com.optionmgr.trade.domain.SplitOption;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.trade.domain.TradeRejectionMessages;
import com.optionmgr.trade.domain.ViolationKind;
import com.optionmgr.trade.repository.OptionContractAdjustmentEntity;
import com.optionmgr.trade.repository.OptionContractAdjustmentRepository;
import com.optionmgr.trade.repository.OptionTradeEntity;
import com.optionmgr.trade.repository.OptionTradeRepository;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-062: the option side of a stock split. At the split point every open position on the split symbol is removed
 * from its contract (SPLIT_REMOVE) and each remaining lot is carried to an adjusted contract (SPLIT_OPEN) named by the
 * user; deleting the split takes all of it away again. Callers (the stock split service) hold the account lock.
 */
@Service
public class SplitOptionService {

    /** Ids of proposed records in a coverage proposal (never stored ids, sorted after stored records). */
    private static final long PROPOSED_REMOVE_BASE = LotTrade.NOT_YET_ENTERED - 1;
    private static final long PROPOSED_OPEN_BASE = LotTrade.NOT_YET_ENTERED - 1_000_000;

    private final OptionTradeRepository trades;
    private final OptionContractAdjustmentRepository adjustments;
    private final OptionTradeService tradeService;
    private final AdjustedContractService adjusted;
    private final CashLedgerService ledger;
    private final Clock clock;

    public SplitOptionService(OptionTradeRepository trades, OptionContractAdjustmentRepository adjustments,
                              OptionTradeService tradeService, AdjustedContractService adjusted,
                              CashLedgerService ledger, Clock clock) {
        this.trades = trades;
        this.adjustments = adjustments;
        this.tradeService = tradeService;
        this.adjusted = adjusted;
        this.ledger = ledger;
        this.clock = clock;
    }

    /** One {@code optionAdjustments} item (already validated): the old contract and its new symbol. */
    public record Requested(ContractKey contract, String newSymbol) {
        public Requested {
            Objects.requireNonNull(contract, "contract");
        }
    }

    /**
     * The option side of a split to save: the affected positions (with their new symbols) and the coverage proposal
     * of the split point.
     */
    public record Plan(List<SplitOption> options, CoverageService.SplitOptions coverage) {
    }

    /**
     * Steps 3-5 of the save (preview: step 3 only; the other problems go into {@code newSymbolProblem} / defaults).
     *
     * @param verb "记录合股（8 : 1）"
     */
    @Transactional(readOnly = true)
    public Plan plan(long accountId, String symbol, Instant at, int ratioOld, int ratioNew, List<Requested> requested,
                     String verb, boolean preview) {
        Map<ContractKey, Affected> affected = affected(accountId, symbol, at, verb);
        Map<ContractKey, String> wanted = new LinkedHashMap<>();
        for (Requested r : requested) {
            wanted.put(r.contract(), r.newSymbol());
        }
        if (!preview) {
            for (ContractKey c : affected.keySet()) {
                if (!wanted.containsKey(c)) {
                    throw new ApiException(ErrorCode.STOCK_SPLIT_OPTION_SYMBOL_REQUIRED,
                            SplitMessages.newSymbolRequired(c.shortLabel()));
                }
            }
            for (ContractKey c : wanted.keySet()) {
                if (!affected.containsKey(c)) {
                    throw new ApiException(ErrorCode.STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID,
                            SplitMessages.adjustmentNotOpen(c.shortLabel(), at));
                }
            }
        }
        List<SplitOption> options = new ArrayList<>();
        for (Affected a : affected.values()) {
            ContractKey c = a.contract();
            String fallback = SplitOption.defaultNewSymbol(c.symbol());
            String newSymbol = wanted.containsKey(c) ? wanted.get(c) : fallback;
            String problem = null;
            if (newSymbol == null) {
                problem = SplitMessages.newSymbolRequired(c.shortLabel());
            } else if (exists(accountId, c.withSymbol(newSymbol))) {
                if (!preview) {
                    throw new ApiException(ErrorCode.STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS,
                            SplitMessages.adjustedContractExists(c.withSymbol(newSymbol).shortLabel()));
                }
                problem = SplitMessages.adjustedContractExists(c.withSymbol(newSymbol).shortLabel());
            }
            int shares = AdjustedContract.deliverableShares(a.multiplier(), ratioOld, ratioNew);
            options.add(new SplitOption(c, a.direction(), a.contracts(), a.multiplier(), a.lots(), newSymbol, fallback,
                    preview ? problem : null, symbol, shares, null, null, null));
        }
        return new Plan(options, coverage(accountId, affected, options, at));
    }

    /** Writes SPLIT_REMOVE, the SPLIT_OPEN records and the adjusted contract of every planned position. */
    @Transactional
    public void apply(long accountId, long splitTradeId, Instant at, Plan plan) {
        Instant now = clock.instant();
        for (SplitOption o : plan.options()) {
            trades.save(OptionTradeEntity.splitRemove(accountId, o.contract(), o.contracts(), o.multiplier(),
                    o.direction(), splitTradeId, at, now));
            Map<Long, CoverageStatus> statuses = new HashMap<>();
            trades.findAllById(o.lots().stream().map(SplitOption.Lot::tradeId).toList())
                    .forEach(t -> statuses.put(t.getId(), t.getCoverageStatus()));
            for (SplitOption.Lot lot : o.lots()) {
                trades.save(OptionTradeEntity.splitOpen(accountId, o.newContract(), lot.contracts(), o.multiplier(),
                        lot.netAmount(), o.direction(), splitTradeId, at, lot.tradeId(), lot.tradedAt(), null,
                        statuses.get(lot.tradeId()), now));
            }
            adjustments.save(new OptionContractAdjustmentEntity(accountId, splitTradeId, o.contract(), o.newSymbol(),
                    o.multiplier(), o.deliverableSymbol(), o.deliverableSharesPerContract(), now));
        }
        trades.flush();
        adjustments.flush();
    }

    /** The saved {@code options[]} of some splits (split id -&gt; items in contract order; none: empty). */
    @Transactional(readOnly = true)
    public Map<Long, List<SplitOption>> saved(Collection<Long> splitTradeIds) {
        Map<Long, List<SplitOption>> out = new HashMap<>();
        for (long splitId : splitTradeIds) {
            List<OptionContractAdjustmentEntity> adjs = adjustments.findBySplitTradeIdOrderByIdAsc(splitId);
            if (adjs.isEmpty()) {
                out.put(splitId, List.of());
                continue;
            }
            List<OptionTradeEntity> records = trades.findBySplitTradeIdOrderByIdAsc(splitId);
            List<SplitOption> options = new ArrayList<>();
            for (OptionContractAdjustmentEntity a : adjs) {
                ContractKey old = a.original();
                ContractKey neu = a.contract();
                OptionTradeEntity remove = records.stream()
                        .filter(t -> t.getAction() == TradeAction.SPLIT_REMOVE && t.contract().equals(old))
                        .findFirst().orElseThrow();
                List<SplitOption.Lot> lots = records.stream()
                        .filter(t -> t.getAction() == TradeAction.SPLIT_OPEN && t.contract().equals(neu))
                        .map(t -> new SplitOption.Lot(t.getCarriedFromTradeId(), t.replayAction(),
                                t.getCarriedOpenedAt(), t.getContracts(), Money.of(t.getNetAmount()),
                                carriedFrozen(t), t.getId()))
                        .toList();
                options.add(new SplitOption(old, remove.getSplitDirection(), remove.getContracts(), a.getMultiplier(),
                        lots, a.getNewSymbol(), SplitOption.defaultNewSymbol(old.symbol()), null,
                        a.getDeliverableSymbol(), a.getDeliverableSharesPerContract(),
                        a.getDeliverableCashPerContract(), a.getId(), remove.getId()));
            }
            options.sort((x, y) -> SplitOption.ORDER.compare(x.contract(), y.contract()));
            out.put(splitId, List.copyOf(options));
        }
        return out;
    }

    /** The saved {@code options[]} of one split. */
    @Transactional(readOnly = true)
    public List<SplitOption> saved(long splitTradeId) {
        return saved(List.of(splitTradeId)).get(splitTradeId);
    }

    /**
     * Delete steps 4-5: no adjusted contract of the split has other records than its carried lots, and the restored
     * old contracts still replay. Returns the coverage proposal of the state after the delete.
     *
     * @param verb "删除合股（8 : 1）"
     */
    @Transactional(readOnly = true)
    public CoverageService.SplitOptions checkDelete(long accountId, long splitTradeId, String verb) {
        List<OptionContractAdjustmentEntity> adjs = new ArrayList<>(
                adjustments.findBySplitTradeIdOrderByIdAsc(splitTradeId));
        adjs.sort((x, y) -> SplitOption.ORDER.compare(x.contract(), y.contract()));
        for (OptionContractAdjustmentEntity a : adjs) {
            ContractKey c = a.contract();
            trades.findByAccountIdAndSymbolAndExpirationDateAndStrikeAndOptionTypeOrderByTradedAtAscIdAsc(accountId,
                            c.symbol(), c.expirationDate(), c.strike(), c.optionType()).stream()
                    .filter(t -> !(t.getAction() == TradeAction.SPLIT_OPEN
                            && Objects.equals(t.getSplitTradeId(), splitTradeId)))
                    .findFirst().ifPresent(t -> {
                        throw new ApiException(ErrorCode.STOCK_SPLIT_ADJUSTED_OPTION_USED,
                                t.getAction() == TradeAction.EXP
                                        ? SplitMessages.adjustedExpiryFirst(c.shortLabel())
                                        : SplitMessages.adjustedCloseFirst(c.shortLabel(),
                                        SplitMessages.optionRecordLabel(t.getTradedAt(),
                                                t.getAction().displayName(), t.getContracts())));
                    });
        }
        Set<Long> removeIds = new HashSet<>();
        trades.findBySplitTradeIdOrderByIdAsc(splitTradeId).stream()
                .filter(t -> t.getAction() == TradeAction.SPLIT_REMOVE).forEach(t -> removeIds.add(t.getId()));
        Map<ContractKey, List<LotTrade>> contracts = new HashMap<>();
        Map<ContractKey, Integer> shares = new HashMap<>();
        for (OptionContractAdjustmentEntity a : adjs) {
            ContractKey old = a.original();
            OptionTradeService.ContractTrades existing = tradeService.load(accountId, old);
            List<LotTrade> restored = existing.trades().stream().filter(t -> !removeIds.contains(t.tradeId()))
                    .toList();
            ContractHistory history = ContractReplay.replay(restored);
            for (ReplayedTrade s : history.steps()) {
                if (!s.isValid()) {
                    ViolationKind kind = ContractHistory.primaryViolation(s, k -> true);
                    throw new ApiException(OptionTradeService.errorCode(kind),
                            TradeRejectionMessages.of(old, s, kind, false, verb));
                }
            }
            contracts.put(old, restored);
            contracts.put(a.contract(), List.of());
            shares.put(a.contract(), a.getDeliverableSharesPerContract());
        }
        return new CoverageService.SplitOptions(contracts, shares, Set.of());
    }

    /**
     * Removes the split's SPLIT_REMOVE / SPLIT_OPEN records and adjusted contracts (after {@link #checkDelete}); the
     * old positions come back by replay. Frozen releases of later closes on the old contracts are re-matched (Q39).
     */
    @Transactional
    public void remove(long accountId, long splitTradeId) {
        List<OptionTradeEntity> records = trades.findBySplitTradeIdOrderByIdAsc(splitTradeId);
        if (records.isEmpty()) {
            return;
        }
        Set<ContractKey> oldContracts = new HashSet<>();
        records.stream().filter(t -> t.getAction() == TradeAction.SPLIT_REMOVE)
                .forEach(t -> oldContracts.add(t.contract()));
        Set<Long> removeIds = new HashSet<>();
        records.forEach(t -> removeIds.add(t.getId()));
        Map<Long, BigDecimal> corrections = new HashMap<>();
        for (ContractKey old : oldContracts) {
            OptionTradeService.ContractTrades existing = tradeService.load(accountId, old);
            ContractHistory history = ContractReplay.replay(existing.trades().stream()
                    .filter(t -> !removeIds.contains(t.tradeId())).toList());
            corrections.putAll(OptionTradeService.frozenCorrections(existing, history));
        }
        List<OptionTradeEntity> opensFirst = new ArrayList<>(records);
        opensFirst.sort((x, y) -> Boolean.compare(x.getAction() != TradeAction.SPLIT_OPEN,
                y.getAction() != TradeAction.SPLIT_OPEN));
        trades.deleteAll(opensFirst);
        trades.flush();
        adjustments.deleteAll(adjustments.findBySplitTradeIdOrderByIdAsc(splitTradeId));
        adjustments.flush();
        ledger.correctFrozenChanges(accountId, corrections);
    }

    /** The delete audit's {@code before.options}. */
    public static List<Map<String, Object>> auditOptions(List<SplitOption> options) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (SplitOption o : options) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("contractLabel", o.contract().label());
            m.put("direction", o.direction());
            m.put("contracts", o.contracts());
            m.put("newContractLabel", o.newContract() == null ? null : o.newContract().label());
            m.put("deliverableSharesPerContract", o.deliverableSharesPerContract());
            m.put("deliverableCashPerContract", o.deliverableCashPerContract() == null ? null
                    : Money.of(o.deliverableCashPerContract()));
            out.add(m);
        }
        return out;
    }

    // ------------------------------------------------------------------ helpers

    /** A position on the split symbol open at the split point, with the records of its contract. */
    private record Affected(ContractKey contract, PositionDirection direction, int contracts, int multiplier,
                            List<SplitOption.Lot> lots, List<LotTrade> trades) {
    }

    /**
     * The positions on {@code symbol} open at {@code at} (records at or before it), in contract order; step 3: such a
     * contract must have no record after {@code at}.
     */
    private Map<ContractKey, Affected> affected(long accountId, String symbol, Instant at, String verb) {
        Set<ContractKey> keys = new HashSet<>();
        Set<ContractKey> adjustedKeys = new HashSet<>();
        adjustments.findByAccountIdAndNewSymbol(accountId, symbol).forEach(a -> adjustedKeys.add(a.contract()));
        trades.findByAccountIdAndSymbolOrderByTradedAtAscIdAsc(accountId, symbol).forEach(t -> {
            if (!adjustedKeys.contains(t.contract())) {
                keys.add(t.contract());
            }
        });
        Map<ContractKey, Affected> out = new TreeMap<>(SplitOption.ORDER);
        for (ContractKey c : keys) {
            OptionTradeService.ContractTrades existing = tradeService.load(accountId, c);
            List<LotTrade> before = existing.trades().stream().filter(t -> !t.tradedAt().isAfter(at)).toList();
            List<PositionLot> open = ContractReplay.replay(before).openLots();
            if (open.isEmpty()) {
                continue;
            }
            Optional<LotTrade> later = existing.trades().stream().filter(t -> t.tradedAt().isAfter(at)).findFirst();
            if (later.isPresent()) {
                // only the first such contract (contract order) is reported: collect, check after the loop
                out.put(c, new Affected(c, null, 0, 0, List.of(), List.of(later.get())));
                continue;
            }
            PositionDirection direction = open.get(0).remainingNetAmount().signum() > 0 ? PositionDirection.SHORT
                    : PositionDirection.LONG;
            List<SplitOption.Lot> lots = open.stream().map(l -> new SplitOption.Lot(l.tradeId(), l.action(),
                    l.tradedAt(), l.remainingContracts(), Money.of(l.remainingNetAmount().abs()),
                    Money.of(l.remainingFrozen()), null)).toList();
            out.put(c, new Affected(c, direction, open.stream().mapToInt(PositionLot::remainingContracts).sum(),
                    open.get(0).multiplier(), lots, before));
        }
        for (Affected a : out.values()) {
            if (a.direction() == null) {
                LotTrade t = a.trades().get(0);
                throw new ApiException(ErrorCode.STOCK_SPLIT_LATER_OPTION_RECORDS, SplitMessages.laterOptionRecords(
                        verb, at, a.contract().shortLabel(), SplitMessages.optionRecordLabel(t.tradedAt(),
                                displayName(t), t.contracts())));
            }
        }
        return out;
    }

    private static String displayName(LotTrade t) {
        return t.action().displayName();
    }

    /** Coverage proposal of a new split: old contracts end with SPLIT_REMOVE, adjusted ones get the carried lots. */
    private CoverageService.SplitOptions coverage(long accountId, Map<ContractKey, Affected> affected,
                                                  List<SplitOption> options, Instant at) {
        Map<ContractKey, List<LotTrade>> contracts = new HashMap<>();
        Map<ContractKey, Integer> shares = new HashMap<>();
        Set<Long> checked = new HashSet<>();
        long removeId = PROPOSED_REMOVE_BASE;
        long openId = PROPOSED_OPEN_BASE;
        Map<Long, CoverageStatus> statuses = new HashMap<>();
        List<Long> lotIds = options.stream().flatMap(o -> o.lots().stream()).map(SplitOption.Lot::tradeId).toList();
        if (!lotIds.isEmpty()) {
            trades.findAllById(lotIds).forEach(t -> statuses.put(t.getId(), t.getCoverageStatus()));
        }
        for (SplitOption o : options) {
            if (o.contract().optionType() != OptionType.CALL) {
                continue;
            }
            List<LotTrade> old = new ArrayList<>(affected.get(o.contract()).trades());
            old.add(new LotTrade(removeId--, at, TradeAction.SPLIT_REMOVE, o.contracts(),
                    LotTrade.INHERIT_MULTIPLIER, Money.ZERO, Money.ZERO, null));
            contracts.put(o.contract(), old);
            // a missing new symbol (preview only) still needs its carried lots counted
            ContractKey neu = o.newContract() != null ? o.newContract()
                    : o.contract().withSymbol(o.contract().symbol() + "#");
            List<LotTrade> carried = new ArrayList<>();
            for (SplitOption.Lot lot : o.lots()) {
                long id = openId++;
                OpenTradeTerms terms = new OpenTradeTerms(neu, lot.action(), lot.contracts(), o.multiplier(),
                        lot.netAmount());
                carried.add(new LotTrade(id, at, lot.action(), lot.contracts(), o.multiplier(), terms.cashChange(),
                        Money.ZERO, null, null, new LotTrade.Carry(lot.tradeId(), lot.action(), lot.tradedAt())));
                if (statuses.get(lot.tradeId()) == CoverageStatus.CHECKED) {
                    checked.add(id);
                }
            }
            contracts.put(neu, carried);
            shares.put(neu, o.deliverableSharesPerContract());
        }
        return new CoverageService.SplitOptions(contracts, shares, checked);
    }

    private boolean exists(long accountId, ContractKey c) {
        return trades.existsByAccountIdAndSymbolAndExpirationDateAndStrikeAndOptionType(accountId, c.symbol(),
                c.expirationDate(), c.strike(), c.optionType())
                || adjusted.find(accountId, c).isPresent();
    }

    /** The frozen cash a carried lot holds (an STO put's collateral, as on its original lot). */
    private static BigDecimal carriedFrozen(OptionTradeEntity t) {
        return OptionTradeService.splitOpenLotTrade(t).frozenChange();
    }
}
