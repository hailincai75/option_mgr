package com.optionmgr.cash.domain;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** FEAT-067 / FEAT-068: totals by type and New York date, and the sign of every type in the ledger. */
class NonTradeItemsTest {

    static final NonTradeItems NONE = new NonTradeItems(List.of());

    // fees: 2026-11-30 23:30, 2026-12-01 00:00 and 2026-12-15 11:00 New York
    final NonTradeItems items = new NonTradeItems(List.of(item(TransferType.FEE, "2026-12-01T04:30:00Z", "1.10"),
            item(TransferType.FEE, "2026-12-01T05:00:00Z", "2.20"),
            item(TransferType.FEE, "2026-12-15T16:00:00Z", "25.00"),
            item(TransferType.DIVIDEND, "2026-12-21T16:00:00Z", "45.00"),
            item(TransferType.DIVIDEND, "2026-12-24T16:00:00Z", "6.00"),
            item(TransferType.INTEREST, "2026-12-01T04:59:59Z", "3.20")));

    static NonTradeItem item(TransferType type, String at, String amount) {
        return new NonTradeItem(type, Instant.parse(at), new BigDecimal(amount), null);
    }

    static NonTradeItem dividend(String symbol, String at, String amount) {
        return new NonTradeItem(TransferType.DIVIDEND, Instant.parse(at), new BigDecimal(amount), symbol);
    }

    /** "dividends interest fees". */
    String totals(String from, String to) {
        NonTradeItems.Totals t = items.totals(from == null ? null : LocalDate.parse(from),
                to == null ? null : LocalDate.parse(to));
        return t.dividends() + " " + t.interest() + " " + t.accountFees();
    }

    @Test
    void totals_bothBoundsIncluded_eitherMayBeMissing() {
        assertThat(totals(null, null)).isEqualTo("51.00 3.20 -28.30");
        assertThat(totals("2026-12-01", null)).isEqualTo("51.00 null -27.20");
        assertThat(totals(null, "2026-11-30")).isEqualTo("null 3.20 -1.10");
        assertThat(totals("2026-12-15", "2026-12-21")).isEqualTo("45.00 null -25.00");
        assertThat(totals("2026-12-02", "2026-12-14")).isEqualTo("null null null");
        assertThat(NONE.totals(null, null)).isEqualTo(NonTradeItems.Totals.NONE);
    }

    /** FEAT-070. */
    @Test
    void dividendsBySymbol_ofTheRange_nullKeyWithoutSymbol() {
        NonTradeItems d = new NonTradeItems(List.of(dividend("ZEXA", "2026-12-21T16:00:00Z", "45.00"),
                // 23:30 New York on 12-23
                dividend("ZEXA", "2026-12-24T04:30:00Z", "2.0"), dividend("QRTV", "2026-12-24T16:00:00Z", "12.00"),
                dividend(null, "2026-12-24T16:00:00Z", "5.00"), dividend(null, "2026-12-25T16:00:00Z", "1.00"),
                item(TransferType.INTEREST, "2026-12-24T16:00:00Z", "3.20"),
                item(TransferType.FEE, "2026-12-24T16:00:00Z", "25.00")));
        Map<String, BigDecimal> all = d.dividendsBySymbol(null, null);
        assertThat(all).containsOnlyKeys("ZEXA", "QRTV", null).containsEntry("ZEXA", new BigDecimal("47.00"))
                .containsEntry(null, new BigDecimal("6.00"));
        assertThat(all.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add))
                .isEqualTo(d.totals(null, null).dividends());
        assertThat(d.dividendsBySymbol(LocalDate.parse("2026-12-22"), LocalDate.parse("2026-12-23")))
                .isEqualTo(Map.of("ZEXA", new BigDecimal("2.00")));
        assertThat(d.dividendsBySymbol(null, LocalDate.parse("2026-12-20"))).isEmpty();
        assertThat(NONE.dividendsBySymbol(null, null)).isEmpty();
    }

    @Test
    void sums_treatNullAsZero() {
        assertThat(items.totals(null, null).income()).hasToString("54.20");
        assertThat(items.totals(null, null).all()).hasToString("25.90");
        assertThat(NonTradeItems.Totals.NONE.income()).hasToString("0.00");
        assertThat(NonTradeItems.Totals.NONE.all()).hasToString("0.00");
    }

    @Test
    void overview_nullWithoutAny_zeroWhenOnlyOtherMonths() {
        YearMonth december = YearMonth.parse("2026-12");
        assertThat(items.overview(TransferType.FEE, december))
                .isEqualTo(new NonTradeItems.Overview(new BigDecimal("-28.30"), new BigDecimal("-27.20")));
        assertThat(items.overview(TransferType.DIVIDEND, december))
                .isEqualTo(new NonTradeItems.Overview(new BigDecimal("51.00"), new BigDecimal("51.00")));
        assertThat(items.overview(TransferType.INTEREST, december))
                .isEqualTo(new NonTradeItems.Overview(new BigDecimal("3.20"), new BigDecimal("0.00")));
        assertThat(NONE.overview(TransferType.DIVIDEND, december)).isNull();
    }

    @ParameterizedTest
    @CsvSource({"DEPOSIT,25.00", "WITHDRAWAL,-25.00", "FEE,-25.00", "DIVIDEND,25.00", "INTEREST,25.00"})
    void signInTheLedger(TransferType type, String signed) {
        assertThat(type.signedAmount(new BigDecimal("25.00"))).hasToString(signed);
        assertThat(type.sourceType().name()).isEqualTo(type.name());
        assertThat(TransferType.sourceTypes()).hasSize(5).contains(type.sourceType());
        assertThatThrownBy(() -> type.signedAmount(new BigDecimal("-25.00")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
