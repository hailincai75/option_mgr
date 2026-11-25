package com.optionmgr.statistics.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;

/**
 * FEAT-031 chart F (Q282 / Q283): current option positions grouped by the Monday-to-Sunday week of their recorded
 * expiration date; positions already expired (expiration date before today) form their own group. Money = frozen
 * cash. Pure Java.
 */
public final class ExpirationWeeks {

    private ExpirationWeeks() {
    }

    /** One current position (one contract row of the positions page). */
    public record Position(LocalDate expirationDate, int contracts, BigDecimal frozenCash) {
        public Position {
            Objects.requireNonNull(expirationDate, "expirationDate");
            Objects.requireNonNull(frozenCash, "frozenCash");
        }
    }

    public record Group(int positionCount, int contracts, BigDecimal frozen) {
        static final Group EMPTY = new Group(0, 0, Money.ZERO);

        Group plus(Position p) {
            return new Group(positionCount + 1, contracts + p.contracts(), frozen.add(p.frozenCash()));
        }
    }

    public record Week(LocalDate weekStart, LocalDate weekEnd, Group group) {
    }

    /**
     * @param total              all positions
     * @param expiredUnprocessed null when no position is expired
     * @param weeks              weeks with positions, ascending
     */
    public record Result(Group total, Group expiredUnprocessed, List<Week> weeks) {
    }

    public static LocalDate weekStart(LocalDate date) {
        return date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }

    /** Positions expiring today belong to this week, not to the expired group. */
    public static Result of(Collection<Position> positions, LocalDate today) {
        Group total = Group.EMPTY;
        Group expired = null;
        Map<LocalDate, Group> weeks = new TreeMap<>();
        for (Position p : positions) {
            total = total.plus(p);
            if (p.expirationDate().isBefore(today)) {
                expired = (expired == null ? Group.EMPTY : expired).plus(p);
            } else {
                weeks.merge(weekStart(p.expirationDate()), Group.EMPTY.plus(p),
                        (a, b) -> new Group(a.positionCount() + b.positionCount(), a.contracts() + b.contracts(),
                                a.frozen().add(b.frozen())));
            }
        }
        return new Result(total, expired, weeks.entrySet().stream()
                .map(e -> new Week(e.getKey(), e.getKey().plusDays(6), e.getValue())).toList());
    }
}
