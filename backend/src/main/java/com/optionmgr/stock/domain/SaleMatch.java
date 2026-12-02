package com.optionmgr.stock.domain;

import java.math.BigDecimal;
import java.util.List;
import java.util.Objects;

/**
 * Lots taken by one outflow (FEAT-011 FIFO; FEAT-054 stored / specified).
 *
 * @param lots        lots sold from, lot order (tradedAt, id)
 * @param soldCost    sum of the parts' cost, scale 2
 * @param realizedPnl sale amount - soldCost, scale 2
 * @param mode        FEAT-054: FIFO or SPECIFIED
 */
public record SaleMatch(List<LotSale> lots, BigDecimal soldCost, BigDecimal realizedPnl, LotMode mode) {

    public SaleMatch {
        lots = List.copyOf(lots);
        Objects.requireNonNull(mode, "mode");
    }

    public SaleMatch(List<LotSale> lots, BigDecimal soldCost, BigDecimal realizedPnl) {
        this(lots, soldCost, realizedPnl, LotMode.FIFO);
    }

    /** The lots and shares taken, as a stored selection. */
    public List<LotTake> takes() {
        return lots.stream().map(l -> new LotTake(l.sourceId(), l.shares())).toList();
    }
}
