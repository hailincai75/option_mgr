package com.optionmgr.statistics.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.trade.domain.ClosedRecordType;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * FEAT-031 charts A, C, D and E: statistics of the realized records (the closed-trades rows of a range). Monthly
 * sums and the per-symbol rows are {@link PnlSummary}'s (FEAT-008 / FEAT-040), so they equal the P&amp;L summary of
 * the same range. Rounding is HALF_UP everywhere. Pure Java.
 */
public final class RealizedStatistics {

    public static final RoundingMode ROUNDING = RoundingMode.HALF_UP;
    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);
    /** Q278: maximum number of histogram bins. */
    public static final int MAX_BINS = 10;

    private RealizedStatistics() {
    }

    /**
     * One closed record (closed-trades row).
     *
     * @param type        option or stock
     * @param action      option rows: BTC / STC / EXP / ASG / EXR; null for stock sales
     * @param symbol      underlying
     * @param closedAt    close / expiry / assignment / exercise / sale time
     * @param realizedPnl realized P&amp;L (scale 2)
     * @param contracts   option rows: contracts closed; stock rows: 0
     */
    public record Record(ClosedRecordType type, TradeAction action, String symbol, Instant closedAt,
                         BigDecimal realizedPnl, int contracts) {
        public Record {
            Objects.requireNonNull(type, "type");
            Objects.requireNonNull(realizedPnl, "realizedPnl");
            if (type == ClosedRecordType.OPTION) {
                Objects.requireNonNull(action, "action");
            }
        }

        PnlSummary.Entry entry() {
            return new PnlSummary.Entry(type, symbol, closedAt, realizedPnl);
        }

        /** Q276: assigned / exercised option rows (0.00, premium moved to the stock) are not won or lost. */
        ExcludedReason excludedReason() {
            if (type != ClosedRecordType.OPTION) {
                return null;
            }
            return switch (action) {
                case ASG -> ExcludedReason.ASSIGNMENT;
                case EXR -> ExcludedReason.EXERCISE;
                default -> null;
            };
        }
    }

    // ------------------------------------------------------------------ chart A

    public record Month(YearMonth month, int closedCount, BigDecimal realizedPnl, BigDecimal cumulativeRealizedPnl) {
    }

    public record MonthlyRealized(int closedCount, BigDecimal realizedPnlTotal, List<Month> months) {
    }

    /** Chart A over {@code axis} (Q274: every month, cumulative from 0 at the range start). */
    public static MonthlyRealized monthly(Collection<Record> records, List<YearMonth> axis) {
        PnlSummary s = summary(records);
        Map<YearMonth, PnlSummary.Group> byMonth = s.byMonth().stream()
                .collect(Collectors.toMap(PnlSummary.MonthGroup::month, g -> g.breakdown().all()));
        List<Month> months = new ArrayList<>();
        BigDecimal cumulative = Money.ZERO;
        for (YearMonth m : axis) {
            PnlSummary.Group g = byMonth.getOrDefault(m, PnlSummary.Group.EMPTY);
            cumulative = cumulative.add(g.realizedPnl());
            months.add(new Month(m, g.closedCount(), g.realizedPnl(), cumulative));
        }
        return new MonthlyRealized(s.total().all().closedCount(), s.total().all().realizedPnl(), months);
    }

    // ------------------------------------------------------------------ chart C

    /** Rule 6: P&amp;L summary symbol rows, highest realized P&amp;L first, ties by symbol ascending. */
    public static List<PnlSummary.SymbolGroup> bySymbol(Collection<Record> records) {
        return summary(records).bySymbol().stream()
                .sorted(Comparator.comparing((PnlSummary.SymbolGroup g) -> g.breakdown().all().realizedPnl())
                        .reversed().thenComparing(PnlSummary.SymbolGroup::symbol))
                .toList();
    }

    private static PnlSummary summary(Collection<Record> records) {
        return PnlSummary.of(records.stream().map(Record::entry).toList());
    }

    // ------------------------------------------------------------------ chart D

    /** Q276: why a record is not counted as a win / loss. Listed in this order. */
    public enum ExcludedReason {
        ASSIGNMENT, EXERCISE
    }

    public record Excluded(ExcludedReason reason, int count) {
    }

    /** One bin {@code [lower, upper)} (whole dollars). */
    public record Bin(BigDecimal lower, BigDecimal upper, int count) {
    }

    /** @param binWidth null when there is no included record */
    public record Histogram(BigDecimal binWidth, List<Bin> bins) {
    }

    public record WinLoss(int includedCount, int excludedCount, List<Excluded> excluded, int winCount, int lossCount,
                          int breakevenCount, BigDecimal winRatePercent, BigDecimal averageWin,
                          BigDecimal averageLoss, BigDecimal winLossRatio, BigDecimal largestWin,
                          BigDecimal largestLoss, Histogram histogram) {
    }

    /** Chart D (Q275 - Q278): one record = one closed-trades row; 0.00 is breakeven and counts in the rate. */
    public static WinLoss winLoss(Collection<Record> records) {
        Map<ExcludedReason, Integer> excluded = new EnumMap<>(ExcludedReason.class);
        List<BigDecimal> included = new ArrayList<>();
        for (Record r : records) {
            ExcludedReason reason = r.excludedReason();
            if (reason == null) {
                included.add(r.realizedPnl());
            } else {
                excluded.merge(reason, 1, Integer::sum);
            }
        }
        List<BigDecimal> wins = included.stream().filter(v -> v.signum() > 0).toList();
        List<BigDecimal> losses = included.stream().filter(v -> v.signum() < 0).toList();
        int breakeven = included.size() - wins.size() - losses.size();
        BigDecimal winRate = included.isEmpty() ? null
                : BigDecimal.valueOf(wins.size()).multiply(HUNDRED)
                        .divide(BigDecimal.valueOf(included.size()), 1, ROUNDING);
        BigDecimal avgWin = average(wins);
        BigDecimal avgLoss = average(losses);
        BigDecimal ratio = avgWin == null || avgLoss == null ? null : avgWin.divide(avgLoss.abs(), 2, ROUNDING);
        List<Excluded> excludedList = excluded.entrySet().stream()
                .map(e -> new Excluded(e.getKey(), e.getValue())).toList();
        int excludedCount = excludedList.stream().mapToInt(Excluded::count).sum();
        return new WinLoss(included.size(), excludedCount, excludedList, wins.size(), losses.size(), breakeven,
                winRate, avgWin, avgLoss, ratio,
                wins.stream().max(Comparator.naturalOrder()).orElse(null),
                losses.stream().min(Comparator.naturalOrder()).orElse(null),
                histogram(included));
    }

    private static BigDecimal average(List<BigDecimal> values) {
        if (values.isEmpty()) {
            return null;
        }
        return values.stream().reduce(BigDecimal.ZERO, BigDecimal::add)
                .divide(BigDecimal.valueOf(values.size()), Money.SCALE, ROUNDING);
    }

    /**
     * Q278: bin width = the smallest of 10, 20, 50, 100, 200, 500, ... giving at most {@value #MAX_BINS} bins;
     * bins are {@code [lower, upper)}, from floor(min / width) x width to the bin holding the maximum.
     */
    public static Histogram histogram(List<BigDecimal> values) {
        if (values.isEmpty()) {
            return new Histogram(null, List.of());
        }
        BigDecimal min = values.stream().min(Comparator.naturalOrder()).orElseThrow();
        BigDecimal max = values.stream().max(Comparator.naturalOrder()).orElseThrow();
        BigDecimal width = null;
        for (int i = 0; width == null; i++) {
            BigDecimal candidate = binWidth(i);
            long bins = floorDiv(max, candidate) - floorDiv(min, candidate) + 1;
            if (bins <= MAX_BINS) {
                width = candidate;
            }
        }
        final BigDecimal w = width;
        long first = floorDiv(min, w);
        long last = floorDiv(max, w);
        Map<Long, Long> counts = values.stream()
                .collect(Collectors.groupingBy(v -> floorDiv(v, w), Collectors.counting()));
        List<Bin> bins = new ArrayList<>();
        for (long k = first; k <= last; k++) {
            bins.add(new Bin(w.multiply(BigDecimal.valueOf(k)), w.multiply(BigDecimal.valueOf(k + 1)),
                    counts.getOrDefault(k, 0L).intValue()));
        }
        return new Histogram(w, bins);
    }

    /** The i-th width of the 1-2-5 series starting at 10: 10, 20, 50, 100, 200, 500, ... (scale 0). */
    static BigDecimal binWidth(int i) {
        int[] mantissa = {1, 2, 5};
        return BigDecimal.valueOf(mantissa[i % 3]).scaleByPowerOfTen(1 + i / 3).setScale(0, RoundingMode.UNNECESSARY);
    }

    private static long floorDiv(BigDecimal value, BigDecimal width) {
        return value.divide(width, 0, RoundingMode.FLOOR).longValueExact();
    }

    // ------------------------------------------------------------------ chart E

    /** Q281: how an option ended (long and short together). Always listed in this order. */
    public enum EndingType {
        CLOSE, EXPIRE, ASSIGN, EXERCISE;

        static EndingType of(TradeAction action) {
            return switch (action) {
                case BTC, STC -> CLOSE;
                case EXP -> EXPIRE;
                case ASG -> ASSIGN;
                case EXR -> EXERCISE;
                default -> throw new IllegalArgumentException("not an ending: " + action);
            };
        }
    }

    /** @param percent contracts / total contracts x 100, 1 decimal; null when there is no contract */
    public record Ending(EndingType type, int contracts, int count, BigDecimal percent) {
    }

    public record Endings(int totalContracts, int totalCount, List<Ending> byType) {
    }

    /** Chart E over the option rows (stock sales are ignored). */
    public static Endings endings(Collection<Record> records) {
        Map<EndingType, int[]> acc = new EnumMap<>(EndingType.class);
        for (EndingType t : EndingType.values()) {
            acc.put(t, new int[2]);
        }
        for (Record r : records) {
            if (r.type() != ClosedRecordType.OPTION) {
                continue;
            }
            int[] a = acc.get(EndingType.of(r.action()));
            a[0] += r.contracts();
            a[1]++;
        }
        int totalContracts = acc.values().stream().mapToInt(a -> a[0]).sum();
        int totalCount = acc.values().stream().mapToInt(a -> a[1]).sum();
        Function<Integer, BigDecimal> percent = c -> totalContracts == 0 ? null
                : BigDecimal.valueOf(c).multiply(HUNDRED).divide(BigDecimal.valueOf(totalContracts), 1, ROUNDING);
        List<Ending> byType = acc.entrySet().stream()
                .map(e -> new Ending(e.getKey(), e.getValue()[0], e.getValue()[1], percent.apply(e.getValue()[0])))
                .toList();
        return new Endings(totalContracts, totalCount, byType);
    }
}
