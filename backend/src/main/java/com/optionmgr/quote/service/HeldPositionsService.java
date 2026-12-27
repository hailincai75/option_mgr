package com.optionmgr.quote.service;

import com.optionmgr.account.repository.AccountEntity;
import com.optionmgr.account.repository.AccountRepository;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.service.StockPositionService;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.service.OptionPositionService;
import java.time.Instant;
import java.time.LocalDate;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.service.AdjustedContractService;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** FEAT-016 rule 1: what is held now in any account (one quote set for all accounts). */
@Service
public class HeldPositionsService {

    /**
     * @param symbols      option underlyings (expired-unprocessed included) + stock symbols
     * @param contracts    option contracts with an open position (expired-unprocessed included)
     * @param stockSymbols symbols with shares &gt; 0
     */
    public record Held(Set<String> symbols, Set<ContractKey> contracts, Set<String> stockSymbols,
                       Map<ContractKey, String> adjustedDeliverables) {

        public Held(Set<String> symbols, Set<ContractKey> contracts, Set<String> stockSymbols) {
            this(symbols, contracts, stockSymbols, Map.of());
        }

        /**
         * Q150: what a run fetches - contracts not expired yet (expiration &gt;= today, New York) and the symbols with
         * such a contract or with shares, index symbols excluded.
         */
        public Tracked tracked(LocalDate today, Predicate<String> isIndex) {
            Set<ContractKey> notExpired = contracts.stream().filter(c -> !c.expirationDate().isBefore(today))
                    .collect(Collectors.toSet());
            // FEAT-062: an adjusted contract is never fetched; its deliverable symbol is tracked instead
            Set<ContractKey> live = notExpired.stream().filter(c -> !adjustedDeliverables.containsKey(c))
                    .filter(c -> !isIndex.test(c.symbol())).collect(Collectors.toSet());
            Set<String> syms = new TreeSet<>();
            live.forEach(c -> syms.add(c.symbol()));
            notExpired.stream().filter(adjustedDeliverables::containsKey).map(adjustedDeliverables::get)
                    .filter(sym -> !isIndex.test(sym)).forEach(syms::add);
            stockSymbols.stream().filter(s -> !isIndex.test(s)).forEach(syms::add);
            return new Tracked(Set.copyOf(syms), Set.copyOf(live));
        }
    }

    /** Q150 / Q149: tracked symbols and contracts of a run. */
    public record Tracked(Set<String> symbols, Set<ContractKey> contracts) {

        public Set<ContractKey> contractsOf(String symbol) {
            return contracts.stream().filter(c -> c.symbol().equals(symbol)).collect(Collectors.toSet());
        }
    }

    private final AccountRepository accounts;
    private final OptionPositionService options;
    private final StockPositionService stocks;
    private final AdjustedContractService adjusted;

    public HeldPositionsService(AccountRepository accounts, OptionPositionService options, StockPositionService stocks,
                                AdjustedContractService adjusted) {
        this.adjusted = adjusted;
        this.accounts = accounts;
        this.options = options;
        this.stocks = stocks;
    }

    @Transactional(readOnly = true)
    public Held current() {
        return held(null);
    }

    /** FEAT-064: what was held in any account at the end of the New York day (replay of the records up to it). */
    @Transactional(readOnly = true)
    public Held atEndOf(LocalDate day) {
        return held(MarketTime.toInstant(day.plusDays(1).atStartOfDay()));
    }

    /** @param before only records before this instant; null = all */
    private Held held(Instant before) {
        Set<String> symbols = new HashSet<>();
        Set<ContractKey> contracts = new HashSet<>();
        Set<String> stockSymbols = new HashSet<>();
        Map<ContractKey, String> deliverables = new HashMap<>();
        for (AccountEntity a : accounts.findAllByOrderByIdAsc()) {
            Set<ContractKey> open = options.openContracts(a.getId(), before);
            Map<ContractKey, AdjustedContract> adjustedHere = adjusted.byAccount(a.getId());
            contracts.addAll(open);
            for (ContractKey c : open) {
                AdjustedContract adj = adjustedHere.get(c);
                if (adj == null) {
                    symbols.add(c.symbol());
                } else {
                    // FEAT-062: the deliverable symbol counts as held; the new symbol is not a quoted symbol
                    symbols.add(adj.deliverableSymbol());
                    deliverables.put(c, adj.deliverableSymbol());
                }
            }
            for (StockPosition p : stocks.positionsBefore(a.getId(), before)) {
                symbols.add(p.symbol());
                stockSymbols.add(p.symbol());
            }
        }
        return new Held(Set.copyOf(symbols), Set.copyOf(contracts), Set.copyOf(stockSymbols), Map.copyOf(deliverables));
    }
}
