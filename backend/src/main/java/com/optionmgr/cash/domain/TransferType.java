package com.optionmgr.cash.domain;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Deposit (cash in), withdrawal (cash out), a fee the broker charged outside any trade (FEAT-067: cash out, a loss), or a
 * dividend / interest (FEAT-068: cash in, a gain). Only deposits and withdrawals are part of the net invested amount. The
 * user always enters a positive amount.
 */
public enum TransferType {
    DEPOSIT(CashSourceType.DEPOSIT),
    WITHDRAWAL(CashSourceType.WITHDRAWAL),
    FEE(CashSourceType.FEE),
    DIVIDEND(CashSourceType.DIVIDEND),
    INTEREST(CashSourceType.INTEREST);

    private static final Set<CashSourceType> SOURCE_TYPES =
            Arrays.stream(values()).map(TransferType::sourceType).collect(Collectors.toUnmodifiableSet());

    private final CashSourceType sourceType;

    TransferType(CashSourceType sourceType) {
        this.sourceType = sourceType;
    }

    public CashSourceType sourceType() {
        return sourceType;
    }

    /** The ledger source types whose source id is a cash_transfer.id. */
    public static Set<CashSourceType> sourceTypes() {
        return SOURCE_TYPES;
    }

    /** Signed ledger amount for a positive transfer amount: negative for withdrawals and fees. */
    public BigDecimal signedAmount(BigDecimal positiveAmount) {
        if (positiveAmount.signum() <= 0) {
            throw new IllegalArgumentException("transfer amount must be positive");
        }
        return switch (this) {
            case DEPOSIT, DIVIDEND, INTEREST -> positiveAmount;
            case WITHDRAWAL, FEE -> positiveAmount.negate();
        };
    }
}
