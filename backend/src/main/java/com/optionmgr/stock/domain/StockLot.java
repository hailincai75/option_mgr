package com.optionmgr.stock.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * A FIFO lot (one BUY or TRANSFER_IN) with its original and remaining shares / cost (scale 2).
 *
 * @param sourceId    the buy / transfer-in record id
 * @param adjustments FEAT-028: the splits it went through, oldest first
 */
public record StockLot(long sourceId, StockTradeType type, Instant tradedAt, int originalShares,
                       BigDecimal originalCost, int remainingShares, BigDecimal remainingCost, String note,
                       List<SplitAdjustment> adjustments) {

    public StockLot {
        adjustments = adjustments == null ? List.of() : List.copyOf(adjustments);
    }

    public StockLot(long sourceId, StockTradeType type, Instant tradedAt, int originalShares,
                    BigDecimal originalCost, int remainingShares, BigDecimal remainingCost, String note) {
        this(sourceId, type, tradedAt, originalShares, originalCost, remainingShares, remainingCost, note, List.of());
    }

    /** The same lot with other remaining shares / cost (adjustments kept). */
    public StockLot withRemaining(int shares, BigDecimal cost) {
        return new StockLot(sourceId, type, tradedAt, originalShares, originalCost, shares, cost, note, adjustments);
    }

    /** FEAT-028: after a split. */
    public StockLot adjusted(SplitAdjustment adjustment) {
        List<SplitAdjustment> all = new ArrayList<>(adjustments);
        all.add(adjustment);
        return new StockLot(sourceId, type, tradedAt, originalShares, originalCost, adjustment.sharesAfter(),
                adjustment.costAfter(), note, all);
    }

    /** Remaining cost / remaining shares, 4 decimals HALF_UP (Q88), display only. The lot must have shares left. */
    public BigDecimal costPerShare() {
        return StockPosition.perShare(remainingCost, remainingShares);
    }
}
