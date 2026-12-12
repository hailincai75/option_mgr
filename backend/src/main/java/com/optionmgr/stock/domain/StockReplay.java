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
     * @param split         FEAT-028: what a SPLIT did
     */
    public record Step(StockRecord record, long holdingBefore, Optional<SaleMatch> sale, boolean violated,
                       Optional<LotProblem> lotProblem, Optional<SplitOutcome> split) {

        public Step(StockRecord record, long holdingBefore, Optional<SaleMatch> sale, boolean violated,
                    Optional<LotProblem> lotProblem) {
            this(record, holdingBefore, sale, violated, lotProblem, Optional.empty());
        }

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

        /** FEAT-028: what each SPLIT did, replay order. */
        public List<SplitOutcome> splits() {
            return steps.stream().flatMap(st -> st.split().stream()).toList();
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
            if (r.type() == StockTradeType.SPLIT) {
                steps.add(new Step(r, holding, Optional.empty(), false, Optional.empty(),
                        Optional.of(applySplit(lots, r))));
            } else if (r.type().createsLot()) {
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
                .filter(r -> r.tradedAt().isBefore(tradedAt)
                        || (r.tradedAt().equals(tradedAt) && r.type() != StockTradeType.SPLIT && r.id() < id))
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
            lots.set(index, lot.withRemaining(lot.remainingShares() - take, lot.remainingCost().subtract(cost)));
        }
        return new LotSale(lot.sourceId(), lot.type(), lot.tradedAt(), take, cost);
    }

    /**
     * FEAT-028 rules 3-4 (Q317, and the confirmed rule that a later lot left with 0 shares hands its cost to the
     * earliest lot): H = shares held; N = floor(H x new / old); f = H x new / old - N. Every lot but the earliest gets
     * floor(remaining x new / old) shares and keeps its cost; the earliest gets N - the others (plus the cost of
     * later lots left with 0 shares). When f &gt; 0 the fractional share takes cost = earliest cost x f /
     * (earliest new shares + f), HALF_UP to cents, out of the earliest lot. Lots left with 0 shares are used up.
     */
    static SplitOutcome applySplit(List<StockLot> lots, StockRecord r) {
        StockSplitRatio ratio = r.split();
        long oldR = ratio.ratioOld();
        long newR = ratio.ratioNew();
        long h = lots.stream().mapToLong(StockLot::remainingShares).sum();
        BigDecimal costBefore = lots.stream().map(StockLot::remainingCost).reduce(Money.ZERO, BigDecimal::add);
        if (lots.isEmpty()) {
            return new SplitOutcome(r.id(), ratio, r.tradedAt(), 0, 0, Money.ZERO, Money.ZERO, Optional.empty(),
                    List.of());
        }
        long total = h * newR;
        long n = total / oldR;
        long numerator = total % oldR;
        List<StockLot> before = List.copyOf(lots);
        long[] sharesAfter = new long[before.size()];
        BigDecimal[] costAfter = new BigDecimal[before.size()];
        long others = 0;
        BigDecimal merged = Money.ZERO;
        for (int i = 1; i < before.size(); i++) {
            StockLot lot = before.get(i);
            sharesAfter[i] = lot.remainingShares() * newR / oldR;
            if (sharesAfter[i] == 0) {
                merged = merged.add(lot.remainingCost());
                costAfter[i] = Money.ZERO;
            } else {
                costAfter[i] = lot.remainingCost();
            }
            others += sharesAfter[i];
        }
        sharesAfter[0] = n - others;
        BigDecimal earliestCost = before.get(0).remainingCost().add(merged);
        Optional<SplitOutcome.Fraction> fraction = Optional.empty();
        if (numerator > 0) {
            BigDecimal fractionCost = earliestCost.multiply(BigDecimal.valueOf(numerator))
                    .divide(BigDecimal.valueOf(sharesAfter[0] * oldR + numerator), Money.SCALE, RoundingMode.HALF_UP);
            earliestCost = earliestCost.subtract(fractionCost);
            fraction = Optional.of(new SplitOutcome.Fraction(new FractionalShares(numerator, oldR), fractionCost,
                    before.get(0)));
        }
        costAfter[0] = sharesAfter[0] == 0 ? Money.ZERO : earliestCost;
        List<SplitOutcome.LotChange> changes = new ArrayList<>();
        lots.clear();
        for (int i = 0; i < before.size(); i++) {
            StockLot lot = before.get(i);
            int after = Math.toIntExact(sharesAfter[i]);
            changes.add(new SplitOutcome.LotChange(lot, after, costAfter[i], i == 0 && fraction.isPresent()));
            if (after > 0) {
                lots.add(lot.adjusted(new SplitAdjustment(r.id(), ratio, r.tradedAt(), lot.remainingShares(), after,
                        lot.remainingCost(), costAfter[i])));
            }
        }
        BigDecimal costAfterTotal = costBefore.subtract(fraction.map(SplitOutcome.Fraction::cost).orElse(Money.ZERO));
        return new SplitOutcome(r.id(), ratio, r.tradedAt(), h, n, costBefore, costAfterTotal, fraction, changes);
    }

    /** Remaining cost x taken / remaining shares, HALF_UP to cents (Q69, Q87). */
    static BigDecimal partialCost(BigDecimal remainingCost, int take, int remainingShares) {
        return remainingCost.multiply(BigDecimal.valueOf(take))
                .divide(BigDecimal.valueOf(remainingShares), Money.SCALE, PARTIAL_COST_ROUNDING);
    }
}
