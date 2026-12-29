package com.optionmgr.cash.domain;

import java.math.BigDecimal;

/**
 * Deposit (cash in), withdrawal (cash out) or, FEAT-067, a fee the broker charged outside any trade (cash out, a
 * loss: not part of the net invested amount). The user always enters a positive amount.
 */
public enum TransferType {
    DEPOSIT(CashSourceType.DEPOSIT),
    WITHDRAWAL(CashSourceType.WITHDRAWAL),
    FEE(CashSourceType.FEE);

    private final CashSourceType sourceType;

    TransferType(CashSourceType sourceType) {
        this.sourceType = sourceType;
    }

    public CashSourceType sourceType() {
        return sourceType;
    }

    /** Signed ledger amount for a positive transfer amount: deposits positive, withdrawals and fees negative. */
    public BigDecimal signedAmount(BigDecimal positiveAmount) {
        if (positiveAmount.signum() <= 0) {
            throw new IllegalArgumentException("transfer amount must be positive");
        }
        return this == DEPOSIT ? positiveAmount : positiveAmount.negate();
    }
}
