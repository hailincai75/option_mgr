package com.optionmgr.cash.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;

/** FEAT-067: the fees of one or several accounts and their totals. Totals are negative (a loss). Pure Java. */
public record AccountFees(List<AccountFee> fees) {

    public AccountFees {
        fees = List.copyOf(fees);
    }

    /**
     * -(sum of the fees whose New York date is within [startDate, endDate]); either bound may be null.
     *
     * @return null when there is no such fee
     */
    public BigDecimal total(LocalDate startDate, LocalDate endDate) {
        List<BigDecimal> amounts = fees.stream()
                .filter(f -> startDate == null || !f.date().isBefore(startDate))
                .filter(f -> endDate == null || !f.date().isAfter(endDate))
                .map(AccountFee::amount).toList();
        return amounts.isEmpty() ? null : Money.of(amounts.stream().reduce(Money.ZERO, BigDecimal::add).negate());
    }

    /** All time and one month, both negative; {@code currentMonth} is 0.00 when only other months have fees. */
    public record Overview(BigDecimal total, BigDecimal currentMonth) {
    }

    /** @return null when there never was a fee */
    public Overview overview(YearMonth month) {
        BigDecimal total = total(null, null);
        if (total == null) {
            return null;
        }
        BigDecimal ofMonth = total(month.atDay(1), month.atEndOfMonth());
        return new Overview(total, ofMonth == null ? Money.ZERO : ofMonth);
    }
}
