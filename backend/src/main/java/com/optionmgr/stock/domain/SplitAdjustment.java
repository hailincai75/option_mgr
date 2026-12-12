package com.optionmgr.stock.domain;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * FEAT-028 rule 8: what one split did to one lot (shown on the lot: "2026-12-07：90 股 → 11 股").
 *
 * @param splitId      the SPLIT record id
 * @param effectiveAt  the split point (effective date 09:30 New York)
 * @param costBefore   the lot's remaining cost right before the split, scale 2
 * @param costAfter    after it (the fraction source lot: without the fractional share's cost), scale 2
 */
public record SplitAdjustment(long splitId, StockSplitRatio ratio, Instant effectiveAt, int sharesBefore,
                              int sharesAfter, BigDecimal costBefore, BigDecimal costAfter) {
}
