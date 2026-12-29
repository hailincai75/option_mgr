package com.optionmgr.audit.domain;

/** Kind of audited record. Persisted by name. */
public enum AuditObjectType {
    /** option_trade (FEAT-001 / FEAT-004). */
    OPTION_TRADE,
    /** cash_transfer of any type: deposit, withdrawal, fee, dividend, interest. */
    CASH_TRANSFER,
    /** FEAT-033 account (create / rename, Q59). */
    ACCOUNT,
    /** FEAT-011 stock_trade (buy / sell / transfer-in). */
    STOCK_TRADE,
    /** FEAT-062 adjusted contract (deliverable cash edits). */
    ADJUSTED_CONTRACT
}
