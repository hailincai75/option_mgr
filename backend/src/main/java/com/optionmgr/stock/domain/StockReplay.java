package com.optionmgr.stock.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * FEAT-011 replay of the stock records of one account and one symbol, in (time, entry order). BUY, TRANSFER_IN and
 * the generated buys add a lot; an outflow takes shares from lots:
 * <ul>
 *   <li>a lot taken completely contributes its remaining cost;</li>
 *   <li>a lot taken partly contributes remaining cost x shares taken / remaining shares, HALF_UP to cents
 *       (Q69, Q87), and keeps the rest of its cost.</li>
 * </ul>
 * An outflow without a selection takes the earliest lots (FIFO); FEAT-054: an outflow with a selection (stored, or
 * specified in a request) takes exactly those lots and shares. An outflow of more shares than held at its time (Q15)
 * is a violation, a selection that does not satisfy rule 3 a {@link LotProblem}: either is recorded and not applied,
 * so the replay can continue. Pure Java, no Spring.
 */
public final class StockReplay {

    /** Rounding of a partial lot's cost (Q69 / Q87). */
    public static final RoundingMode PARTIAL_COST_ROUNDING = RoundingMode.HALF_UP;

    private StockReplay() {
    }

    /**
     * One replayed record.
     *
     * @param record        the record
     * @param holdingBefore shares held right before it
     * @param sale          lots taken by a valid outflow; empty for lots and violating outflows
     * @param violated      true for an outflow of more shares than {@code holdingBefore} (Q15)
     * @param lotProblem    FEAT-054: the outflow's selected lots cannot be applied (rule 3); it is then not applied
     */
    public record Step(StockRecord record, long holdingBefore, Optional<SaleMatch> sale, boolean violated,
                       Optional<LotProblem> lotProblem) {

        public Step(StockRecord record, long holdingBefore, Optional<SaleMatch> sale, boolean violated) {
            this(record, holdingBefore, sale, violated, Optional.empty());
        }
    }

    /** All steps in replay order and the lots left at the end (remaining shares &gt; 0, FIFO order). */
    public record History(List<Step> steps, List<StockLot> openLots) {

        public History {
            steps = List.copyOf(steps);
            openLots = List.copyOf(openLots);
        }

        /** First outflow of more shares than held (Q15), in replay order. */
        public Optional<Step> firstViolation() {
            return steps.stream().filter(Step::violated).findFirst();
        }

        /** FEAT-054: first outflow violating Q15 or whose selected lots cannot be applied, in replay order. */
        public Optional<Step> firstProblem() {
            return steps.stream().filter(s -> s.violated() || s.lotProblem().isPresent()).findFirst();
        }

        public Optional<Step> step(long recordId) {
            return steps.stream().filter(s -> s.record().id() == recordId).findFirst();
        }

        /** Current shares = sum of the open lots' remaining shares. */
        public long shares() {
            return openLots.stream().mapToLong(StockLot::remainingShares).sum();
        }
    }

    public static History replay(Collection<StockRecord> records) {
        List<StockRecord> ordered = new ArrayList<>(records);
        ordered.sort(StockRecord.REPLAY_ORDER);
        Map<Long, StockRecord> byId = new HashMap<>();
        Map<Long, Integer> position = new HashMap<>();
        for (int i = 0; i < ordered.size(); i++) {
            byId.put(ordered.get(i).id(), ordered.get(i));
            position.put(ordered.get(i).id(), i);
        }
        Set<Long> seenLots = new HashSet<>();
        List<StockLot> lots = new ArrayList<>();
        List<Step> steps = new ArrayList<>(ordered.size());
        for (StockRecord r : ordered) {
            long holding = lots.stream().mapToLong(StockLot::remainingShares).sum();
            if (r.type().createsLot()) {
                lots.add(new StockLot(r.id(), r.type(), r.tradedAt(), r.shares(), r.amount(), r.shares(), r.amount(),
                        r.note()));
                seenLots.add(r.id());
                steps.add(new Step(r, holding, Optional.empty(), false));
            } else if (r.shares() > holding) {
                steps.add(new Step(r, holding, Optional.empty(), true));
            } else if (r.selection() == null) {
                steps.add(new Step(r, holding, Optional.of(sellFifo(lots, r)), false));
            } else {
                Optional<LotProblem> problem = validate(r, byId, seenLots, lots);
                if (problem.isPresent()) {
                    steps.add(new Step(r, holding, Optional.empty(), false, problem));
                } else {
                    steps.add(new Step(r, holding, Optional.of(sellSelected(lots, r, position)), false));
                }
            }
        }
        return new History(steps, lots);
    }

    /**
     * FEAT-054: the lots open right before an outflow at {@code (tradedAt, id)} - only records earlier in replay order
     * count; FIFO order.
     */
    public static List<StockLot> openLotsBefore(Collection<StockRecord> records, Instant tradedAt, long id) {
        List<StockRecord> earlier = records.stream()
                .filter(r -> r.tradedAt().isBefore(tradedAt) || (r.tradedAt().equals(tradedAt) && r.id() < id))
                .toList();
        return replay(earlier).openLots();
    }

    /** Rule 3 in the order of the API contract: a (not a lot), b (duplicate), c (not yet), d (remaining), e (sum). */
    private static Optional<LotProblem> validate(StockRecord r, Map<Long, StockRecord> byId, Set<Long> seenLots,
                                                 List<StockLot> lots) {
        List<LotTake> takes = r.selection();
        for (LotTake t : takes) {
            StockRecord lot = byId.get(t.lotId());
            if (lot == null) {
                return Optional.of(new LotProblem(LotProblem.Kind.MISSING, t.lotId(), 0, t.shares(), r.shares()));
            }
            if (!lot.type().createsLot()) {
                return Optional.of(new LotProblem(LotProblem.Kind.NOT_A_LOT, t.lotId(), 0, t.shares(), r.shares()));
            }
        }
        Set<Long> ids = new HashSet<>();
        for (LotTake t : takes) {
            if (!ids.add(t.lotId())) {
                return Optional.of(new LotProblem(LotProblem.Kind.DUPLICATE, t.lotId(), 0, t.shares(), r.shares()));
            }
        }
        for (LotTake t : takes) {
            if (!seenLots.contains(t.lotId())) {
                return Optional.of(new LotProblem(LotProblem.Kind.NOT_YET, t.lotId(), 0, t.shares(), r.shares()));
            }
        }
        for (LotTake t : takes) {
            int remaining = lots.stream().filter(l -> l.sourceId() == t.lotId()).mapToInt(StockLot::remainingShares)
                    .findFirst().orElse(0);
            if (t.shares() > remaining) {
                return Optional.of(new LotProblem(LotProblem.Kind.INSUFFICIENT, t.lotId(), remaining, t.shares(),
                        r.shares()));
            }
        }
        long sum = takes.stream().mapToLong(LotTake::shares).sum();
        if (sum != r.shares()) {
            return Optional.of(new LotProblem(LotProblem.Kind.SUM_MISMATCH, 0, 0, sum, r.shares()));
        }
        return Optional.empty();
    }

    /** Takes {@code sale.shares()} from the earliest lots (enough shares are known to be held). */
    private static SaleMatch sellFifo(List<StockLot> lots, StockRecord sale) {
        int toSell = sale.shares();
        List<LotSale> parts = new ArrayList<>();
        while (toSell > 0) {
            int take = Math.min(toSell, lots.get(0).remainingShares());
            parts.add(take(lots, 0, take));
            toSell -= take;
        }
        return match(parts, sale);
    }

    /** FEAT-054: takes the selected (valid) shares, in lot order. */
    private static SaleMatch sellSelected(List<StockLot> lots, StockRecord sale, Map<Long, Integer> position) {
        List<LotTake> takes = new ArrayList<>(sale.selection());
        takes.sort(Comparator.comparingInt(t -> position.get(t.lotId())));
        List<LotSale> parts = new ArrayList<>();
        for (LotTake t : takes) {
            int index = 0;
            while (lots.get(index).sourceId() != t.lotId()) {
                index++;
            }
            parts.add(take(lots, index, t.shares()));
        }
        return match(parts, sale);
    }

    private static SaleMatch match(List<LotSale> parts, StockRecord sale) {
        BigDecimal soldCost = parts.stream().map(LotSale::cost).reduce(Money.ZERO, BigDecimal::add);
        return new SaleMatch(parts, soldCost, sale.amount().subtract(soldCost), sale.mode());
    }

    /** Takes {@code take} shares from {@code lots.get(index)}; removes the lot when it is used up. */
    private static LotSale take(List<StockLot> lots, int index, int take) {
        StockLot lot = lots.get(index);
        BigDecimal cost = take == lot.remainingShares()
                ? lot.remainingCost()
                : partialCost(lot.remainingCost(), take, lot.remainingShares());
        if (take == lot.remainingShares()) {
            lots.remove(index);
        } else {
            lots.set(index, new StockLot(lot.sourceId(), lot.type(), lot.tradedAt(), lot.originalShares(),
                    lot.originalCost(), lot.remainingShares() - take, lot.remainingCost().subtract(cost),
                    lot.note()));
        }
        return new LotSale(lot.sourceId(), lot.type(), lot.tradedAt(), take, cost);
    }

    /** Remaining cost x taken / remaining shares, HALF_UP to cents (Q69, Q87). */
    static BigDecimal partialCost(BigDecimal remainingCost, int take, int remainingShares) {
        return remainingCost.multiply(BigDecimal.valueOf(take))
                .divide(BigDecimal.valueOf(remainingShares), Money.SCALE, PARTIAL_COST_ROUNDING);
    }
}
