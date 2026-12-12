package com.optionmgr.stock.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

/**
 * FEAT-028 rules 3-4: what a split did at its point of the replay.
 *
 * @param splitId       the SPLIT record id ({@link StockRecord#NOT_YET_ENTERED} for a preview)
 * @param sharesBefore  H, shares held right before
 * @param sharesAfter   N = floor(H x new / old)
 * @param costBefore    remaining cost of the lots right before, scale 2
 * @param costAfter     costBefore - the fractional share's cost, scale 2
 * @param fraction      the fractional share (f &gt; 0)
 * @param lots          every lot open right before, FIFO order, with its shares / cost after
 */
public record SplitOutcome(long splitId, StockSplitRatio ratio, Instant effectiveAt, long sharesBefore,
                           long sharesAfter, BigDecimal costBefore, BigDecimal costAfter, Optional<Fraction> fraction,
                           List<LotChange> lots) {

    public SplitOutcome {
        lots = List.copyOf(lots);
    }

    /**
     * The pending fractional share (rule 5).
     *
     * @param cost      its cost, taken out of the source lot, scale 2
     * @param sourceLot the earliest lot as it was right before the split
     */
    public record Fraction(FractionalShares shares, BigDecimal cost, StockLot sourceLot) {
    }

    /** One lot: as it was right before, and its shares / cost after (0 / 0.00 when used up). */
    public record LotChange(StockLot before, int sharesAfter, BigDecimal costAfter, boolean fractionSource) {
    }
}
