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

    /**
     * FEAT-028: a row of the stock positions page - a symbol with shares &gt; 0 ({@code position}) and / or pending
     * fractional shares (splits whose fractional share's cash is not entered yet, effective date order).
     */
    public record PositionRow(String symbol, StockPosition position,
                              List<com.optionmgr.stock.domain.SplitOutcome> pendingFractions) {
        public PositionRow {
            pendingFractions = List.copyOf(pendingFractions);
        }
    }

    /** FEAT-028: positions with shares &gt; 0 plus symbols with only pending fractional shares, by symbol. */
    @Transactional(readOnly = true)
    public List<PositionRow> currentRows(long accountId) {
        Map<String, List<com.optionmgr.stock.domain.StockRecord>> bySymbol = bySymbol(accountId);
        java.util.Set<Long> settled = new java.util.HashSet<>();
        trades.findByAccountIdOrderByTradedAtAscIdAsc(accountId).stream()
                .filter(t -> t.getSplitTradeId() != null).forEach(t -> settled.add(t.getSplitTradeId()));
        List<PositionRow> rows = new ArrayList<>();
        bySymbol.forEach((symbol, records) -> {
            StockReplay.History history = StockReplay.replay(records);
            List<com.optionmgr.stock.domain.SplitOutcome> pending = history.splits().stream()
                    .filter(o -> o.fraction().isPresent() && !settled.contains(o.splitId())).toList();
            StockPosition position = history.openLots().isEmpty() ? null
                    : new StockPosition(symbol, history.openLots());
            if (position != null || !pending.isEmpty()) {
                rows.add(new PositionRow(symbol, position, pending));
            }
        });
        rows.sort(java.util.Comparator.comparing(PositionRow::symbol));
        return rows;
    }

    /** Every replayed record of the account (stored lot selections; no FRACTION_CASH), by symbol. */
    @Transactional(readOnly = true)
    public Map<String, List<com.optionmgr.stock.domain.StockRecord>> bySymbol(long accountId) {
        Map<String, List<com.optionmgr.stock.domain.StockRecord>> bySymbol = new LinkedHashMap<>();
        List<StockTradeEntity> all = trades.findByAccountIdOrderByTradedAtAscIdAsc(accountId);
        Map<Long, String> symbols = new java.util.HashMap<>();
        all.forEach(t -> symbols.put(t.getId(), t.getSymbol()));
        for (com.optionmgr.stock.domain.StockRecord r : sellLots.records(all)) { // FEAT-054: stored lots
            bySymbol.computeIfAbsent(symbols.get(r.id()), s -> new ArrayList<>()).add(r);
        }
        return bySymbol;
    }

    /** Symbols with shares &gt; 0, by symbol. */
    @Transactional(readOnly = true)
    public List<StockPosition> currentPositions(long accountId) {
        return positionsBefore(accountId, null);
    }

    /** FEAT-064: the positions after the records before {@code before} only; null = all records. */
    @Transactional(readOnly = true)
    public List<StockPosition> positionsBefore(long accountId, java.time.Instant before) {
        List<StockPosition> positions = new ArrayList<>();
        bySymbol(accountId).forEach((symbol, records) -> {
            StockReplay.History history = StockReplay.replay(before == null ? records
                    : records.stream().filter(r -> r.tradedAt().isBefore(before)).toList());
            if (!history.openLots().isEmpty()) {
                positions.add(new StockPosition(symbol, history.openLots()));
            }
        });
        positions.sort(StockPosition.DISPLAY_ORDER);
        return positions;
    }
}
