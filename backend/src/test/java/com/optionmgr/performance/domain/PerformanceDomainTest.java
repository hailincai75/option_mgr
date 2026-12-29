package com.optionmgr.performance.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.ClosePrice;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockSplitRatio;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import org.junit.jupiter.api.Test;

/** FEAT-064 price selection, valuation of a day, today's point and ranges (pure; fictional tickers). */
class PerformanceDomainTest {

    static final LocalDate D14 = LocalDate.parse("2026-12-14"); // Monday
    static final ContractKey C55 = new ContractKey("ZEXA", LocalDate.parse("2027-01-15"), new BigDecimal("55"),
            OptionType.CALL);

    final TradingDays days = TradingDays.between(D14.minusDays(20), LocalDate.parse("2027-02-01"),
            d -> d.getDayOfWeek() != DayOfWeek.SATURDAY && d.getDayOfWeek() != DayOfWeek.SUNDAY);
    final ClosePrices prices = new ClosePrices(days);

    static BigDecimal bd(String s) {
        return new BigDecimal(s);
    }

    static LocalDate day(String mmdd) {
        return LocalDate.parse("2026-" + mmdd);
    }

    static Instant ny(String local) {
        return MarketTime.toInstant(LocalDateTime.parse(local));
    }

    void auto(String symbol, String day, String price, String quoteDay) {
        prices.add(symbol, new ClosePrice(day(day), null, bd(price), day(quoteDay)));
    }

    DayPrice underlying(String symbol, String day, String... splits) {
        TreeSet<LocalDate> s = new TreeSet<>();
        for (String x : splits) {
            s.add(day(x));
        }
        return prices.underlying(symbol, day(day), s).orElse(null);
    }

    @Test
    void dayPrice_thenCarriedAtMostFiveTradingDays_neverALaterPrice() {
        auto("ZEXA", "12-14", "50", "12-14");
        auto("ZEXA", "12-22", "60", "12-22");
        assertThat(underlying("ZEXA", "12-14")).isEqualTo(new DayPrice(bd("50"), null, false));
        assertThat(underlying("ZEXA", "12-15")).isEqualTo(new DayPrice(bd("50"), D14, false));
        assertThat(underlying("ZEXA", "12-21").carriedFrom()).as("5 trading days").isEqualTo(D14);
        prices.add("IXQZ", new ClosePrice(D14, null, bd("9"), D14));
        assertThat(underlying("IXQZ", "12-22")).as("6 trading days").isNull();
        assertThat(underlying("ZEXA", "12-11")).as("only a later price").isNull();
    }

    @Test
    void keptOlderQuoteOfTheDaysRecord_countsFromItsQuoteDate() {
        auto("ZEXA", "12-17", "50", "12-15");
        assertThat(underlying("ZEXA", "12-17")).isEqualTo(new DayPrice(bd("50"), day("12-15"), false));
        assertThat(underlying("ZEXA", "12-22").carriedFrom()).isEqualTo(day("12-15"));
        assertThat(underlying("ZEXA", "12-23")).isNull();
        assertThat(prices.recordedOn(day("12-17"))).as("no quote of the day itself").isFalse();
        // a quote dated after its day is never used
        auto("QRTV", "12-14", "7", "12-15");
        assertThat(underlying("QRTV", "12-14")).isNull();
        assertThat(prices.recordedOn(D14)).isFalse();
    }

    @Test
    void manualFirst_carriedAsManual_andIsNoCloseRecordAlone() {
        prices.add("ZEXA", new ClosePrice(day("12-15"), bd("51.5"), bd("50"), D14));
        assertThat(underlying("ZEXA", "12-15")).isEqualTo(new DayPrice(bd("51.5"), null, true));
        assertThat(underlying("ZEXA", "12-16")).isEqualTo(new DayPrice(bd("51.5"), day("12-15"), true));
        assertThat(prices.recordedOn(day("12-15"))).isFalse();
    }

    @Test
    void notCarriedOverASplit() {
        auto("ZEXA", "12-14", "50", "12-14");
        assertThat(underlying("ZEXA", "12-15", "12-16")).as("before the split").isNotNull();
        assertThat(underlying("ZEXA", "12-16", "12-16")).isNull();
        assertThat(underlying("ZEXA", "12-17", "12-16")).isNull();
        auto("ZEXA", "12-16", "25", "12-16");
        assertThat(underlying("ZEXA", "12-17", "12-16").value()).isEqualByComparingTo("25");
    }

    static LotTrade trade(long id, String at, TradeAction action, String cash) {
        return new LotTrade(id, ny(at), action, 1, 100, bd(cash), bd("0.00"), null);
    }

    AccountHistory account(Map<ContractKey, List<LotTrade>> options, Map<String, List<StockRecord>> stocks,
                           Map<ContractKey, AdjustedContract> adjusted, Map<ContractKey, ContractKey> old) {
        return new AccountHistory(1, "测试甲", List.of(new AccountHistory.CashEntry(ny("2026-12-14T09:00:00"),
                bd("1000.00"), true)), List.of(), options, stocks, List.of(), adjusted, old);
    }

    @Test
    void afterAnExpirationAdjustment_theOldContractsRecordsAreUsed() {
        ContractKey before = new ContractKey("ZEXA", LocalDate.parse("2027-01-15"), bd("55"), OptionType.CALL);
        ContractKey now = new ContractKey("ZEXA", LocalDate.parse("2027-01-14"), bd("55"), OptionType.CALL);
        prices.add(before, new ClosePrice(D14, null, bd("1.50"), D14));
        Map<ContractKey, List<LotTrade>> trades =
                Map.of(now, List.of(trade(1, "2026-12-14T10:00:00", TradeAction.STO, "149.35")));
        DayValue v = account(trades, Map.of(), Map.of(), Map.of(now, before)).at(D14, prices);
        assertThat(v.status()).isEqualTo(DayValue.Status.OK);
        assertThat(v.optionMarketValue()).isEqualByComparingTo("-150.00");
        assertThat(account(trades, Map.of(), Map.of(), Map.of()).at(D14, prices).status())
                .isEqualTo(DayValue.Status.GAP);
    }

    @Test
    void adjustedContract_manualOfTheDay_elseDeliverable_estimatedWithTheUnderlying_expirationDayStillValued() {
        ContractKey original = new ContractKey("ZEXA", day("12-18"), bd("5"), OptionType.CALL);
        AdjustedContract adj = new AdjustedContract(1, 1, 9, ny("2026-12-14T09:30:00"), "合股 8 : 1", original, "ZEXA1",
                100, "ZEXA", 12, bd("20.00"));
        ContractKey key = adj.contract();
        AccountHistory a = account(Map.of(key, List.of(trade(1, "2026-12-14T09:30:00", TradeAction.STO, "50.00"))),
                Map.of(), Map.of(key, adj), Map.of());
        auto("ZEXA", "12-15", "50", "12-15");
        auto("QRTV", "12-16", "1", "12-16");
        // 12 x 50 + 20 - 500 = 120
        assertThat(a.at(day("12-15"), prices).optionMarketValue()).isEqualByComparingTo("-120.00");
        DayValue est = a.at(day("12-16"), prices);
        assertThat(est.status()).isEqualTo(DayValue.Status.ESTIMATED);
        assertThat(est.reasons().get(0).message()).isEqualTo("ZEXA1 2026-12-18 5C，用 2026-12-15 报价");
        prices.add(key, new ClosePrice(day("12-17"), bd("1.30"), null, null));
        DayValue manual = a.at(day("12-17"), prices);
        assertThat(manual.status()).as("every position priced by its manual mark").isEqualTo(DayValue.Status.OK);
        assertThat(manual.optionMarketValue()).isEqualByComparingTo("-130.00");
        // the manual mark is not carried: 12-18 (expiration day) uses the deliverable again
        auto("ZEXA", "12-18", "51", "12-18");
        assertThat(a.at(day("12-18"), prices).optionMarketValue()).isEqualByComparingTo("-132.00");
        auto("ZEXA", "12-21", "51", "12-21");
        DayValue expired = a.at(day("12-21"), prices);
        assertThat(expired.status()).isEqualTo(DayValue.Status.GAP);
        assertThat(expired.reasons()).extracting(ValueReason::message)
                .containsExactly("ZEXA1 2026-12-18 5C，已过期未处理");
        assertThat(expired.totalValue()).isNull();
        assertThat(expired.cash()).isEqualByComparingTo("1000.00");
    }

    @Test
    void splitDay_newSharesWithNewPrice_oldDaysUnchanged_missingPriceIsAGap() {
        List<StockRecord> zexa = List.of(
                new StockRecord(1, StockTradeType.TRANSFER_IN, ny("2026-12-14T00:00:00"), 100, bd("4800.00"), null),
                StockRecord.split(2, ny("2026-12-16T09:30:00"), new StockSplitRatio(1, 2)));
        AccountHistory a = account(Map.of(), Map.of("ZEXA", zexa), Map.of(), Map.of());
        auto("ZEXA", "12-15", "50", "12-15");
        auto("QRTV", "12-16", "1", "12-16");
        assertThat(a.at(day("12-15"), prices).stockMarketValue()).isEqualByComparingTo("5000.00");
        DayValue gap = a.at(day("12-16"), prices);
        assertThat(gap.reasons()).extracting(ValueReason::message).containsExactly("ZEXA 股票，没有可用价格");
        auto("ZEXA", "12-17", "25.50", "12-17");
        DayValue after = a.at(day("12-17"), prices);
        assertThat(after.stockMarketValue()).isEqualByComparingTo("5100.00");
        assertThat(after.netInvested()).as("deposit + transfer-in cost").isEqualByComparingTo("5800.00");
    }

    @Test
    void noCloseRecord_replacesTheMissingPrices_expiredStaysListed() {
        ContractKey exp = new ContractKey("ZEXA", D14, bd("40"), OptionType.PUT);
        AccountHistory a = account(Map.of(exp, List.of(trade(1, "2026-12-14T10:00:00", TradeAction.BTO, "-10.00")),
                C55, List.of(trade(2, "2026-12-14T10:00:00", TradeAction.STO, "10.00"))), Map.of(), Map.of(), Map.of());
        assertThat(a.at(day("12-15"), prices).reasons()).extracting(ValueReason::message)
                .containsExactly("当天没有收盘记录", "ZEXA 2026-12-14 40P，已过期未处理");
    }

    @Test
    void today_onlyFrom1620_andOnlyWithItsCloseRecord() {
        AccountHistory a = account(Map.of(C55, List.of(trade(1, "2026-12-14T10:00:00", TradeAction.STO, "10.00"))),
                Map.of(), Map.of(), Map.of());
        assertThat(curve(a, "2026-12-14T16:30:00")).as("not recorded yet: no point").isEmpty();
        assertThat(curve(a, "2026-12-15T00:10:00")).as("after midnight: a gap").containsExactly(DayValue.Status.GAP);
        prices.add(C55, new ClosePrice(D14, null, bd("1"), D14));
        assertThat(curve(a, "2026-12-14T16:19:59")).isEmpty();
        assertThat(curve(a, "2026-12-14T16:20:00")).containsExactly(DayValue.Status.OK);
        AccountHistory cashOnly = account(Map.of(), Map.of(), Map.of(), Map.of());
        assertThat(curve(cashOnly, "2026-12-15T16:20:00")).hasSize(2).containsOnly(DayValue.Status.OK);
    }

    List<DayValue.Status> curve(AccountHistory a, String now) {
        return ValueCurve.of(List.of(a), prices, days, LocalDateTime.parse(now)).points().stream()
                .map(DayValue::status).toList();
    }

    @Test
    void ranges_monthEnd() {
        LocalDate may31 = LocalDate.parse("2027-05-31");
        assertThat(PerformanceRange.resolve(PerformanceRange.Type.LAST_1_MONTH, may31, null, null, null).startDate())
                .isEqualTo(LocalDate.parse("2027-04-30"));
        assertThat(PerformanceRange.resolve(PerformanceRange.Type.LAST_3_MONTHS, may31, null, null, null).startDate())
                .isEqualTo(LocalDate.parse("2027-02-28"));
        assertThat(PerformanceRange.resolve(PerformanceRange.Type.THIS_YEAR, may31, null, null, null).startDate())
                .isEqualTo(LocalDate.parse("2027-01-01"));
        assertThat(PerformanceRange.resolve(PerformanceRange.Type.ALL, may31, null, null, null).startDate()).isNull();
    }

    /** Contract target: 3 years, 10 positions held at the same time (monthly rolled) well under 1 second. */
    @Test
    void threeYearsTenPositions_isFast() {
        LocalDate from = LocalDate.parse("2024-01-02");
        LocalDate to = LocalDate.parse("2026-12-31");
        TradingDays span = TradingDays.between(from, to,
                d -> d.getDayOfWeek() != DayOfWeek.SATURDAY && d.getDayOfWeek() != DayOfWeek.SUNDAY);
        ClosePrices p = new ClosePrices(span);
        Map<ContractKey, List<LotTrade>> trades = new java.util.HashMap<>();
        long id = 1;
        for (LocalDate m = from; m.isBefore(to); m = m.plusMonths(1)) {
            LocalDate exp = m.plusMonths(1);
            for (int k = 1; k <= 10; k++) {
                ContractKey c = new ContractKey("ZEXA", exp, bd(String.valueOf(50 + k)), OptionType.CALL);
                trades.put(c, List.of(trade(id++, m + "T10:00:00", TradeAction.STO, "100.00"),
                        trade(id++, exp + "T15:00:00", TradeAction.BTC, "-50.00")));
                for (LocalDate d : span.from(m)) {
                    if (d.isAfter(exp)) {
                        break;
                    }
                    p.add(c, new ClosePrice(d, null, bd("1.25"), d));
                }
            }
        }
        long t0 = System.nanoTime();
        ValueCurve c = ValueCurve.of(List.of(account(trades, Map.of(), Map.of(), Map.of())), p, span,
                LocalDateTime.parse("2026-12-31T17:00:00"));
        long ms = (System.nanoTime() - t0) / 1_000_000;
        System.out.println("FEAT-064 3 years x 10 positions: " + ms + " ms, " + c.points().size() + " points");
        assertThat(c.count(DayValue.Status.GAP)).isZero();
        assertThat(c.points()).hasSizeGreaterThan(700);
        assertThat(ms).isLessThan(1000);
    }
}
