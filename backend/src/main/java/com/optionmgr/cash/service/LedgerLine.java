package com.optionmgr.cash.service;

import com.optionmgr.cash.domain.CashSourceType;
import java.math.BigDecimal;
import java.time.Instant;

/**
 * One ledger entry with the total cash right after it (recomputed by replay on every read). {@code hasAuditLog}:
 * for a cash transfer of any type its stored flag (set when it is edited); false for every other source type.
 * {@code symbol} (FEAT-068): of a dividend, null when not entered and for every other source type.
 */
public record LedgerLine(long id, Instant occurredAt, CashSourceType sourceType, long sourceId,
                         String symbol, BigDecimal amount, BigDecimal balanceAfter, BigDecimal frozenChange, String description,
                         String remark, boolean hasAuditLog) {
}
