package com.optionmgr.stock.service;

import com.optionmgr.stock.domain.LotMode;
import com.optionmgr.stock.domain.LotTake;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.repository.StockSellLotEntity;
import com.optionmgr.stock.repository.StockSellLotRepository;
import com.optionmgr.stock.repository.StockTradeEntity;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * FEAT-054 (Q296 A): the stored lot selection of every stock outflow. Replay input is built here so every replay uses
 * the stored selections (an outflow without rows - not expected after V21 - is matched FIFO).
 */
@Component
public class StockSellLotStore {

    /** A stored selection: lots and shares, and its mode. */
    public record Selection(List<LotTake> takes, LotMode mode) {
    }

    private final StockSellLotRepository rows;

    public StockSellLotStore(StockSellLotRepository rows) {
        this.rows = rows;
    }

    /**
     * Replay input of some records (of one or several symbols): outflows carry their stored selection. FEAT-028:
     * FRACTION_CASH records are not replayed (they change no shares or lots) and are left out.
     */
    public List<StockRecord> records(Collection<StockTradeEntity> all) {
        List<StockTradeEntity> trades = all.stream()
                .filter(t -> t.getType() != com.optionmgr.stock.domain.StockTradeType.FRACTION_CASH).toList();
        List<Long> sales = trades.stream().filter(t -> t.getType().isSale()).map(StockTradeEntity::getId).toList();
        Map<Long, Selection> selections = forSales(sales);
        return trades.stream().map(t -> {
            StockRecord r = t.toRecord();
            Selection s = selections.get(t.getId());
            return s == null ? r : r.withSelection(s.takes(), s.mode());
        }).toList();
    }

    /** Stored selections of the given outflows (outflows without rows are absent). */
    public Map<Long, Selection> forSales(Collection<Long> sellTradeIds) {
        if (sellTradeIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, List<StockSellLotEntity>> grouped = new HashMap<>();
        for (StockSellLotEntity e : rows.findBySellTradeIdIn(sellTradeIds)) {
            grouped.computeIfAbsent(e.getSellTradeId(), k -> new ArrayList<>()).add(e);
        }
        Map<Long, Selection> out = new HashMap<>();
        grouped.forEach((id, list) -> out.put(id, new Selection(
                list.stream().map(e -> new LotTake(e.getLotTradeId(), e.getShares())).toList(),
                list.get(0).getLotMode())));
        return out;
    }

    /** Stores (or replaces) the selection of an outflow. */
    public void replace(long accountId, long sellTradeId, LotMode mode, Collection<LotTake> takes) {
        delete(sellTradeId);
        for (LotTake t : takes) {
            rows.save(new StockSellLotEntity(sellTradeId, t.lotId(), accountId, t.shares(), mode));
        }
        rows.flush();
    }

    /** Removes the selection of an outflow (before the outflow itself is deleted). */
    public void delete(long sellTradeId) {
        rows.deleteAll(rows.findBySellTradeIdIn(List.of(sellTradeId)));
        rows.flush();
    }
}
