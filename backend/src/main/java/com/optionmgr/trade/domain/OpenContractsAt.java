package com.optionmgr.trade.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * FEAT-028 rule 9 (Q320): the option positions of a symbol still open at an instant - every record at or before it
 * counts (an open of 09:30 and a close of 09:30 are both before a split at 09:30). Closes take whole lots, so per
 * contract open = opened - closed; a position past its expiration without an expiry record is still open. Pure Java.
 */
public final class OpenContractsAt {

    private OpenContractsAt() {
    }

    /** One stored option record. */
    public record Leg(ContractKey contract, TradeAction action, int contracts, Instant tradedAt) {
    }

    /** One open position at the instant. */
    public record Open(ContractKey contract, PositionDirection direction, long contracts) {

        /** "2026-12-18 10C 空头 1 张". */
        public String label() {
            return contract.expirationDate() + " " + ContractKey.strikeText(contract.strike())
                    + contract.optionType().code() + " " + (direction == PositionDirection.SHORT ? "空头" : "多头")
                    + " " + contracts + " 张";
        }
    }

    /** Open positions at {@code at}, by expiration date, strike, call before put. */
    public static List<Open> at(Collection<Leg> legs, Instant at) {
        Map<ContractKey, long[]> net = new LinkedHashMap<>();
        Map<ContractKey, PositionDirection> direction = new LinkedHashMap<>();
        for (Leg l : legs) {
            if (l.tradedAt().isAfter(at)) {
                continue;
            }
            long[] n = net.computeIfAbsent(l.contract(), k -> new long[1]);
            if (l.action().isOpening()) {
                n[0] += l.contracts();
                direction.put(l.contract(), l.action() == TradeAction.STO ? PositionDirection.SHORT
                        : PositionDirection.LONG);
            } else {
                n[0] -= l.contracts();
            }
        }
        List<Open> open = new ArrayList<>();
        net.forEach((k, n) -> {
            if (n[0] > 0) {
                open.add(new Open(k, direction.get(k), n[0]));
            }
        });
        open.sort(Comparator.comparing((Open o) -> o.contract().expirationDate())
                .thenComparing(o -> o.contract().strike(), BigDecimal::compareTo)
                .thenComparing(o -> o.contract().optionType()));
        return open;
    }
}
