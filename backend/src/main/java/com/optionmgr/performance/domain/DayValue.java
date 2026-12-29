package com.optionmgr.performance.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

/**
 * FEAT-064: one trading day of the curve. For a GAP only cash and net invested have a value.
 *
 * @param stockMarketValue  null for a GAP
 * @param optionMarketValue null for a GAP; negative for net short options
 * @param parts             FEAT-066: the sources of the cumulative P&amp;L; null for a GAP
 */
public record DayValue(LocalDate date, Status status, BigDecimal cash, BigDecimal stockMarketValue,
                       BigDecimal optionMarketValue, BigDecimal netInvested, List<ValueReason> reasons,
                       PnlParts parts) {

    public enum Status {
        OK, ESTIMATED, GAP
    }

    public DayValue {
        reasons = List.copyOf(reasons);
        if (status == Status.GAP) {
            stockMarketValue = null;
            optionMarketValue = null;
            parts = null;
        }
    }

    public boolean valued() {
        return status != Status.GAP;
    }

    /** Cash + market values; null for a GAP. */
    public BigDecimal totalValue() {
        return valued() ? cash.add(stockMarketValue).add(optionMarketValue) : null;
    }

    /** Total value - net invested, since the account's first record; null for a GAP. */
    public BigDecimal cumulativePnl() {
        return valued() ? totalValue().subtract(netInvested) : null;
    }

    boolean noCloseRecord() {
        return reasons.stream().anyMatch(r -> r.code() == ValueReason.Code.NO_CLOSE_RECORD);
    }

    /**
     * Rule 10: the same day of several accounts (by account id ascending). Any gap makes the sum a gap, which then
     * only lists the reasons of the gaps.
     */
    static DayValue sum(LocalDate date, List<DayValue> accounts) {
        Status status = Status.OK;
        BigDecimal cash = Money.ZERO;
        BigDecimal net = Money.ZERO;
        BigDecimal stocks = Money.ZERO;
        BigDecimal options = Money.ZERO;
        PnlParts parts = PnlParts.ZERO;
        List<ValueReason> reasons = new ArrayList<>();
        for (DayValue d : accounts) {
            if (d.status().compareTo(status) > 0) {
                status = d.status();
            }
            cash = cash.add(d.cash());
            net = net.add(d.netInvested());
            if (d.valued()) {
                stocks = stocks.add(d.stockMarketValue());
                options = options.add(d.optionMarketValue());
                parts = parts.plus(d.parts());
            }
            reasons.addAll(d.reasons());
        }
        if (status == Status.GAP) {
            reasons.removeIf(r -> !r.code().gap());
        }
        return new DayValue(date, status, cash, stocks, options, net, reasons, parts);
    }
}
