package com.optionmgr.trade.service;

import com.optionmgr.audit.domain.SideEffect;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.money.Money;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.domain.CloseMatch;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.ContractReplay;
import com.optionmgr.trade.domain.CoverageMessages;
import com.optionmgr.trade.domain.CoverageStatus;
import com.optionmgr.trade.domain.CoverageTimeline;
import com.optionmgr.trade.domain.CoverageTimeline.CallLot;
import com.optionmgr.trade.domain.CoverageTimeline.Key;
import com.optionmgr.trade.domain.CoverageTimeline.ShareMove;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.trade.domain.ReplayedTrade;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.trade.repository.OptionContractAdjustmentEntity;
import com.optionmgr.trade.repository.OptionContractAdjustmentRepository;
import com.optionmgr.trade.repository.OptionTradeEntity;
import com.optionmgr.trade.repository.OptionTradeRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.function.UnaryOperator;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-039: covered calls. Builds the {@link CoverageTimeline} of a symbol (stored records, optionally with a
 * proposed change applied), runs the checks E1 / E2 / E3 in the order of each write and the automatic inclusion of
 * LEGACY lots (Q101) after it. Callers hold the account lock.
 */
@Service
public class CoverageService {

    public static final String BEFORE_INCLUSION = "未覆盖";
    public static final String AFTER_INCLUSION = "已覆盖";

    private final OptionTradeRepository optionTrades;
    private final StockTradeRepository stockTrades;
    private final CloseLotStore closeLots;
    private final com.optionmgr.stock.service.StockSellLotStore sellLots;

    private final OptionContractAdjustmentRepository adjustments;

    public CoverageService(OptionTradeRepository optionTrades, StockTradeRepository stockTrades,
                           CloseLotStore closeLots, com.optionmgr.stock.service.StockSellLotStore sellLots,
                           OptionContractAdjustmentRepository adjustments) {
        this.adjustments = adjustments;
        this.closeLots = closeLots;
        this.sellLots = sellLots;
        this.optionTrades = optionTrades;
        this.stockTrades = stockTrades;
    }

    /**
     * A change to check, applied to the stored records of one symbol.
     *
     * @param stockChange       the symbol's stock records after the change (identity: unchanged)
     * @param contract          a call contract whose trades are replaced by {@code contractTrades}; null: none
     * @param contractTrades    that contract's trades after the change (ids = entry order; NOT_YET_ENTERED = new)
     * @param treatedChecked    STO call ids counted as CHECKED (a new lot is always CHECKED; an edited LEGACY lot)
     * @param newCallAssignment the new ASG (NOT_YET_ENTERED) delivers the new ASSIGN_SELL (NOT_YET_ENTERED)
     */
    public record Proposal(UnaryOperator<List<StockRecord>> stockChange, ContractKey contract,
                           List<LotTrade> contractTrades, Set<Long> treatedChecked, boolean newCallAssignment,
                           SplitOptions splitOptions) {

        public Proposal {
            Objects.requireNonNull(stockChange, "stockChange");
            treatedChecked = Set.copyOf(treatedChecked);
        }

        public Proposal(UnaryOperator<List<StockRecord>> stockChange, ContractKey contract,
                        List<LotTrade> contractTrades, Set<Long> treatedChecked, boolean newCallAssignment) {
            this(stockChange, contract, contractTrades, treatedChecked, newCallAssignment, null);
        }

        /** FEAT-062: a new split's option side (removals of the old contracts, carried lots of the adjusted ones). */
        public Proposal withSplitOptions(SplitOptions options) {
            return new Proposal(stockChange, contract, contractTrades, treatedChecked, newCallAssignment, options);
        }

        public static Proposal none() {
            return new Proposal(UnaryOperator.identity(), null, null, Set.of(), false);
        }

        public static Proposal stock(UnaryOperator<List<StockRecord>> change) {
            return new Proposal(change, null, null, Set.of(), false);
        }

        /** Option trades of a contract replaced; ignored unless it is a call contract. */
        public static Proposal contract(ContractKey contract, List<LotTrade> trades) {
            return new Proposal(UnaryOperator.identity(), contract, List.copyOf(trades), Set.of(), false);
        }

        public Proposal withStock(UnaryOperator<List<StockRecord>> change) {
            return new Proposal(change, contract, contractTrades, treatedChecked, newCallAssignment);
        }

        public Proposal treatingChecked(long tradeId) {
            Set<Long> ids = new HashSet<>(treatedChecked);
            ids.add(tradeId);
            return new Proposal(stockChange, contract, contractTrades, ids, newCallAssignment);
        }

        public Proposal withNewCallAssignment() {
            return new Proposal(stockChange, contract, contractTrades, treatedChecked, true);
        }
    }

    /**
     * FEAT-062: call contracts whose trades are replaced (old contracts with their SPLIT_REMOVE, adjusted contracts
     * with their carried lots), the shares per contract of the adjusted ones and the carried lot ids counted as
     * CHECKED.
     */
    public record SplitOptions(Map<ContractKey, List<LotTrade>> contracts, Map<ContractKey, Integer> sharesPerContract,
                               Set<Long> checkedIds) {
        public SplitOptions {
            contracts = Map.copyOf(contracts);
            sharesPerContract = Map.copyOf(sharesPerContract);
            checkedIds = Set.copyOf(checkedIds);
        }
    }

    /** A timeline plus what is needed to locate stock records in it. */
    public record Snapshot(String symbol, CoverageTimeline timeline, Map<Long, Key> stockKeys) {
    }

    // ------------------------------------------------------------------ checks

    /**
     * E1 for an STO call lot ({@code lotId}; NOT_YET_ENTERED for a new one): shares available right before it (other
     * CHECKED lots only) must be at least its required shares.
     */
    public void checkCallOpen(Snapshot s, long lotId) {
        CallLot lot = s.timeline().lot(lotId).orElseThrow(() -> new IllegalArgumentException("lot " + lotId));
        CoverageTimeline.State before = s.timeline().before(lot.opened(), CoverageTimeline.checkedExcept(lotId));
        if (before.available() < lot.requiredShares()) {
            throw new ApiException(ErrorCode.COVERAGE_INSUFFICIENT,
                    CoverageMessages.callNotCovered(lot.requiredShares(), s.symbol(), before));
        }
    }

    /** E2 for a stock sale ({@code stockId}): its shares must not exceed the shares available right before it. */
    public void checkSale(Snapshot s, long stockId, long shares) {
        checkSale(s, stockId, shares, false);
    }

    /** As above; {@code exercise} (FEAT-014 put exercise, Q113): worded "行权需要卖出 …". */
    public void checkSale(Snapshot s, long stockId, long shares, boolean exercise) {
        Key key = s.stockKeys().get(stockId);
        if (key == null) {
            throw new IllegalArgumentException("stock record " + stockId + " not in snapshot");
        }
        CoverageTimeline.State before = s.timeline().before(key, CoverageTimeline.checked());
        if (shares > before.available()) {
            throw new ApiException(ErrorCode.COVERAGE_INSUFFICIENT, exercise
                    ? CoverageMessages.exerciseOfCoveredShares(shares, before)
                    : CoverageMessages.saleOfCoveredShares(shares, before));
        }
    }

    /** E3: from {@code from} on, held &gt;= covered at every point; {@code verb} = 补录 / 修改 / 删除 / 被指派 / 行权. */
    public void checkInvariant(Snapshot s, Instant from, String verb) {
        s.timeline().firstShortfall(CoverageTimeline.checked(), from).ifPresent(sf -> {
            throw new ApiException(ErrorCode.COVERAGE_INSUFFICIENT, CoverageMessages.changeUncovers(verb, s.symbol(), sf));
        });
    }

    // ------------------------------------------------------------------ automatic inclusion (Q101)

    /**
     * Includes the open LEGACY lots of a symbol that are now covered (Q101) and returns them as audit side effects
     * ("STO #5 纳入覆盖检查"); the caller writes them only for an edit / delete. Call after the write is applied.
     */
    @Transactional
    public List<SideEffect> includeLegacy(long accountId, String symbol) {
        Calls calls = calls(accountId, symbol);
        if (calls.trades().stream().noneMatch(t -> t.getCoverageStatus() == CoverageStatus.LEGACY)) {
            return List.of();
        }
        CoverageTimeline timeline = snapshot(accountId, symbol, Proposal.none(), calls).timeline();
        List<SideEffect> effects = new ArrayList<>();
        Map<Long, OptionTradeEntity> byId = new HashMap<>();
        calls.trades().forEach(t -> byId.put(t.getId(), t));
        for (long id : timeline.inclusions()) {
            OptionTradeEntity lot = byId.get(id);
            lot.markCoverageChecked();
            effects.add(inclusionEffect(lot));
        }
        return effects;
    }

    /** At startup: inclusion for every account and symbol that has LEGACY lots. No audit. */
    @Transactional
    public void includeLegacyEverywhere() {
        Set<Map.Entry<Long, String>> keys = new LinkedHashSet<>();
        for (OptionTradeEntity t : optionTrades.findByCoverageStatus(CoverageStatus.LEGACY)) {
            keys.add(Map.entry(t.getAccountId(), deliverableSymbol(t.getAccountId(), t.contract())));
        }
        keys.forEach(k -> includeLegacy(k.getKey(), k.getValue()));
    }

    public static SideEffect inclusionEffect(OptionTradeEntity lot) {
        return new SideEffect(lot.getId(), lot.getAction().name(), lot.contract().label(), SideEffect.COVERAGE,
                BEFORE_INCLUSION, AFTER_INCLUSION);
    }

    // ------------------------------------------------------------------ reads

    /** Shares of {@code symbol} covered by CHECKED short calls now. */
    @Transactional(readOnly = true)
    public long coveredShares(long accountId, String symbol) {
        return snapshot(accountId, symbol).timeline().current(CoverageTimeline.checked()).covered();
    }

    // ------------------------------------------------------------------ timeline

    public Snapshot snapshot(long accountId, String symbol) {
        return snapshot(accountId, symbol, Proposal.none());
    }

    public Snapshot snapshot(long accountId, String symbol, Proposal p) {
        return snapshot(accountId, symbol, p, calls(accountId, symbol));
    }

    /**
     * FEAT-062: the symbol whose shares cover a contract's short calls: the deliverable symbol of an adjusted
     * contract, else the contract's own symbol.
     */
    public String deliverableSymbol(long accountId, ContractKey contract) {
        return adjustments.findByAccountIdAndNewSymbolAndExpirationDateAndStrikeAndOptionType(accountId,
                        contract.symbol(), contract.expirationDate(), contract.strike(), contract.optionType())
                .map(OptionContractAdjustmentEntity::getDeliverableSymbol).orElse(contract.symbol());
    }

    /**
     * The call records covering {@code symbol}: its own (ordinary) contracts and (FEAT-062) the adjusted contracts
     * delivering it, with the shares per contract of the adjusted ones.
     */
    private record Calls(List<OptionTradeEntity> trades, Map<ContractKey, Integer> sharesPerContract) {
    }

    private Calls calls(long accountId, String symbol) {
        Set<ContractKey> adjustedHere = new HashSet<>();
        adjustments.findByAccountIdAndNewSymbol(accountId, symbol).forEach(a -> adjustedHere.add(a.contract()));
        List<OptionTradeEntity> out = new ArrayList<>(
                optionTrades.findByAccountIdAndSymbolAndOptionTypeOrderByTradedAtAscIdAsc(accountId, symbol,
                        OptionType.CALL).stream().filter(t -> !adjustedHere.contains(t.contract())).toList());
        Map<ContractKey, Integer> shares = new HashMap<>();
        List<OptionContractAdjustmentEntity> delivering = adjustments.findByAccountIdAndDeliverableSymbol(accountId,
                symbol).stream().filter(a -> a.contract().optionType() == OptionType.CALL).toList();
        if (!delivering.isEmpty()) {
            delivering.forEach(a -> shares.put(a.contract(), a.getDeliverableSharesPerContract()));
            Set<String> symbols = new HashSet<>();
            delivering.forEach(a -> symbols.add(a.getNewSymbol()));
            optionTrades.findByAccountIdAndSymbolInAndOptionTypeOrderByTradedAtAscIdAsc(accountId, symbols,
                    OptionType.CALL).stream().filter(t -> shares.containsKey(t.contract())).forEach(out::add);
        }
        return new Calls(out, shares);
    }

    private Snapshot snapshot(long accountId, String symbol, Proposal p, Calls callRecords) {
        List<OptionTradeEntity> calls = callRecords.trades();
        // stock side
        List<StockTradeEntity> stockEntities = stockTrades.findByAccountIdAndSymbolOrderByTradedAtAscIdAsc(accountId,
                symbol);
        Map<Long, Long> stockSeq = new HashMap<>();
        Map<Long, Long> deliveredBy = new HashMap<>(); // ASG option id -> ASSIGN_SELL stock id
        for (StockTradeEntity e : stockEntities) {
            stockSeq.put(e.getId(), e.entrySeq());
            if (e.getOptionTradeId() != null) {
                deliveredBy.put(e.getOptionTradeId(), e.getId());
            }
        }
        // FEAT-054 stored lots (a split's share change depends on them); FEAT-028: no FRACTION_CASH
        List<StockRecord> stored = sellLots.records(stockEntities);
        if (p.newCallAssignment()) {
            deliveredBy.put(LotTrade.NOT_YET_ENTERED, StockRecord.NOT_YET_ENTERED);
        }
        Map<Long, Key> stockKeys = new LinkedHashMap<>();
        List<ShareMove> moves = new ArrayList<>();
        List<StockRecord> changed = p.stockChange().apply(stored);
        Map<Long, Long> splitDelta = new HashMap<>();
        if (changed.stream().anyMatch(r -> r.type() == com.optionmgr.stock.domain.StockTradeType.SPLIT)) {
            com.optionmgr.stock.domain.StockReplay.replay(changed).splits()
                    .forEach(o -> splitDelta.put(o.splitId(), o.sharesAfter() - o.sharesBefore()));
        }
        for (StockRecord r : changed) {
            boolean split = r.type() == com.optionmgr.stock.domain.StockTradeType.SPLIT;
            // FEAT-028 (Q316): a split comes after every other record at its time
            Key key = new Key(r.tradedAt(), split ? Long.MAX_VALUE : stockSeq.getOrDefault(r.id(), Long.MAX_VALUE));
            stockKeys.put(r.id(), key);
            long delta = split ? splitDelta.getOrDefault(r.id(), 0L)
                    : r.type().createsLot() ? r.shares() : -(long) r.shares();
            moves.add(new ShareMove(key, delta));
        }

        // option side: every call contract of the symbol, the proposed one replaced
        Map<Long, OptionTradeEntity> byId = new HashMap<>();
        Map<ContractKey, List<LotTrade>> contracts = new LinkedHashMap<>();
        // FEAT-051: BTC lots as stored (Q255)
        Map<Long, List<Long>> selections = calls.isEmpty() ? Map.of() : closeLots.byAccount(accountId);
        for (OptionTradeEntity t : calls) {
            byId.put(t.getId(), t);
            contracts.computeIfAbsent(t.contract(), c -> new ArrayList<>()).add(new LotTrade(t.getId(),
                    t.getTradedAt(), t.replayAction(), t.getContracts(), t.getMultiplier(), Money.ZERO, Money.ZERO, null,
                    selections.get(t.getId())));
        }
        Map<ContractKey, Integer> sharesPerContract = new HashMap<>(callRecords.sharesPerContract());
        if (p.contract() != null && p.contract().optionType() == OptionType.CALL
                && deliverableSymbol(accountId, p.contract()).equals(symbol)) {
            contracts.put(p.contract(), p.contractTrades());
        }
        Set<Long> checkedIds = new HashSet<>(p.treatedChecked());
        if (p.splitOptions() != null) {
            p.splitOptions().contracts().forEach((c, ts) -> {
                if (c.optionType() == OptionType.CALL) {
                    contracts.put(c, ts);
                }
            });
            sharesPerContract.putAll(p.splitOptions().sharesPerContract());
            checkedIds.addAll(p.splitOptions().checkedIds());
        }
        List<CallLot> lots = new ArrayList<>();
        for (Map.Entry<ContractKey, List<LotTrade>> contractTrades : contracts.entrySet()) {
            List<LotTrade> trades = contractTrades.getValue();
            Integer perContract = sharesPerContract.get(contractTrades.getKey());
            Map<Long, Key> openedAt = new LinkedHashMap<>();
            Map<Long, Long> required = new HashMap<>();
            Map<Long, Key> releasedAt = new HashMap<>();
            for (ReplayedTrade step : ContractReplay.replay(trades).steps()) {
                LotTrade t = step.trade();
                long seq = optionSeq(byId, t.tradeId());
                if (t.action() == TradeAction.STO) {
                    openedAt.put(t.tradeId(), new Key(t.tradedAt(), seq));
                    // FEAT-062: an adjusted contract needs its deliverable shares per contract
                    required.put(t.tradeId(), (long) t.contracts() * (perContract == null ? t.multiplier()
                            : perContract));
                    continue;
                }
                Optional<CloseMatch> match = step.match();
                if (match.isEmpty()) {
                    continue;
                }
                Key release = new Key(t.tradedAt(), seq);
                if (t.action() == TradeAction.ASG) {
                    Long stockId = deliveredBy.get(t.tradeId());
                    if (stockId != null && stockKeys.containsKey(stockId)) {
                        release = stockKeys.get(stockId);
                    }
                }
                for (PositionLot covered : match.get().coveredLots()) {
                    releasedAt.put(covered.tradeId(), release);
                }
            }
            openedAt.forEach((id, key) -> {
                OptionTradeEntity e = byId.get(id);
                boolean checked = id == LotTrade.NOT_YET_ENTERED || checkedIds.contains(id)
                        || (e != null && e.getCoverageStatus() == CoverageStatus.CHECKED);
                lots.add(new CallLot(id, key, required.get(id), releasedAt.get(id), checked));
            });
        }
        return new Snapshot(symbol, new CoverageTimeline(moves, lots), stockKeys);
    }

    private static long optionSeq(Map<Long, OptionTradeEntity> byId, long tradeId) {
        OptionTradeEntity e = byId.get(tradeId);
        return e == null ? Long.MAX_VALUE : e.entrySeq();
    }
}
