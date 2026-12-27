package com.optionmgr.performance.domain;

import com.optionmgr.quote.domain.ClosePrice;
import com.optionmgr.trade.domain.ContractKey;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.NavigableSet;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;

/**
 * FEAT-064 rules 6 and 8: which stored close price values a position on day D. Never a price of a later date than D,
 * never adjusted for splits. Pure Java.
 */
public final class ClosePrices {

    /** Rule 8 (Q347): how many trading days a price may be carried. */
    public static final int MAX_CARRIED_TRADING_DAYS = 5;

    private final Map<String, NavigableMap<LocalDate, ClosePrice>> underlyings = new HashMap<>();
    private final Map<ContractKey, NavigableMap<LocalDate, ClosePrice>> options = new HashMap<>();
    /** Days with at least one automatic price quoted on the day ("有收盘记录"). */
    private final Set<LocalDate> recorded = new HashSet<>();
    private final TradingDays tradingDays;

    public ClosePrices(TradingDays tradingDays) {
        this.tradingDays = tradingDays;
    }

    public void add(String symbol, ClosePrice p) {
        add(underlyings.computeIfAbsent(symbol, k -> new TreeMap<>()), p);
    }

    public void add(ContractKey contract, ClosePrice p) {
        add(options.computeIfAbsent(contract, k -> new TreeMap<>()), p);
    }

    private void add(NavigableMap<LocalDate, ClosePrice> rows, ClosePrice p) {
        rows.put(p.snapshotDate(), p);
        if (p.automaticOfDay()) {
            recorded.add(p.snapshotDate());
        }
    }

    /** Whether the system recorded any close price on the day (a manual value alone does not count). */
    public boolean recordedOn(LocalDate day) {
        return recorded.contains(day);
    }

    /** @param splits New York dates of the symbol's splits in the account (a price is not carried over one) */
    public Optional<DayPrice> underlying(String symbol, LocalDate day, NavigableSet<LocalDate> splits) {
        return price(rows(underlyings.get(symbol)), day, splits);
    }

    /** @param keys the contract, then the contract before an expiration adjustment (FEAT-043) if any */
    public Optional<DayPrice> option(List<ContractKey> keys, LocalDate day, NavigableSet<LocalDate> splits) {
        return price(keys.stream().map(options::get).filter(r -> r != null).toList(), day, splits);
    }

    /** The manual value recorded for exactly that day (adjusted contracts: an older one is not carried). */
    public Optional<BigDecimal> manualOn(ContractKey contract, LocalDate day) {
        NavigableMap<LocalDate, ClosePrice> rows = options.get(contract);
        ClosePrice p = rows == null ? null : rows.get(day);
        return p == null ? Optional.empty() : Optional.ofNullable(p.manual());
    }

    private static List<NavigableMap<LocalDate, ClosePrice>> rows(NavigableMap<LocalDate, ClosePrice> r) {
        return r == null ? List.of() : List.of(r);
    }

    private Optional<DayPrice> price(Collection<NavigableMap<LocalDate, ClosePrice>> sources, LocalDate day,
                                     NavigableSet<LocalDate> splits) {
        for (NavigableMap<LocalDate, ClosePrice> rows : sources) {
            ClosePrice p = rows.get(day);
            if (p != null && p.complete()) {
                return Optional.of(p.manual() != null ? new DayPrice(p.manual(), null, true)
                        : new DayPrice(p.automatic(), null, false));
            }
        }
        DayPrice best = null;
        for (NavigableMap<LocalDate, ClosePrice> rows : sources) {
            for (ClosePrice p : rows.headMap(day, true).descendingMap().values()) {
                if (tradingDays.count(p.snapshotDate(), day) > MAX_CARRIED_TRADING_DAYS) {
                    break; // a record's price is never later than its day
                }
                DayPrice c = carried(p, day);
                if (c != null && (best == null || c.carriedFrom().isAfter(best.carriedFrom()))) {
                    best = c;
                }
            }
        }
        if (best == null || tradingDays.count(best.carriedFrom(), day) > MAX_CARRIED_TRADING_DAYS) {
            return Optional.empty();
        }
        LocalDate lastSplit = splits.floor(day);
        return lastSplit != null && lastSplit.isAfter(best.carriedFrom()) ? Optional.empty() : Optional.of(best);
    }

    private static DayPrice carried(ClosePrice p, LocalDate day) {
        if (p.manual() != null) {
            return new DayPrice(p.manual(), p.snapshotDate(), true);
        }
        if (p.automatic() == null || p.quoteDate() == null || !p.quoteDate().isBefore(day)) {
            return null;
        }
        return new DayPrice(p.automatic(), p.quoteDate(), false);
    }
}
