package com.optionmgr.performance.domain;

import com.optionmgr.cash.domain.NonTradeItem;
import com.optionmgr.cash.domain.TransferType;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.SplitOutcome;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractHistory;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.ContractReplay;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.PositionBuilder;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.valuation.domain.RowValuation;
import com.optionmgr.valuation.domain.UnrealizedValuation;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableSet;
import java.util.Optional;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * FEAT-064: everything recorded in one account, replayed once into "date -&gt; state at the end of the day" steps, and
 * the account's value on a trading day from the stored close prices. Pure Java, no Spring.
 */
public final class AccountHistory {

    /**
     * One cash ledger entry.
     *
     * @param transfer a deposit / withdrawal: changes the net invested amount too (rule 3); false for a fee (FEAT-067), a
     *                 dividend or interest (FEAT-068)
     */
    public record CashEntry(Instant at, BigDecimal amount, boolean transfer) {
    }

    /**
     * FEAT-066: cash received for the fractional share of a split (not part of the stock replay).
     *
     * @param splitTradeId the SPLIT record
     */
    public record FractionCash(long splitTradeId, Instant receivedAt, BigDecimal amount) {
    }

    /** Shares held of a symbol and their remaining cost. */
    private record Holding(long shares, BigDecimal cost) {
        static final Holding NONE = new Holding(0, Money.ZERO);
    }

    private final long accountId;
    private final String accountName;
    private final LocalDate firstRecordDate;
    private final DayLadder<BigDecimal> cash = new DayLadder<>(Money.ZERO);
    private final DayLadder<BigDecimal> netInvested = new DayLadder<>(Money.ZERO);
    /** Positions page order (Q35): expiration, symbol, strike, CALL before PUT. */
    private final Map<ContractKey, DayLadder<OptionPosition>> options = new TreeMap<>(Comparator
            .comparing(ContractKey::expirationDate).thenComparing(ContractKey::symbol)
            .thenComparing(ContractKey::strike).thenComparing(ContractKey::optionType));
    private final Map<String, DayLadder<Holding>> stocks = new TreeMap<>();
    /** FEAT-066: realized since the first record. */
    private final DayLadder<BigDecimal> stockRealized = new DayLadder<>(Money.ZERO);
    private final DayLadder<BigDecimal> optionRealized = new DayLadder<>(Money.ZERO);
    private final DayLadder<BigDecimal> pendingFractionCost = new DayLadder<>(Money.ZERO);
    /** FEAT-067 / FEAT-068: fees, dividends and interest since the first record, all positive. */
    private final DayLadder<BigDecimal> accountFees = new DayLadder<>(Money.ZERO);
    private final DayLadder<BigDecimal> dividends = new DayLadder<>(Money.ZERO);
    private final DayLadder<BigDecimal> interest = new DayLadder<>(Money.ZERO);
    private final Map<String, NavigableSet<LocalDate>> splits = new HashMap<>();
    private final Map<ContractKey, AdjustedContract> adjusted;
    private final Map<ContractKey, ContractKey> beforeExpirationAdjustment;

    /**
     * @param cashEntries                every ledger entry, any order
     * @param nonTradeItems              every fee, dividend and interest (FEAT-067 / 068), from the entered transfers and not from the ledger
     *                                   (their ledger entries are in cashEntries, with transfer = false)
     * @param optionTrades               every option record by contract
     * @param stockRecords               every replayed stock record by symbol (with stored lot selections)
     * @param fractionCash               FEAT-066: the received fraction cash (its ledger entries are in cashEntries)
     * @param adjusted                   FEAT-062 adjusted contracts by key
     * @param beforeExpirationAdjustment FEAT-043: contract -&gt; the contract it was before its adjustment
     */
    public AccountHistory(long accountId, String accountName, Collection<CashEntry> cashEntries,
                          Collection<NonTradeItem> nonTradeItems,
                          Map<ContractKey, ? extends Collection<LotTrade>> optionTrades,
                          Map<String, ? extends Collection<StockRecord>> stockRecords,
                          Collection<FractionCash> fractionCash,
                          Map<ContractKey, AdjustedContract> adjusted,
                          Map<ContractKey, ContractKey> beforeExpirationAdjustment) {
        this.accountId = accountId;
        this.accountName = accountName;
        this.adjusted = Map.copyOf(adjusted);
        this.beforeExpirationAdjustment = Map.copyOf(beforeExpirationAdjustment);
        TreeSet<LocalDate> dates = new TreeSet<>();

        Map<LocalDate, BigDecimal> cashByDate = new TreeMap<>();
        Map<LocalDate, BigDecimal> netByDate = new TreeMap<>();
        for (CashEntry e : cashEntries) {
            LocalDate d = date(e.at());
            cashByDate.merge(d, e.amount(), BigDecimal::add);
            if (e.transfer()) {
                netByDate.merge(d, e.amount(), BigDecimal::add);
            }
        }
        dates.addAll(cashByDate.keySet());

        Map<LocalDate, BigDecimal> stockRealizedByDate = new TreeMap<>();
        Map<LocalDate, BigDecimal> optionRealizedByDate = new TreeMap<>();
        Map<LocalDate, BigDecimal> pendingByDate = new TreeMap<>();
        Map<Long, BigDecimal> fractionCosts = new HashMap<>();
        stockRecords.forEach((symbol, records) -> {
            for (StockRecord r : records) {
                dates.add(date(r.tradedAt()));
                if (r.type() == StockTradeType.TRANSFER_IN) {
                    netByDate.merge(date(r.tradedAt()), r.amount(), BigDecimal::add); // Q345
                } else if (r.type() == StockTradeType.SPLIT) {
                    splits.computeIfAbsent(symbol, k -> new TreeSet<>()).add(date(r.tradedAt()));
                }
            }
            StockReplay.History history = StockReplay.replay(records);
            stocks.put(symbol, holdingSteps(history));
            for (StockReplay.Step s : history.steps()) {
                LocalDate d = date(s.record().tradedAt());
                s.sale().ifPresent(m -> stockRealizedByDate.merge(d, m.realizedPnl(), BigDecimal::add));
                s.split().flatMap(SplitOutcome::fraction).ifPresent(f -> {
                    fractionCosts.put(s.record().id(), f.cost());
                    pendingByDate.merge(d, f.cost(), BigDecimal::add);
                });
            }
        });
        for (FractionCash c : fractionCash) {
            BigDecimal cost = fractionCosts.get(c.splitTradeId());
            if (cost != null) { // Q323: realized, and no longer pending, on the day the cash is received
                stockRealizedByDate.merge(date(c.receivedAt()), c.amount().subtract(cost), BigDecimal::add);
                pendingByDate.merge(date(c.receivedAt()), cost.negate(), BigDecimal::add);
            }
        }
        optionTrades.forEach((contract, trades) -> {
            trades.forEach(t -> dates.add(date(t.tradedAt())));
            ContractHistory history = ContractReplay.replay(trades);
            options.put(contract, positionSteps(contract, history));
            history.steps().forEach(s -> s.match().ifPresent(m ->
                    optionRealizedByDate.merge(date(s.trade().tradedAt()), m.realizedPnl(), BigDecimal::add)));
        });

        accumulate(cashByDate, cash);
        accumulate(netByDate, netInvested);
        accumulate(stockRealizedByDate, stockRealized);
        accumulate(optionRealizedByDate, optionRealized);
        accumulate(pendingByDate, pendingFractionCost);
        accumulate(byDate(nonTradeItems, TransferType.FEE), accountFees);
        accumulate(byDate(nonTradeItems, TransferType.DIVIDEND), dividends);
        accumulate(byDate(nonTradeItems, TransferType.INTEREST), interest);
        this.firstRecordDate = dates.isEmpty() ? null : dates.first();
    }

    public long accountId() {
        return accountId;
    }

    public String accountName() {
        return accountName;
    }

    /** New York date of the first record of any kind; null = no records. */
    public LocalDate firstRecordDate() {
        return firstRecordDate;
    }

    private static Map<LocalDate, BigDecimal> byDate(Collection<NonTradeItem> items, TransferType type) {
        Map<LocalDate, BigDecimal> out = new TreeMap<>();
        items.stream().filter(i -> i.type() == type)
                .forEach(i -> out.merge(i.date(), i.amount(), BigDecimal::add));
        return out;
    }

    private static void accumulate(Map<LocalDate, BigDecimal> byDate, DayLadder<BigDecimal> steps) {
        byDate.forEach((d, amount) -> steps.set(d, Money.of(steps.last().add(amount))));
    }

    private static DayLadder<Holding> holdingSteps(StockReplay.History h) {
        DayLadder<Holding> out = new DayLadder<>(Holding.NONE);
        List<StockReplay.Step> steps = h.steps();
        BigDecimal cost = Money.ZERO;
        for (int i = 0; i < steps.size(); i++) {
            StockReplay.Step s = steps.get(i);
            if (s.record().type().createsLot()) {
                cost = cost.add(s.record().amount());
            } else if (s.sale().isPresent()) {
                cost = cost.subtract(s.sale().get().soldCost());
            } else if (s.split().isPresent()) {
                cost = s.split().get().costAfter();
            }
            long after = i + 1 < steps.size() ? steps.get(i + 1).holdingBefore() : h.shares();
            out.set(date(s.record().tradedAt()), new Holding(after, cost));
        }
        return out;
    }

    private static DayLadder<OptionPosition> positionSteps(ContractKey contract, ContractHistory h) {
        DayLadder<OptionPosition> out = new DayLadder<>(null);
        for (int i = 0; i < h.steps().size(); i++) {
            List<PositionLot> after = i + 1 < h.steps().size() ? h.steps().get(i + 1).lotsBefore() : h.openLots();
            out.set(date(h.steps().get(i).trade().tradedAt()), PositionBuilder.fromLots(contract, after).orElse(null));
        }
        return out;
    }

    /** The account at the close of a trading day (rules 2-9). */
    DayValue at(LocalDate day, ClosePrices prices) {
        BigDecimal optionValue = Money.ZERO;
        BigDecimal stockValue = Money.ZERO;
        BigDecimal optionUnrealized = Money.ZERO;
        BigDecimal stockUnrealized = Money.ZERO;
        List<ValueReason> expired = new ArrayList<>();
        List<ValueReason> noPrice = new ArrayList<>();
        List<ValueReason> estimated = new ArrayList<>();
        for (Map.Entry<ContractKey, DayLadder<OptionPosition>> e : options.entrySet()) {
            OptionPosition p = e.getValue().at(day);
            if (p == null) {
                continue;
            }
            ValueReason.Holding holding = ValueReason.Holding.option(e.getKey());
            if (e.getKey().expirationDate().isBefore(day)) {
                expired.add(ValueReason.expired(this, holding));
                continue;
            }
            Optional<Valued> v = value(p, day, prices);
            if (v.isEmpty()) {
                noPrice.add(ValueReason.noPrice(this, holding));
                continue;
            }
            optionValue = optionValue.add(v.get().row().marketValue());
            optionUnrealized = optionUnrealized.add(v.get().row().unrealizedPnl());
            if (v.get().price().estimated()) {
                estimated.add(ValueReason.estimated(this, holding, v.get().price()));
            }
        }
        for (Map.Entry<String, DayLadder<Holding>> e : stocks.entrySet()) {
            Holding held = e.getValue().at(day);
            if (held.shares() == 0) {
                continue;
            }
            ValueReason.Holding holding = ValueReason.Holding.stock(e.getKey());
            Optional<DayPrice> price = prices.underlying(e.getKey(), day, splitsOf(e.getKey()));
            if (price.isEmpty()) {
                noPrice.add(ValueReason.noPrice(this, holding));
                continue;
            }
            RowValuation row = UnrealizedValuation.stock(held.shares(), held.cost(), price.get().value());
            stockValue = stockValue.add(row.marketValue());
            stockUnrealized = stockUnrealized.add(row.unrealizedPnl());
            if (price.get().estimated()) {
                estimated.add(ValueReason.estimated(this, holding, price.get()));
            }
        }

        List<ValueReason> reasons = new ArrayList<>();
        if (!prices.recordedOn(day) && !(noPrice.isEmpty() && estimated.isEmpty())) {
            reasons.add(ValueReason.noCloseRecord(this));
            reasons.addAll(expired);
        } else {
            reasons.addAll(expired);
            reasons.addAll(noPrice);
        }
        DayValue.Status status = DayValue.Status.GAP;
        if (reasons.isEmpty()) {
            reasons.addAll(estimated);
            status = estimated.isEmpty() ? DayValue.Status.OK : DayValue.Status.ESTIMATED;
        }
        return new DayValue(day, status, cash.at(day), stockValue, optionValue, netInvested.at(day), reasons,
                new PnlParts(stockRealized.at(day), optionRealized.at(day), stockUnrealized, optionUnrealized,
                        pendingFractionCost.at(day), dividends.at(day), interest.at(day), accountFees.at(day)));
    }

    private record Valued(RowValuation row, DayPrice price) {
    }

    /** FEAT-017 / FEAT-062 valuation of one contract with the day's price; empty = no usable price. */
    private Optional<Valued> value(OptionPosition p, LocalDate day, ClosePrices prices) {
        ContractKey c = p.contract();
        AdjustedContract a = adjusted.get(c);
        if (a == null) {
            ContractKey old = beforeExpirationAdjustment.get(c);
            return prices.option(old == null ? List.of(c) : List.of(c, old), day, splitsOf(c.symbol()))
                    .map(price -> new Valued(row(p, p.multiplier(), day, price.value()), price));
        }
        Optional<BigDecimal> manual = prices.manualOn(c, day);
        if (manual.isPresent()) {
            return Optional.of(new Valued(row(p, p.multiplier(), day, manual.get()),
                    new DayPrice(manual.get(), null, true)));
        }
        // by its deliverable: a unit of one contract (multiplier 1), as on the positions page
        return prices.underlying(a.deliverableSymbol(), day, splitsOf(a.deliverableSymbol()))
                .map(price -> new Valued(row(p, 1, day, a.valuePerContract(price.value())), price));
    }

    private static RowValuation row(OptionPosition p, int multiplier, LocalDate day, BigDecimal mark) {
        return UnrealizedValuation.option(p.direction() == PositionDirection.LONG, p.contracts(), multiplier,
                p.openingNetTotal(), p.contract().expirationDate(), day, mark);
    }

    private NavigableSet<LocalDate> splitsOf(String symbol) {
        return splits.getOrDefault(symbol, Collections.emptyNavigableSet());
    }

    private static LocalDate date(Instant t) {
        return MarketTime.toLocal(t).toLocalDate();
    }
}
