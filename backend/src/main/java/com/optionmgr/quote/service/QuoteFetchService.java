package com.optionmgr.quote.service;

import com.optionmgr.calendar.service.FetchAttempt;
import com.optionmgr.calendar.service.TradingCalendarService;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.CboeChain;
import com.optionmgr.quote.domain.ChainMatch;
import com.optionmgr.quote.domain.ChainMatcher;
import com.optionmgr.quote.domain.FetchSchedule;
import com.optionmgr.quote.domain.FinnhubQuote;
import com.optionmgr.quote.domain.OptionState;
import com.optionmgr.quote.domain.PriceSource;
import com.optionmgr.quote.domain.QuoteMerge;
import com.optionmgr.quote.domain.QuoteSource;
import com.optionmgr.quote.domain.RunTrigger;
import com.optionmgr.quote.domain.SourceResult;
import com.optionmgr.quote.domain.SymbolFetch;
import com.optionmgr.quote.domain.SymbolResult;
import com.optionmgr.quote.domain.UnderlyingState;
import com.optionmgr.quote.domain.YahooChain;
import com.optionmgr.quote.repository.MarketDataStatusEntity;
import com.optionmgr.quote.repository.MarketDataStatusRepository;
import com.optionmgr.quote.repository.OptionQuoteEntity;
import com.optionmgr.quote.repository.OptionQuoteRepository;
import com.optionmgr.quote.repository.UnderlyingQuoteEntity;
import com.optionmgr.quote.repository.UnderlyingQuoteRepository;
import com.optionmgr.trade.domain.ContractKey;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * FEAT-016 rules 1, 2, 5, 6 / FEAT-052 rules 1-7: one fetch run over the tracked symbols (held in any account, index
 * symbols excluded) from the configured option source (Yahoo or CBOE, never both in one run), Finnhub for the price
 * when the source gave none. Runs are serialized; the network calls happen outside the database transaction, the
 * results are applied in one transaction. FEAT-064: runs inside a trading day's window also fill its missing close
 * prices ({@link ClosePriceRecorder}), {@link #catchUp()} fetches for that purpose. A single symbol's failure never stops the run and never clears stored data.
 */
@Service
public class QuoteFetchService {

    private static final Logger log = LoggerFactory.getLogger(QuoteFetchService.class);

    public static final Duration REFRESH_COOLDOWN = Duration.ofSeconds(60);

    /** One symbol's outcome in a run. */
    public record SymbolOutcome(String symbol, SymbolResult result, QuoteSource optionSource, SourceResult yahooResult,
                                SourceResult cboeResult, SourceResult finnhubResult, PriceSource underlyingPriceSource,
                                String failureDetail) {
    }

    /** {@code performed = false}: refresh refused by the cooldown. */
    public record RefreshOutcome(boolean performed, String reason, List<SymbolOutcome> results) {
    }

    /** Simulated scheduler tick (e2e) or a real one: {@code ran} with its trigger, or the skip reason. */
    public record TickOutcome(boolean ran, RunTrigger trigger, String skipReason, List<SymbolOutcome> results) {
    }

    /**
     * FEAT-064: {@code ran = false} with OUTSIDE_WINDOW ({@code date} null) or NOTHING_MISSING; {@code results} is empty
     * when only manual values were recorded.
     */
    public record CatchUpOutcome(boolean ran, LocalDate date, String skipReason, List<SymbolOutcome> results) {
    }

    /** One run: what was fetched per symbol, and the outcomes. */
    private record Run(List<SymbolFetch> fetches, List<SymbolOutcome> outcomes) {
    }

    /**
     * FEAT-064: positions of a day whose close price is missing and not tried yet in its window.
     *
     * @param prices        symbols whose price is needed (shares, deliverables of adjusted contracts)
     * @param contracts     contracts whose quote is needed
     * @param manualPending a missing position has a manual value that can be recorded
     */
    private record Missing(Set<String> prices, Set<ContractKey> contracts, boolean manualPending) {
        Set<String> symbols() {
            Set<String> out = new HashSet<>(prices);
            contracts.forEach(c -> out.add(c.symbol()));
            return out;
        }
    }

    /** FEAT-052: Yahoo session state of one run (at most one re-handshake; a failed handshake ends Yahoo requests). */
    private static final class YahooRun {
        boolean reHandshaked;
        String handshakeFailure;
    }

    /** FEAT-052: outcome of the Yahoo requests of one symbol. */
    private record YahooOutcome(SourceResult result, String detail) {
        static final YahooOutcome OK = new YahooOutcome(SourceResult.SUCCESS, null);
    }

    private final QuoteProperties props;
    private final QuoteSettings settings;
    private final YahooSession session;
    private final QuoteTransport transport;
    private final HeldPositionsService held;
    private final UnderlyingQuoteRepository underlyings;
    private final OptionQuoteRepository options;
    private final ClosePriceRecorder closes;
    private final MarketDataStatusRepository statuses;
    private final TradingCalendarService calendar;
    private final QuoteWriteLock writeLock;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final QuoteParsers parsers = new QuoteParsers();
    private final ReentrantLock runLock = new ReentrantLock(true);
    /** FEAT-064, guarded by {@link #runLock}: symbols / contracts the source had no quote of {@link #triedDay} for. */
    private final Set<Object> tried = new HashSet<>();
    private LocalDate triedDay;

    public QuoteFetchService(QuoteProperties props, QuoteSettings settings, YahooSession session,
                             QuoteTransport transport, HeldPositionsService held,
                             UnderlyingQuoteRepository underlyings, OptionQuoteRepository options,
                             ClosePriceRecorder closes, MarketDataStatusRepository statuses, TradingCalendarService calendar,
                             QuoteWriteLock writeLock, PlatformTransactionManager txManager, Clock clock) {
        this.props = props;
        this.settings = settings;
        this.session = session;
        this.transport = transport;
        this.held = held;
        this.underlyings = underlyings;
        this.options = options;
        this.closes = closes;
        this.statuses = statuses;
        this.calendar = calendar;
        this.writeLock = writeLock;
        this.tx = new TransactionTemplate(txManager);
        this.clock = clock;
    }

    /** One run now (waits for a run in progress). */
    public List<SymbolOutcome> run(RunTrigger trigger) {
        runLock.lock();
        try {
            return runLocked(trigger, clock.instant()).outcomes();
        } finally {
            runLock.unlock();
        }
    }

    /** "立即刷新": no fetch within 60 s of the last accepted refresh (rule 5). */
    public RefreshOutcome refresh() {
        runLock.lock();
        try {
            Instant now = clock.instant();
            Instant last = statusRow().getLastRefreshAt();
            if (last != null && now.isBefore(last.plus(REFRESH_COOLDOWN))) {
                return new RefreshOutcome(false, "COOLDOWN", List.of());
            }
            tx.executeWithoutResult(s -> {
                MarketDataStatusEntity row = statusRow();
                row.recordRefresh(now);
                statuses.save(row);
            });
            return new RefreshOutcome(true, null, runLocked(RunTrigger.REFRESH, clock.instant()).outcomes());
        } finally {
            runLock.unlock();
        }
    }

    /** The scheduler at the current clock: runs only at a Q270 slot on a FEAT-009 trading day. */
    public TickOutcome tick() {
        LocalDateTime local = MarketTime.toLocal(clock.instant());
        Optional<RunTrigger> slot = FetchSchedule.slotAt(local);
        if (slot.isEmpty()) {
            return new TickOutcome(false, null, "NOT_A_SLOT", List.of());
        }
        if (!calendar.calendar().isTradingDay(local.toLocalDate())) {
            return new TickOutcome(false, null, "NON_TRADING_DAY", List.of());
        }
        return new TickOutcome(true, slot.get(), null, run(slot.get()));
    }

    /** Q147: at startup, a run when it is a trading day between 09:30 and 16:20 New York. */
    public boolean runIfInStartupWindow() {
        LocalDateTime local = MarketTime.toLocal(clock.instant());
        if (!FetchSchedule.inStartupWindow(local.toLocalTime()) || !calendar.calendar().isTradingDay(local.toLocalDate())) {
            return false;
        }
        run(RunTrigger.SCHEDULED);
        return true;
    }

    /**
     * FEAT-064 rule 7: inside the window of a trading day (16:20 to the next trading day's 09:30), fetches the symbols
     * of the positions held at that day's close whose close price is missing, and records what the source has for that
     * day (or a manual value in force). A failed symbol is tried again by the next call; a position the source had no
     * quote of the day for is not tried again in this window (until a restart).
     */
    public CatchUpOutcome catchUp() {
        runLock.lock();
        try {
            Instant now = clock.instant();
            Optional<LocalDate> window = closes.windowDay(now);
            if (window.isEmpty()) {
                return new CatchUpOutcome(false, null, "OUTSIDE_WINDOW", List.of());
            }
            LocalDate day = window.get();
            if (!day.equals(triedDay)) {
                tried.clear();
                triedDay = day;
            }
            HeldPositionsService.Held atClose = held.atEndOf(day);
            Missing missing = tx.execute(s -> missing(atClose, day));
            Set<String> symbols = missing.symbols();
            if (symbols.isEmpty() && !missing.manualPending()) {
                return new CatchUpOutcome(false, day, "NOTHING_MISSING", List.of());
            }
            if (symbols.isEmpty()) {
                inWriteTransaction(() -> fillManual(closes.day(day), atClose, now, underlyingRows(), optionRows()));
                return new CatchUpOutcome(true, day, null, List.of());
            }
            // the symbols' current contracts too, so their latest quotes are updated as by any other run
            Set<ContractKey> contracts = new HashSet<>(missing.contracts());
            held.current().tracked(MarketTime.toLocal(now).toLocalDate(), props::isIndex).contracts().stream()
                    .filter(c -> symbols.contains(c.symbol())).forEach(contracts::add);
            Run run = runLocked(RunTrigger.CATCH_UP, now, new HeldPositionsService.Tracked(symbols, contracts));
            Map<String, SymbolFetch> bySymbol = run.fetches().stream()
                    .collect(Collectors.toMap(SymbolFetch::symbol, Function.identity()));
            Missing still = tx.execute(s -> missing(atClose, day));
            still.prices().stream().filter(p -> bySymbol.containsKey(p) && bySymbol.get(p).priceOk())
                    .forEach(tried::add);
            still.contracts().stream().filter(c -> bySymbol.containsKey(c.symbol())
                    && bySymbol.get(c.symbol()).chainOk()).forEach(tried::add);
            return new CatchUpOutcome(true, day, null, run.outcomes());
        } finally {
            runLock.unlock();
        }
    }

    /** Test support: forgets which positions the catch-up already tried (as a restart does). */
    public void resetCatchUp() {
        runLock.lock();
        try {
            tried.clear();
            triedDay = null;
        } finally {
            runLock.unlock();
        }
    }

    private Missing missing(HeldPositionsService.Held atClose, LocalDate day) {
        ClosePriceRecorder.Day records = closes.day(day);
        HeldPositionsService.Tracked fetchable = atClose.tracked(day, props::isIndex);
        Set<String> prices = new HashSet<>(atClose.stockSymbols());
        atClose.adjustedDeliverables().forEach((contract, deliverable) -> {
            if (!contract.expirationDate().isBefore(day) && records.missing(contract)) {
                prices.add(deliverable);
            }
        });
        prices.removeIf(s -> props.isIndex(s) || !records.missing(s) || tried.contains(s));
        Set<ContractKey> contracts = fetchable.contracts().stream()
                .filter(c -> records.missing(c) && !tried.contains(c)).collect(Collectors.toSet());
        Map<String, UnderlyingQuoteEntity> uRows = underlyingRows();
        Map<ContractKey, OptionQuoteEntity> oRows = optionRows();
        boolean manual = atClose.symbols().stream().anyMatch(s -> records.missing(s) && uRows.containsKey(s)
                && uRows.get(s).toDomain().manual())
                || atClose.contracts().stream().anyMatch(c -> !c.expirationDate().isBefore(day)
                && records.missing(c) && oRows.containsKey(c) && oRows.get(c).toDomain().manual());
        return new Missing(prices, contracts, manual);
    }

    /** FEAT-064: manual values in force of the positions of the day, where the day's price is missing. */
    private static void fillManual(ClosePriceRecorder.Day records, HeldPositionsService.Held atClose, Instant at,
                                   Map<String, UnderlyingQuoteEntity> uRows, Map<ContractKey, OptionQuoteEntity> oRows) {
        for (String s : atClose.symbols()) {
            records.fillManual(state(uRows.get(s)), at);
        }
        for (ContractKey c : notExpired(atClose, records.date())) {
            records.fillManual(state(oRows.get(c)), at);
        }
    }

    /** FEAT-064: at 16:20 the manual values still in force after the run belong to the day's close records. */
    private static void closeManual(ClosePriceRecorder.Day records, HeldPositionsService.Held atClose, Instant at,
                                    Map<String, UnderlyingQuoteEntity> uRows,
                                    Map<ContractKey, OptionQuoteEntity> oRows) {
        for (String s : atClose.symbols()) {
            records.closeManual(s, state(uRows.get(s)), at);
        }
        for (ContractKey c : notExpired(atClose, records.date())) {
            records.closeManual(c, state(oRows.get(c)), at);
        }
    }

    private static List<ContractKey> notExpired(HeldPositionsService.Held held, LocalDate day) {
        return held.contracts().stream().filter(c -> !c.expirationDate().isBefore(day)).toList();
    }

    private static UnderlyingState state(UnderlyingQuoteEntity e) {
        return e == null ? null : e.toDomain();
    }

    private static OptionState state(OptionQuoteEntity e) {
        return e == null ? null : e.toDomain();
    }

    private Map<String, UnderlyingQuoteEntity> underlyingRows() {
        return underlyings.findAll().stream()
                .collect(Collectors.toMap(UnderlyingQuoteEntity::getSymbol, Function.identity()));
    }

    private Map<ContractKey, OptionQuoteEntity> optionRows() {
        Map<ContractKey, OptionQuoteEntity> out = new HashMap<>();
        options.findAll().forEach(e -> out.put(e.contract(), e));
        return out;
    }

    private void inWriteTransaction(Runnable work) {
        writeLock.lock();
        try {
            tx.executeWithoutResult(st -> work.run());
        } finally {
            writeLock.unlock();
        }
    }

    private MarketDataStatusEntity statusRow() {
        return statuses.findById((short) 1).orElseThrow(() -> new IllegalStateException("market_data_status row missing"));
    }

    private Run runLocked(RunTrigger trigger, Instant runAt) {
        return runLocked(trigger, runAt, held.current()
                .tracked(MarketTime.toLocal(runAt).toLocalDate(), props::isIndex));
    }

    private Run runLocked(RunTrigger trigger, Instant runAt, HeldPositionsService.Tracked h) {
        QuoteSettings.Values s = settings.current();
        BigDecimal rate = s.riskFreeRatePercent().movePointLeft(2);
        List<String> symbols = h.symbols().stream().sorted().toList();
        List<SymbolFetch> fetches = new ArrayList<>();
        YahooRun yahooRun = new YahooRun();
        for (String symbol : symbols) {
            if (s.optionSource() == QuoteSource.YAHOO) {
                List<LocalDate> dates = h.contractsOf(symbol).stream().map(ContractKey::expirationDate).distinct()
                        .sorted().toList();
                fetches.add(fetchYahoo(symbol, dates, yahooRun));
            } else {
                fetches.add(fetchSymbol(symbol));
            }
        }
        List<SymbolOutcome> outcomes = new ArrayList<>();
        inWriteTransaction(() -> outcomes.addAll(apply(trigger, runAt, h, fetches, rate)));
        long ok = outcomes.stream().filter(o -> o.result() == SymbolResult.SUCCESS).count();
        if (ok == outcomes.size()) {
            log.info("Quotes {} run ({}): {} symbols updated", trigger, s.optionSource(), ok);
        } else {
            log.warn("Quotes {} run ({}): {} of {} symbols without chain ({})", trigger, s.optionSource(),
                    outcomes.size() - ok, outcomes.size(), outcomes.stream()
                            .filter(o -> o.result() != SymbolResult.SUCCESS)
                            .map(o -> o.symbol() + " " + o.failureDetail()).collect(Collectors.joining(", ")));
        }
        return new Run(fetches, outcomes);
    }

    /** Network part for one symbol: CBOE, then Finnhub when there is no CBOE price. Never throws. */
    SymbolFetch fetchSymbol(String symbol) {
        SourceResult cboeResult;
        CboeChain chain = null;
        String cboeDetail = null;
        try {
            FetchAttempt a = transport.cboe(symbol);
            switch (a) {
                case FetchAttempt.NetworkError e -> {
                    cboeResult = SourceResult.NETWORK_ERROR;
                    cboeDetail = e.detail();
                }
                case FetchAttempt.Response r when r.status() != 200 -> {
                    cboeResult = SourceResult.HTTP_ERROR;
                    cboeDetail = "HTTP " + r.status();
                }
                case FetchAttempt.Response r -> {
                    try {
                        chain = parsers.parseCboe(r.body());
                        cboeResult = SourceResult.SUCCESS;
                    } catch (QuoteParsers.InvalidResponseException e) {
                        cboeResult = SourceResult.INVALID_RESPONSE;
                        cboeDetail = e.getMessage();
                    }
                }
                case FetchAttempt.NoKey k -> cboeResult = SourceResult.NETWORK_ERROR;
            }
        } catch (RuntimeException e) {
            cboeResult = SourceResult.INVALID_RESPONSE;
            cboeDetail = e.getClass().getSimpleName();
            chain = null;
        }
        if (chain != null && chain.hasPrice()) {
            return new SymbolFetch(symbol, cboeResult, chain, cboeDetail, null, null, null);
        }
        Finnhub f = finnhub(symbol);
        return new SymbolFetch(symbol, cboeResult, chain, cboeDetail, f.result(), f.quote(), f.detail());
    }

    /**
     * FEAT-052 network part for one symbol: one Yahoo request per held expiration (ascending; one request without
     * {@code date} for a stock-only symbol), the session handshake when needed, Finnhub when Yahoo gave no price.
     * One failed request fails the whole symbol. Never throws.
     */
    SymbolFetch fetchYahoo(String symbol, List<LocalDate> dates, YahooRun run) {
        Map<LocalDate, YahooChain> chains = new LinkedHashMap<>();
        List<YahooChain> responses = new ArrayList<>();
        YahooOutcome outcome;
        try {
            outcome = yahooRequests(symbol, dates, run, chains, responses);
        } catch (RuntimeException e) {
            outcome = new YahooOutcome(SourceResult.INVALID_RESPONSE, "INVALID_RESPONSE (" + e.getClass().getSimpleName()
                    + ")");
        }
        YahooChain price = null;
        if (outcome.result() == SourceResult.SUCCESS) {
            for (YahooChain c : responses) {
                if (c.hasPrice()) {
                    price = c;
                }
            }
        } else {
            chains.clear();
        }
        if (price != null) {
            return SymbolFetch.yahoo(symbol, outcome.result(), chains, price, outcome.detail(), null, null, null);
        }
        Finnhub f = finnhub(symbol);
        return SymbolFetch.yahoo(symbol, outcome.result(), chains, null, outcome.detail(), f.result(), f.quote(),
                f.detail());
    }

    private YahooOutcome yahooRequests(String symbol, List<LocalDate> dates, YahooRun run,
                                       Map<LocalDate, YahooChain> chains, List<YahooChain> responses) {
        if (run.handshakeFailure != null) {
            return new YahooOutcome(SourceResult.HANDSHAKE_FAILED, run.handshakeFailure);
        }
        if (session.crumb() == null && !handshake(run)) {
            return new YahooOutcome(SourceResult.HANDSHAKE_FAILED, run.handshakeFailure);
        }
        List<LocalDate> requests = dates.isEmpty() ? Collections.singletonList(null) : dates;
        for (LocalDate date : requests) {
            String where = date == null ? "stock quote" : date.toString();
            FetchAttempt a = transport.yahooOptions(symbol, date, session.crumb());
            boolean retried = false;
            if (rejected(a) && !run.reHandshaked) {
                run.reHandshaked = true;
                session.clear();
                if (!handshake(run)) {
                    return new YahooOutcome(SourceResult.HANDSHAKE_FAILED, run.handshakeFailure);
                }
                a = transport.yahooOptions(symbol, date, session.crumb());
                retried = true;
            }
            String suffix = " (" + where + (retried ? ", after re-handshake" : "") + ")";
            switch (a) {
                case FetchAttempt.NetworkError e -> {
                    return new YahooOutcome(SourceResult.NETWORK_ERROR, e.detail() + suffix);
                }
                case FetchAttempt.Response r when r.status() != 200 -> {
                    return new YahooOutcome(SourceResult.HTTP_ERROR, "HTTP " + r.status() + suffix);
                }
                case FetchAttempt.Response r -> {
                    try {
                        YahooChain c = parsers.parseYahoo(r.body());
                        responses.add(c);
                        if (date != null) {
                            chains.put(date, c);
                        }
                    } catch (QuoteParsers.InvalidResponseException e) {
                        log.warn("Quotes: Yahoo response for {} ({}) is invalid: {}", symbol, where, e.getMessage());
                        return new YahooOutcome(SourceResult.INVALID_RESPONSE, "INVALID_RESPONSE" + suffix);
                    }
                }
                case FetchAttempt.NoKey k -> {
                    return new YahooOutcome(SourceResult.NETWORK_ERROR, "NETWORK_ERROR" + suffix);
                }
            }
        }
        return YahooOutcome.OK;
    }

    /** A new session; false (and the run's handshake failure set) when it failed. */
    private boolean handshake(YahooRun run) {
        QuoteTransport.Handshake h = transport.yahooHandshake();
        if (h instanceof QuoteTransport.Handshake.Ok ok) {
            session.set(ok.crumb());
            return true;
        }
        session.clear();
        run.handshakeFailure = "handshake failed (" + ((QuoteTransport.Handshake.Failed) h).detail() + ")";
        return false;
    }

    /** 401 / 403: the session was refused. */
    private static boolean rejected(FetchAttempt a) {
        return a instanceof FetchAttempt.Response r && (r.status() == 401 || r.status() == 403);
    }

    private record Finnhub(SourceResult result, FinnhubQuote quote, String detail) {
    }

    private Finnhub finnhub(String symbol) {
        try {
            FetchAttempt a = transport.finnhubQuote(symbol);
            return switch (a) {
                case FetchAttempt.NoKey k -> new Finnhub(SourceResult.NO_KEY, null, null);
                case FetchAttempt.NetworkError e -> new Finnhub(SourceResult.NETWORK_ERROR, null, e.detail());
                case FetchAttempt.Response r when r.status() != 200 ->
                        new Finnhub(SourceResult.HTTP_ERROR, null, "HTTP " + r.status());
                case FetchAttempt.Response r -> {
                    try {
                        yield new Finnhub(SourceResult.SUCCESS, parsers.parseFinnhub(r.body()), null);
                    } catch (QuoteParsers.InvalidResponseException e) {
                        yield new Finnhub(SourceResult.INVALID_RESPONSE, null, e.getMessage());
                    }
                }
            };
        } catch (RuntimeException e) {
            return new Finnhub(SourceResult.INVALID_RESPONSE, null, e.getClass().getSimpleName());
        }
    }

    private List<SymbolOutcome> apply(RunTrigger trigger, Instant runAt, HeldPositionsService.Tracked h,
                                      List<SymbolFetch> fetches, BigDecimal rate) {
        Map<String, UnderlyingQuoteEntity> uRows = underlyingRows();
        Map<ContractKey, OptionQuoteEntity> oRows = optionRows();
        // Q142: the 16:20 run records its day; FEAT-064: any other run inside a day's window fills what is missing
        boolean closeRun = trigger == RunTrigger.CLOSE;
        ClosePriceRecorder.Day close = (closeRun ? Optional.of(MarketTime.toLocal(runAt).toLocalDate())
                : closes.windowDay(runAt)).map(closes::day).orElse(null);
        List<SymbolOutcome> outcomes = new ArrayList<>();
        boolean anyChain = false;
        for (SymbolFetch f : fetches) {
            List<String> extra = new ArrayList<>();
            if (f.chainOk()) {
                anyChain = true;
                Set<ContractKey> contracts = h.contractsOf(f.symbol());
                for (Match m : matches(f, contracts)) {
                    if (m.match() instanceof ChainMatch.Ambiguous a) {
                        extra.add("ambiguous: " + String.join(",", a.codes()));
                        log.warn("Quotes: {} matches several option codes {}", m.contract().label(), a.codes());
                    }
                    OptionQuoteEntity row = oRows.get(m.contract());
                    OptionState before = row == null ? null : row.toDomain();
                    OptionState after = f.optionSource() == QuoteSource.YAHOO
                            ? QuoteMerge.yahooOption(before, m.contract(), m.match(), m.yahoo(), rate, runAt)
                            : QuoteMerge.option(before, m.contract(), m.match(), f.chain().timestamp(), runAt);
                    if (after == null) {
                        continue;
                    }
                    if (row == null) {
                        row = new OptionQuoteEntity(m.contract());
                        oRows.put(m.contract(), row);
                    }
                    row.update(after);
                    options.save(row);
                    // Q142 / FEAT-052: the stored values (kept ones included) of contracts in the chain
                    if (close != null && m.match().found() && after.quoted()) {
                        if (closeRun) {
                            close.close(after, runAt);
                        } else {
                            close.fill(after, runAt);
                        }
                    }
                }
            }
            String detail = f.failureDetail(extra);
            UnderlyingQuoteEntity u = uRows.computeIfAbsent(f.symbol(), UnderlyingQuoteEntity::new);
            UnderlyingState after = QuoteMerge.underlying(u.toDomain(), f, detail, runAt);
            u.update(after);
            underlyings.save(u);
            if (close != null && f.priceOk()) {
                if (closeRun) {
                    close.close(after, runAt);
                } else {
                    close.fill(after, runAt);
                }
            }
            outcomes.add(new SymbolOutcome(f.symbol(), f.result(), f.optionSource(), f.yahooResult(), f.cboeResult(),
                    f.finnhubResult(), f.priceSource(), detail));
        }
        if (close != null) {
            HeldPositionsService.Held atClose = held.atEndOf(close.date());
            if (closeRun) {
                closeManual(close, atClose, runAt, uRows, oRows);
            } else {
                fillManual(close, atClose, runAt, uRows, oRows);
            }
        }
        MarketDataStatusEntity status = statusRow();
        status.recordRun(runAt, fetches.isEmpty() || anyChain);
        statuses.save(status);
        return outcomes;
    }

    /** How one held contract appears; {@code yahoo} = the Yahoo response of its expiration (Yahoo source only). */
    private record Match(ContractKey contract, ChainMatch match, YahooChain yahoo) {
    }

    private static List<Match> matches(SymbolFetch f, Set<ContractKey> contracts) {
        List<Match> out = new ArrayList<>();
        if (f.optionSource() != QuoteSource.YAHOO) {
            ChainMatcher.match(f.symbol(), f.chain(), contracts).forEach((k, m) -> out.add(new Match(k, m, null)));
            return out;
        }
        Map<LocalDate, List<ContractKey>> byDate = new TreeMap<>();
        contracts.forEach(k -> byDate.computeIfAbsent(k.expirationDate(), d -> new ArrayList<>()).add(k));
        for (Map.Entry<LocalDate, List<ContractKey>> e : byDate.entrySet()) {
            YahooChain chain = f.yahooChains().get(e.getKey());
            if (chain == null || !chain.listsExpiration(e.getKey())) {
                // Yahoo answered another expiration's chain: not in the source (rule 8)
                e.getValue().forEach(k -> out.add(new Match(k, new ChainMatch.Absent(), chain)));
            } else {
                ChainMatcher.matchYahoo(f.symbol(), chain, e.getValue())
                        .forEach((k, m) -> out.add(new Match(k, m, chain)));
            }
        }
        return out;
    }
}
