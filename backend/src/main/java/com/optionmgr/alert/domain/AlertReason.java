package com.optionmgr.alert.domain;

/** FEAT-065 rule 6: why a row needs attention; the order is the response order. */
public enum AlertReason {
    EXPIRED("已过期未处理"),
    EXPIRES_TODAY("今天到期"),
    IN_THE_MONEY("价内"),
    NEAR_STRIKE("接近行权价"),
    NO_QUOTE("没有标的报价"),
    QUOTE_STALE("报价已过期"),
    DELIVERABLE_CASH_PENDING("交割现金未定");

    private final String label;

    AlertReason(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
