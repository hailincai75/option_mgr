package com.optionmgr.quote.service;

import com.optionmgr.calendar.service.TradingCalendarService;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.ClosePrice;
import com.optionmgr.quote.domain.CloseWindow;
import com.optionmgr.quote.domain.OptionState;
import com.optionmgr.quote.domain.UnderlyingState;
import com.optionmgr.quote.repository.OptionQuoteCloseEntity;
import com.optionmgr.quote.repository.OptionQuoteCloseRepository;
import com.optionmgr.quote.repository.UnderlyingQuoteCloseEntity;
import com.optionmgr.quote.repository.UnderlyingQuoteCloseRepository;
import com.optionmgr.trade.domain.ContractKey;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * FEAT-016 Q142 / FEAT-064 rules 5-7: every write to the close records. The 16:20 run overwrites the automatic values
 * of its day; everything else in the day's window (catch-up, refresh, manual values) only fills what is missing, except
 * that a manual value corrects a recorded manual value (Q349). Callers hold the {@link QuoteWriteLock} and a
 * transaction.
 */
@Component
public class ClosePriceRecorder {

    private final UnderlyingQuoteCloseRepository underlyings;
    private final OptionQuoteCloseRepository options;
    private final TradingCalendarService calendar;

    public ClosePriceRecorder(UnderlyingQuoteCloseRepository underlyings, OptionQuoteCloseRepository options,
                              TradingCalendarService calendar) {
        this.underlyings = underlyings;
        this.options = options;
        this.calendar = calendar;
    }

    /** The trading day whose window contains {@code now}, if any (Q343). */
    public Optional<LocalDate> windowDay(Instant now) {
        return CloseWindow.dayAt(MarketTime.toLocal(now), calendar.calendar()::isTradingDay);
    }

    /** The close records of one day. */
    public Day day(LocalDate date) {
        return new Day(date);
    }

    /** The close records of one day, loaded once; every change is saved. */
    public final class Day {

        private final LocalDate date;
        private final Map<String, UnderlyingQuoteCloseEntity> uRows = new HashMap<>();
        private final Map<ContractKey, OptionQuoteCloseEntity> oRows = new HashMap<>();

        private Day(LocalDate date) {
            this.date = date;
            underlyings.findBySnapshotDate(date).forEach(e -> uRows.put(e.getSymbol(), e));
            options.findBySnapshotDate(date).forEach(e -> oRows.put(e.contract(), e));
        }

        public LocalDate date() {
            return date;
        }

        private ClosePrice stored(String symbol) {
            UnderlyingQuoteCloseEntity e = uRows.get(symbol);
            return e == null ? null : e.toClosePrice();
        }

        private ClosePrice stored(ContractKey contract) {
            OptionQuoteCloseEntity e = oRows.get(contract);
            return e == null ? null : e.toClosePrice();
        }

        public boolean missing(String symbol) {
            return ClosePrice.missing(stored(symbol));
        }

        public boolean missing(ContractKey contract) {
            return ClosePrice.missing(stored(contract));
        }

        // ------------------------------------------------------------ 16:20 run (Q142)

        /** The automatic values of the 16:20 run (kept older quotes included). */
        void close(UnderlyingState s, Instant at) {
            automatic(s, at);
        }

        void close(OptionState s, Instant at) {
            automatic(s, at);
        }

        /** The manual price in force after the 16:20 run ({@code s} null / no manual price: none). */
        void closeManual(String symbol, UnderlyingState s, Instant at) {
            if (s != null && s.manual()) {
                manual(s, at);
            } else if (uRows.containsKey(symbol)) {
                UnderlyingQuoteCloseEntity e = uRows.get(symbol);
                e.updateManual(null, null, at);
                underlyings.save(e);
            }
        }

        void closeManual(ContractKey contract, OptionState s, Instant at) {
            if (s != null && s.manual()) {
                manual(s, at);
            } else if (oRows.containsKey(contract)) {
                OptionQuoteCloseEntity e = oRows.get(contract);
                e.updateManual(null, null, at);
                options.save(e);
            }
        }

        // ------------------------------------------------------------ rest of the window (rule 7): only what is missing

        /** After a successful fetch: the day's quote, else the manual price, else (no record yet) the older quote. */
        void fill(UnderlyingState s, Instant at) {
            if (!missing(s.symbol())) {
                return;
            }
            LocalDate quoted = s.price() == null ? null : nyDate(s.quoteTime());
            if (date.equals(quoted)) {
                automatic(s, at);
            } else if (s.manual()) {
                manual(s, at);
            } else if (quoted != null && quoted.isBefore(date) && !uRows.containsKey(s.symbol())) {
                automatic(s, at);
            }
        }

        void fill(OptionState s, Instant at) {
            if (!missing(s.contract())) {
                return;
            }
            LocalDate quoted = nyDate(s.quoteTime());
            if (date.equals(quoted) && s.automaticMark().value() != null) {
                automatic(s, at);
            } else if (s.manual()) {
                manual(s, at);
            } else if (quoted != null && quoted.isBefore(date) && !oRows.containsKey(s.contract())) {
                automatic(s, at);
            }
        }

        /** The manual price in force, when the day's price is missing. */
        void fillManual(UnderlyingState s, Instant at) {
            if (s != null && s.manual() && missing(s.symbol())) {
                manual(s, at);
            }
        }

        void fillManual(OptionState s, Instant at) {
            if (s != null && s.manual() && missing(s.contract())) {
                manual(s, at);
            }
        }

        /** A manual value set by the user inside the window (Q349: also corrects a recorded manual value). */
        void userManual(UnderlyingState s, Instant at) {
            if (ClosePrice.acceptsManual(stored(s.symbol()))) {
                manual(s, at);
            }
        }

        void userManual(OptionState s, Instant at) {
            if (ClosePrice.acceptsManual(stored(s.contract()))) {
                manual(s, at);
            }
        }

        // ------------------------------------------------------------ writes

        private void automatic(UnderlyingState s, Instant at) {
            UnderlyingQuoteCloseEntity e = row(s.symbol());
            e.update(s, at);
            underlyings.save(e);
        }

        private void automatic(OptionState s, Instant at) {
            OptionQuoteCloseEntity e = row(s.contract());
            e.update(s, at);
            options.save(e);
        }

        private void manual(UnderlyingState s, Instant at) {
            UnderlyingQuoteCloseEntity e = row(s.symbol());
            e.updateManual(s.manualPrice(), s.manualEnteredAt(), at);
            underlyings.save(e);
        }

        private void manual(OptionState s, Instant at) {
            OptionQuoteCloseEntity e = row(s.contract());
            e.updateManual(s.manualMark(), s.manualEnteredAt(), at);
            options.save(e);
        }

        private UnderlyingQuoteCloseEntity row(String symbol) {
            return uRows.computeIfAbsent(symbol, s -> new UnderlyingQuoteCloseEntity(date, s));
        }

        private OptionQuoteCloseEntity row(ContractKey contract) {
            return oRows.computeIfAbsent(contract, k -> new OptionQuoteCloseEntity(date, k));
        }
    }

    private static LocalDate nyDate(Instant t) {
        return t == null ? null : MarketTime.toLocal(t).toLocalDate();
    }
}
