package com.optionmgr.stock.service;

import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** FEAT-011 current stock positions of an account: a FIFO replay per symbol, nothing stored. */
@Service
public class StockPositionService {

    private final StockTradeRepository trades;
    private final StockSellLotStore sellLots;

    public StockPositionService(StockTradeRepository trades, StockSellLotStore sellLots) {
        this.sellLots = sellLots;
        this.trades = trades;
    }

    /** Symbols with shares &gt; 0, by symbol. */
    @Transactional(readOnly = true)
    public List<StockPosition> currentPositions(long accountId) {
        Map<String, List<com.optionmgr.stock.domain.StockRecord>> bySymbol = new LinkedHashMap<>();
        List<StockTradeEntity> all = trades.findByAccountIdOrderByTradedAtAscIdAsc(accountId);
        Map<Long, String> symbols = new java.util.HashMap<>();
        all.forEach(t -> symbols.put(t.getId(), t.getSymbol()));
        for (com.optionmgr.stock.domain.StockRecord r : sellLots.records(all)) { // FEAT-054: stored lots
            bySymbol.computeIfAbsent(symbols.get(r.id()), s -> new ArrayList<>()).add(r);
        }
        List<StockPosition> positions = new ArrayList<>();
        bySymbol.forEach((symbol, records) -> {
            StockReplay.History history = StockReplay.replay(records);
            if (!history.openLots().isEmpty()) {
                positions.add(new StockPosition(symbol, history.openLots()));
            }
        });
        positions.sort(StockPosition.DISPLAY_ORDER);
        return positions;
    }
}
