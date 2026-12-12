package com.optionmgr.valuation.domain;

/** FEAT-062: what an OK option row's market value is based on. */
public enum ValuationSource {
    /** The automatic mark of the contract's quote. */
    QUOTE,
    /** The manual mark. */
    MANUAL_MARK,
    /** An adjusted contract valued from its deliverable (rule 7). */
    DELIVERABLE
}
