package com.optionmgr.alert.domain;

/** FEAT-065: a tag shown on a row. */
public record AlertTag(Code code, String label) {

    /** The order is the response order. */
    public enum Code { EARLY_CLOSE, ADHOC_CLOSURE, NEAR_STRIKE, QUOTE_STALE, DELIVERABLE, DELIVERABLE_CASH_PENDING }
}
