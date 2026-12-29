package com.optionmgr.cash.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Stream;

/**
 * FEAT-067 / FEAT-068: the fees, dividends and interest of one or several accounts and their totals by type: dividends
 * and interest positive, fees negative, {@code null} when there is no such item. Pure Java.
 */
public record NonTradeItems(List<NonTradeItem> items) {

    public NonTradeItems {
        items = List.copyOf(items);
    }

    /** One total per type; each null without such an item. */
    public record Totals(BigDecimal dividends, BigDecimal interest, BigDecimal accountFees) {

        public static final Totals NONE = new Totals(null, null, null);

        /** dividends + interest (null = 0); 0.00 without both. */
        public BigDecimal income() {
            return sum(dividends, interest);
        }

        /** dividends + interest + the (negative) fees (null = 0). */
        public BigDecimal all() {
            return sum(dividends, interest, accountFees);
        }

        private static BigDecimal sum(BigDecimal... amounts) {
            return Stream.of(amounts).filter(Objects::nonNull).reduce(Money.ZERO, BigDecimal::add);
        }
    }

    /** The items whose New York date is within [startDate, endDate]; either bound may be null. */
    public Totals totals(LocalDate startDate, LocalDate endDate) {
        return new Totals(total(TransferType.DIVIDEND, startDate, endDate),
                total(TransferType.INTEREST, startDate, endDate), total(TransferType.FEE, startDate, endDate));
    }

    /**
     * FEAT-070: the dividends of {@link #totals} by symbol, so the values add up to its {@code dividends}. The
     * {@code null} key holds those without a symbol; empty without dividends.
     */
    public Map<String, BigDecimal> dividendsBySymbol(LocalDate startDate, LocalDate endDate) {
        Map<String, BigDecimal> bySymbol = new HashMap<>();
        within(TransferType.DIVIDEND, startDate, endDate)
                .forEach(i -> bySymbol.merge(i.symbol(), Money.of(i.pnl()), BigDecimal::add));
        return bySymbol;
    }

    private Stream<NonTradeItem> within(TransferType type, LocalDate startDate, LocalDate endDate) {
        return items.stream().filter(i -> i.type() == type)
                .filter(i -> startDate == null || !i.date().isBefore(startDate))
                .filter(i -> endDate == null || !i.date().isAfter(endDate));
    }

    private BigDecimal total(TransferType type, LocalDate startDate, LocalDate endDate) {
        return within(type, startDate, endDate)
                .map(NonTradeItem::pnl).reduce(BigDecimal::add).map(Money::of).orElse(null);
    }

    /** All time and one month of one type; {@code currentMonth} is 0.00 when only other months have such items. */
    public record Overview(BigDecimal total, BigDecimal currentMonth) {
    }

    /** @return null when there never was such an item */
    public Overview overview(TransferType type, YearMonth month) {
        BigDecimal total = total(type, null, null);
        if (total == null) {
            return null;
        }
        BigDecimal ofMonth = total(type, month.atDay(1), month.atEndOfMonth());
        return new Overview(total, ofMonth == null ? Money.ZERO : ofMonth);
    }
}
