package com.optionmgr.period.service;

import com.optionmgr.cash.repository.CashLedgerEntryRepository;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.trade.repository.OptionTradeRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Stream;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** FEAT-069: when the records of one or several accounts begin, without replaying them. */
@Service
public class FirstRecordService {

    /** Q280: the trades carrying premium. */
    public static final Set<TradeAction> PREMIUM_ACTIONS =
            Set.copyOf(EnumSet.of(TradeAction.BTO, TradeAction.STO, TradeAction.BTC, TradeAction.STC));

    private final CashLedgerEntryRepository ledger;
    private final StockTradeRepository stockTrades;
    private final OptionTradeRepository optionTrades;

    public FirstRecordService(CashLedgerEntryRepository ledger, StockTradeRepository stockTrades,
                              OptionTradeRepository optionTrades) {
        this.ledger = ledger;
        this.stockTrades = stockTrades;
        this.optionTrades = optionTrades;
    }

    /**
     * New York date of the first cash, stock or option record; null = none. Equals the FEAT-064
     * {@code AccountHistory.firstRecordDate} (of the earliest account).
     */
    @Transactional(readOnly = true)
    public LocalDate firstRecordDate(Collection<Long> accountIds) {
        return Stream.of(ledger.earliestOccurredAt(accountIds), stockTrades.earliestTradedAt(accountIds),
                        optionTrades.earliestTradedAt(accountIds, EnumSet.allOf(TradeAction.class)))
                .filter(Objects::nonNull).min(Instant::compareTo).map(FirstRecordService::nyDate).orElse(null);
    }

    /** New York date of the first BTO / STO / BTC / STC trade; null = none. */
    @Transactional(readOnly = true)
    public LocalDate firstPremiumTradeDate(Collection<Long> accountIds) {
        Instant first = optionTrades.earliestTradedAt(accountIds, PREMIUM_ACTIONS);
        return first == null ? null : nyDate(first);
    }

    private static LocalDate nyDate(Instant instant) {
        return MarketTime.toLocal(instant).toLocalDate();
    }
}
