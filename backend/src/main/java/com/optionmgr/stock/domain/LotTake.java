package com.optionmgr.stock.domain;

/**
 * FEAT-054: shares an outflow takes from one lot (a stored or requested selection).
 *
 * @param lotId  the lot's source stock record id
 * @param shares shares taken, &gt; 0
 */
public record LotTake(long lotId, int shares) {
}
