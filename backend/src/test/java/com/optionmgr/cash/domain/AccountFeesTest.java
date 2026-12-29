package com.optionmgr.cash.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import org.junit.jupiter.api.Test;

/** FEAT-067: fee totals by New York date, and the sign of a fee in the ledger. */
class AccountFeesTest {

    // 2026-11-30 23:30, 2026-12-01 00:00 and 2026-12-15 11:00 New York
    final AccountFees fees = new AccountFees(List.of(fee("2026-12-01T04:30:00Z", "1.10"),
            fee("2026-12-01T05:00:00Z", "2.20"), fee("2026-12-15T16:00:00Z", "25.00")));

    static AccountFee fee(String at, String amount) {
        return new AccountFee(Instant.parse(at), new BigDecimal(amount));
    }

    static LocalDate d(String s) {
        return LocalDate.parse(s);
    }

    @Test
    void total_bothBoundsIncluded_eitherMayBeMissing() {
        assertThat(fees.total(null, null)).hasToString("-28.30");
        assertThat(fees.total(d("2026-12-01"), null)).hasToString("-27.20");
        assertThat(fees.total(null, d("2026-11-30"))).hasToString("-1.10");
        assertThat(fees.total(d("2026-12-01"), d("2026-12-15"))).hasToString("-27.20");
        assertThat(fees.total(d("2026-12-02"), d("2026-12-14"))).isNull();
        assertThat(new AccountFees(List.of()).total(null, null)).isNull();
    }

    @Test
    void overview_nullWithoutAnyFee_zeroWhenOnlyOtherMonths() {
        assertThat(fees.overview(YearMonth.parse("2026-12")).total()).hasToString("-28.30");
        assertThat(fees.overview(YearMonth.parse("2026-12")).currentMonth()).hasToString("-27.20");
        assertThat(fees.overview(YearMonth.parse("2027-01")).total()).hasToString("-28.30");
        assertThat(fees.overview(YearMonth.parse("2027-01")).currentMonth()).hasToString("0.00");
        assertThat(new AccountFees(List.of()).overview(YearMonth.parse("2026-12"))).isNull();
    }

    @Test
    void feeIsNegativeInTheLedger() {
        assertThat(TransferType.FEE.signedAmount(new BigDecimal("25.00"))).hasToString("-25.00");
        assertThat(TransferType.FEE.sourceType()).isEqualTo(CashSourceType.FEE);
        assertThatThrownBy(() -> TransferType.FEE.signedAmount(new BigDecimal("-25.00")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
