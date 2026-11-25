package com.optionmgr.statistics.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * FEAT-031 chart B (Q280): net premium per New York month of the trade time = STO / STC net amounts received minus
 * BTO / BTC net amounts paid (net amounts include fees, Q6). Pure Java.
 */
public final class PremiumStatistics {

    private PremiumStatistics() {
    }

    /** One BTO / STO / BTC / STC trade; {@code netAmount} is the stored (positive) net amount. */
    public record Trade(TradeAction action, BigDecimal netAmount, Instant tradedAt) {
        public Trade {
            Objects.requireNonNull(action, "action");
            if (!counted(action)) {
                throw new IllegalArgumentException("not a premium trade: " + action);
            }
        }
    }

    /** Q280: only the four user trade actions carry premium (EXP / ASG / EXR do not). */
    public static boolean counted(TradeAction action) {
        return action == TradeAction.BTO || action == TradeAction.STO || action == TradeAction.BTC
                || action == TradeAction.STC;
    }

    /** {@code paid} is positive (the amount paid); {@code net = received - paid}. */
    public record Sums(int tradeCount, BigDecimal received, BigDecimal paid) {
        static final Sums EMPTY = new Sums(0, Money.ZERO, Money.ZERO);

        public BigDecimal net() {
            return received.subtract(paid);
        }

        Sums plus(Trade t) {
            BigDecimal amount = Money.of(t.netAmount());
            return t.action().receivesCash()
                    ? new Sums(tradeCount + 1, received.add(amount), paid)
                    : new Sums(tradeCount + 1, received, paid.add(amount));
        }
    }

    public record Month(YearMonth month, Sums sums) {
    }

    public record MonthlyPremium(Sums total, List<Month> months) {
    }

    /** Chart B over {@code axis} (the same months as chart A; months without trades are 0). */
    public static MonthlyPremium monthly(Collection<Trade> trades, List<YearMonth> axis) {
        Sums total = Sums.EMPTY;
        Map<YearMonth, Sums> byMonth = new HashMap<>();
        for (Trade t : trades) {
            total = total.plus(t);
            byMonth.merge(YearMonth.from(MarketTime.toLocal(t.tradedAt())), Sums.EMPTY.plus(t),
                    (a, b) -> new Sums(a.tradeCount() + b.tradeCount(), a.received().add(b.received()),
                            a.paid().add(b.paid())));
        }
        List<Month> months = new ArrayList<>();
        for (YearMonth m : axis) {
            months.add(new Month(m, byMonth.getOrDefault(m, Sums.EMPTY)));
        }
        return new MonthlyPremium(total, months);
    }
}
