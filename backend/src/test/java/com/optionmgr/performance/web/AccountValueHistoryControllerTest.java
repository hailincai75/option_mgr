package com.optionmgr.performance.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.service.InMemoryQuoteTransport;
import com.optionmgr.quote.service.InMemoryQuoteTransport.Reply;
import com.optionmgr.quote.service.QuoteFetchService;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * FEAT-064 acceptance criteria (backend) through the HTTP API, with the in-memory fake CBOE and a movable clock.
 * Scenario V: account 1 "测试甲" and account "测试乙". Fictional tickers.
 * FEAT-066 (breakdown of the range P&L): scenario W.
 */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
class AccountValueHistoryControllerTest {

    static final String URL = "/api/account-value-history";
    static final String C55 = "ZEXA270115C00055000";

    static final class MovableClock extends Clock {
        volatile Instant now = Instant.parse("2026-12-14T14:00:00Z");

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @TestConfiguration
    static class ClockConfig {
        @Bean
        @Primary
        MovableClock historyTestClock() {
            return new MovableClock();
        }
    }

    @Autowired
    MockMvc mvc;
    @Autowired
    ObjectMapper json;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    MovableClock clock;
    @Autowired
    InMemoryQuoteTransport fake;
    @Autowired
    QuoteFetchService fetches;

    final Map<String, Reply> cboe = new HashMap<>();
    long b;

    @BeforeEach
    void setUp() throws Exception {
        clean();
        jdbc.update("UPDATE account SET name = '测试甲', name_key = '测试甲' WHERE id = 1");
        at("2026-12-14T09:00:00");
    }

    @AfterEach
    void tearDown() {
        clean();
        jdbc.update("UPDATE account SET name = '默认账户', name_key = '默认账户' WHERE id = 1");
    }

    void clean() {
        for (String sql : List.of("audit_record", "stock_sell_lot", "option_contract_adjustment", "option_close_lot",
                "option_trade WHERE carried_from_trade_id IS NOT NULL", "stock_trade WHERE split_trade_id IS NOT NULL",
                "stock_trade", "option_trade", "cash_ledger_entry", "cash_transfer", "cash_account WHERE id <> 1",
                "account WHERE id <> 1", "underlying_quote", "option_quote", "underlying_quote_close",
                "option_quote_close")) {
            jdbc.update("DELETE FROM " + sql);
        }
        jdbc.update("UPDATE market_data_status SET last_attempt_at = NULL, last_success_at = NULL, "
                + "last_refresh_at = NULL");
        fake.reset();
        fetches.resetCatchUp();
        cboe.clear();
    }

    // ---------------------------------------------------------------- scenario V

    /** Records of 12-14 (both accounts). */
    void openingRecords() throws Exception {
        transfer(1, "20000.00", "2026-12-14T08:00");
        send(1, post("/api/stock-trades"), body("type", "TRANSFER_IN", "symbol", "ZEXA", "shares", 100, "amount",
                "4800.00", "tradeDate", "2026-12-14"), 201);
        at("2026-12-14T10:05:00");
        option("STO", "ZEXA", "2027-01-15", "55", "CALL", "149.35", "2026-12-14T10:00");
        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "3000.00", "2026-12-14T09:00");
    }

    void scenarioV() throws Exception {
        openingRecords();
        close("2026-12-14", "50.00", "1.50");
        close("2026-12-15", "51.00", "1.80");
        at("2026-12-16T11:05:00");
        transfer(1, "5000.00", "2026-12-16T11:00");
        close("2026-12-16", "49.00", "1.00");
    }

    /** The 16:20 run of a day. */
    void close(String date, String stock, String mark) {
        zexa(date + " 16:15:00", stock, mark);
        at(date + "T16:20:00");
        assertThat(fetches.tick().ran()).isTrue();
    }

    /** Fake CBOE reply for ZEXA; mark null = the 55C is not listed. */
    void zexa(String quoteTime, String stock, String mark) {
        cboe.put("ZEXA", Reply.of(200, chain("ZEXA", quoteTime, stock, mark == null ? null : quote(C55, mark))));
        apply();
    }

    void apply() {
        fake.configure(new InMemoryQuoteTransport.Sources(true, cboe, Map.of()));
    }

    static String quote(String code, String mark) {
        return "{\"option\":\"" + code + "\",\"bid\":" + mark + ",\"ask\":" + mark + "}";
    }

    static String chain(String symbol, String time, String price, String option) {
        return "{\"timestamp\":\"" + time + "\",\"data\":{\"symbol\":\"" + symbol + "\",\"current_price\":" + price
                + ",\"bid\":0,\"ask\":0,\"prev_day_close\":50.00,\"options\":[" + (option == null ? "" : option) + "]}}";
    }

    void at(String nyLocal) {
        clock.now = MarketTime.toInstant(LocalDateTime.parse(nyLocal));
    }

    // ---------------------------------------------------------------- acceptance criteria

    @Test
    void ac1_ac2_dailyPoints_depositIsNoProfit_equalsThePnlSummary() throws Exception {
        scenarioV();
        JsonNode h = history(1, "");
        assertThat(h.get("asOfDate").asText()).isEqualTo("2026-12-16");
        assertThat(h.get("range").asText()).isEqualTo("ALL");
        assertThat(h.get("startDate").asText()).isEqualTo("2026-12-14");
        assertThat(h.get("firstValuedDate").asText()).isEqualTo("2026-12-14");
        assertThat(h.get("lastValuedDate").asText()).isEqualTo("2026-12-16");
        assertThat(rows(h)).containsExactly(
                "2026-12-14 OK 24999.35 20149.35 5000.00 -150.00 24800.00 199.35",
                "2026-12-15 OK 25069.35 20149.35 5100.00 -180.00 24800.00 269.35",
                "2026-12-16 OK 29949.35 25149.35 4900.00 -100.00 29800.00 149.35");
        JsonNode s = h.get("summary");
        assertThat(s.get("valuedCount").asInt()).isEqualTo(3);
        assertThat(s.at("/latest/date").asText()).isEqualTo("2026-12-16");
        assertThat(s.at("/latest/totalValue").asText()).isEqualTo("29949.35");
        assertThat(s.get("rangePnl").asText()).isEqualTo("-50.00");
        assertThat(s.get("rangePnlFromDate").asText()).isEqualTo("2026-12-14");
        assertThat(s.get("rangePnlToDate").asText()).isEqualTo("2026-12-16");
        for (String acc : List.of("1", "ALL")) {
            assertThat(send(acc, get("/api/pnl-summary"), null, 200).at("/realizedPlusUnrealized/total").asText())
                    .isEqualTo("149.35");
        }
    }

    @Test
    void ac3_catchUpInTheEvening_thenNothingMissing() throws Exception {
        scenarioV();
        at("2026-12-17T20:00:00");
        assertThat(point(1, "2026-12-17")).as("today, not recorded: no point").isNull();
        zexa("2026-12-17 16:15:00", "50.00", "1.20");
        QuoteFetchService.CatchUpOutcome c = fetches.catchUp();
        assertThat(c.ran()).isTrue();
        assertThat(c.date()).hasToString("2026-12-17");
        assertThat(c.results()).hasSize(1);
        assertThat(row(point(1, "2026-12-17"))).isEqualTo(
                "2026-12-17 OK 30029.35 25149.35 5000.00 -120.00 29800.00 229.35");
        assertThat(jdbc.queryForObject("SELECT last_refresh_at FROM market_data_status", Object.class))
                .as("the refresh cooldown is not touched").isNull();

        // only missing prices are recorded: a second catch-up / refresh changes nothing
        zexa("2026-12-17 16:16:00", "99.00", "9.00");
        assertThat(fetches.catchUp().skipReason()).isEqualTo("NOTHING_MISSING");
        send(1, post("/api/market-data/refresh"), null, 200);
        assertThat(point(1, "2026-12-17").get("totalValue").asText()).isEqualTo("30029.35");
    }

    @Test
    void ac3_q349_manualCorrectedUntil0930() throws Exception {
        scenarioV();
        // 16:20: ZEXA only; the 55C has a (wrong) manual mark in force
        at("2026-12-17T15:00:00");
        mark("12.00");
        close("2026-12-17", "50.00", null);
        assertThat(point(1, "2026-12-17").get("totalValue").asText()).isEqualTo("28949.35");
        at("2026-12-18T09:00:00");
        mark("1.10");
        JsonNode p = point(1, "2026-12-17");
        assertThat(p.get("totalValue").asText()).isEqualTo("30039.35");
        assertThat(p.get("cumulativePnl").asText()).isEqualTo("239.35");
        assertThat(jdbc.queryForObject("SELECT manual_entered_at FROM option_quote_close WHERE manual_mark IS NOT NULL",
                java.time.OffsetDateTime.class).toInstant()).isEqualTo(clock.now);
        // clearing it in the window keeps the recorded value
        at("2026-12-18T09:29:59");
        send(1, delete("/api/market-data/overrides/options?symbol=ZEXA&expirationDate=2027-01-15&strike=55"
                + "&optionType=CALL"), null, 204);
        assertThat(point(1, "2026-12-17").get("totalValue").asText()).isEqualTo("30039.35");
        at("2026-12-18T09:30:00");
        mark("1.30");
        assertThat(point(1, "2026-12-17").get("totalValue").asText()).isEqualTo("30039.35");
    }

    @Test
    void q349_manualNeverReplacesARecordedAutomaticClosePrice() throws Exception {
        scenarioV();
        at("2026-12-16T18:00:00");
        mark("3.00");
        send(1, put("/api/market-data/overrides/underlyings/ZEXA"), body("price", "10.00"), 200);
        assertThat(point(1, "2026-12-16").get("totalValue").asText()).isEqualTo("29949.35");
    }

    @Test
    void manualValueFillsAMissingPrice_catchUpWithoutFetch() throws Exception {
        scenarioV();
        close("2026-12-17", "50.00", null);
        at("2026-12-17T18:00:00");
        mark("1.25");
        assertThat(row(point(1, "2026-12-17"))).startsWith("2026-12-17 OK 30024.35");
        assertThat(fetches.catchUp().skipReason()).isEqualTo("NOTHING_MISSING");

        // an index option: never fetched, a manual mark set before the missed 16:20 is recorded by the catch-up
        at("2026-12-18T10:05:00");
        option("BTO", "SPX", "2027-01-15", "6000", "CALL", "300.00", "2026-12-18T10:00");
        send(1, put("/api/market-data/overrides/options"), body("symbol", "SPX", "expirationDate", "2027-01-15",
                "strike", "6000", "optionType", "CALL", "mark", "3.50"), 200);
        zexa("2026-12-18 16:15:00", "50.00", "1.00");
        at("2026-12-18T17:05:00");
        assertThat(fetches.catchUp().ran()).isTrue();
        // the manual 55C mark was replaced by the automatic one (Q140); 1 SPX call at 3.50
        assertThat(row(point(1, "2026-12-18"))).isEqualTo(
                "2026-12-18 OK 30099.35 24849.35 5000.00 250.00 29800.00 299.35");
        fake.clearRequests();
        jdbc.update("DELETE FROM option_quote_close WHERE symbol = 'SPX'");
        QuoteFetchService.CatchUpOutcome manualOnly = fetches.catchUp();
        assertThat(manualOnly.ran()).isTrue();
        assertThat(manualOnly.results()).isEmpty();
        assertThat(fake.requests()).isEmpty();
        assertThat(point(1, "2026-12-18").get("status").asText()).isEqualTo("OK");
    }

    @Test
    void ac4_ac7_missedDayIsAGap_laterQuotesNotUsed_allAccounts() throws Exception {
        scenarioV();
        at("2026-12-18T10:00:00");
        zexa("2026-12-18 09:45:00", "52.00", "1.40");
        QuoteFetchService.CatchUpOutcome c = fetches.catchUp();
        assertThat(c.ran()).isFalse();
        assertThat(c.date()).isNull();
        assertThat(c.skipReason()).isEqualTo("OUTSIDE_WINDOW");
        close("2026-12-18", "52.00", "1.40");
        JsonNode h = history(1, "");
        assertThat(rows(h).get(3)).isEqualTo("2026-12-17 GAP null 25149.35 null null 29800.00 null");
        assertThat(messages(h.at("/points/3"))).containsExactly("当天没有收盘记录");
        assertThat(h.at("/points/3/reasons/0/holding").isNull()).isTrue();
        assertThat(rows(h).get(4)).startsWith("2026-12-18 OK 30209.35");
        assertThat(h.at("/summary/gapCount").asInt()).isEqualTo(1);

        assertThat(point(b, "2026-12-17").get("totalValue").asText()).isEqualTo("3000.00");
        JsonNode all = history("ALL", "");
        assertThat(rows(all)).startsWith(
                "2026-12-14 OK 27999.35 23149.35 5000.00 -150.00 27800.00 199.35")
                .contains("2026-12-16 OK 32949.35 28149.35 4900.00 -100.00 32800.00 149.35",
                        "2026-12-17 GAP null 28149.35 null null 32800.00 null");
        JsonNode r = all.at("/points/3/reasons");
        assertThat(r).hasSize(1);
        assertThat(r.at("/0/accountId").asLong()).isEqualTo(1);
        assertThat(r.at("/0/accountName").asText()).isEqualTo("测试甲");
    }

    @Test
    void ac5_onePositionWithoutPrice_estimated_neverQuotedIsAGap() throws Exception {
        scenarioV();
        close("2026-12-17", "50.00", null);
        JsonNode p = point(1, "2026-12-17");
        assertThat(row(p)).isEqualTo("2026-12-17 ESTIMATED 30049.35 25149.35 5000.00 -100.00 29800.00 249.35");
        JsonNode r = p.at("/reasons/0");
        assertThat(r.get("code").asText()).isEqualTo("ESTIMATED_PRICE");
        assertThat(r.get("priceDate").asText()).isEqualTo("2026-12-16");
        assertThat(r.get("message").asText()).isEqualTo("ZEXA 2027-01-15 55C，用 2026-12-16 报价");
        assertThat(r.at("/holding").toString()).isEqualTo("{\"type\":\"OPTION\",\"symbol\":\"ZEXA\","
                + "\"expirationDate\":\"2027-01-15\",\"strike\":\"55\",\"optionType\":\"CALL\","
                + "\"label\":\"ZEXA 2027-01-15 55C\"}");
        assertThat(history(1, "").at("/summary/estimatedCount").asInt()).isEqualTo(1);

        at("2026-12-17T21:00:00");
        option("BTO", "QRTV", "2027-01-15", "40", "PUT", "80.00", "2026-12-17T11:00");
        p = point(1, "2026-12-17");
        assertThat(p.get("status").asText()).isEqualTo("GAP");
        assertThat(messages(p)).containsExactly("QRTV 2027-01-15 40P，没有可用价格");

        // entered after the close: the next catch-up fetches only its symbol and completes the day
        cboe.put("QRTV", Reply.of(200, chain("QRTV", "2026-12-17 16:15:00", "42.00",
                quote("QRTV270115P00040000", "0.70"))));
        apply();
        fetches.catchUp(); // the 55C is tried once more as well
        assertThat(point(1, "2026-12-17").get("totalValue").asText()).isEqualTo("30039.35");
        fake.clearRequests();
        assertThat(fetches.catchUp().skipReason()).as("55C already tried").isEqualTo("NOTHING_MISSING");
        assertThat(fake.requests()).isEmpty();
    }

    @Test
    void failedSymbolIsTriedAgain_quoteOfAnotherDayIsNotTheClosePrice() throws Exception {
        scenarioV();
        at("2026-12-17T17:05:00");
        cboe.put("ZEXA", Reply.of(500, ""));
        apply();
        assertThat(fetches.catchUp().ran()).isTrue();
        assertThat(point(1, "2026-12-17")).isNull();
        // the source answers with the 12-16 quotes: kept for estimates only, no close record of 12-17
        zexa("2026-12-16 16:15:00", "49.00", "1.00");
        assertThat(fetches.catchUp().ran()).isTrue();
        at("2026-12-18T00:35:00");
        assertThat(messages(point(1, "2026-12-17"))).containsExactly("当天没有收盘记录");
        // after midnight CBOE stamps the new date: not the close price of 12-17, never stored for it
        fetches.resetCatchUp();
        zexa("2026-12-18 00:30:00", "77.00", "7.00");
        assertThat(fetches.catchUp().ran()).isTrue();
        assertThat(point(1, "2026-12-17").get("status").asText()).isEqualTo("GAP");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM underlying_quote_close WHERE price > 70", Integer.class))
                .isZero();
    }

    @Test
    void refreshInTheWindowFillsMissingPrices_overTheWeekend() throws Exception {
        scenarioV();
        zexa("2026-12-18 16:00:00", "50.00", "1.20");
        at("2026-12-20T12:00:00"); // Sunday: the window of Friday 12-18
        send(1, post("/api/market-data/refresh"), null, 200);
        assertThat(row(point(1, "2026-12-18"))).startsWith("2026-12-18 OK 30029.35");
        // expected: no refresh at 16:19 creates a record
        at("2026-12-21T16:19:00");
        zexa("2026-12-21 16:15:00", "50.00", "1.20");
        send(1, post("/api/market-data/refresh"), null, 200);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_quote_close WHERE snapshot_date = DATE '2026-12-21'",
                Integer.class)).isZero();
    }

    @Test
    void ac6_backfilledCloseChangesTheLaterDays_deleteRestores() throws Exception {
        scenarioV();
        long btc = send(1, post("/api/option-trades/closes"), optionBody("BTC", "ZEXA", "2027-01-15", "55", "CALL",
                "170.65", "2026-12-15T14:00"), 201).get("id").asLong();
        List<String> r = rows(history(1, ""));
        assertThat(r.get(0)).startsWith("2026-12-14 OK 24999.35");
        assertThat(r.get(1)).startsWith("2026-12-15 OK 25078.70").endsWith("278.70");
        assertThat(r.get(2)).startsWith("2026-12-16 OK 29878.70").endsWith("78.70");
        send(1, delete("/api/option-trades/" + btc), null, 200, 204);
        assertThat(rows(history(1, "")).get(2)).startsWith("2026-12-16 OK 29949.35");
    }

    @Test
    void ac8_earlyCloseHasAPoint_holidayAndWeekendDoNot() throws Exception {
        openingRecords();
        close("2026-12-24", "50.00", "1.50");
        close("2026-12-28", "50.00", "1.50");
        List<String> dates = new ArrayList<>();
        history(1, "?range=CUSTOM&startDate=2026-12-24&endDate=2026-12-28").get("points")
                .forEach(p -> dates.add(p.get("date").asText() + " " + p.get("status").asText()));
        assertThat(dates).containsExactly("2026-12-24 OK", "2026-12-28 OK");
    }

    @Test
    void ac10_emptyAccount_onePoint_customRange() throws Exception {
        JsonNode empty = history(1, "");
        assertThat(empty.get("points")).isEmpty();
        assertThat(empty.get("startDate").isNull()).isTrue();
        assertThat(empty.get("firstValuedDate").isNull()).isTrue();
        assertThat(empty.at("/summary/latest").isNull()).isTrue();
        assertThat(empty.at("/summary/rangePnl").isNull()).isTrue();

        openingRecords();
        close("2026-12-14", "50.00", "1.50");
        JsonNode one = history(1, "").get("summary");
        assertThat(one.at("/latest/totalValue").asText()).isEqualTo("24999.35");
        assertThat(one.get("rangePnl").isNull()).isTrue();
        assertThat(one.get("rangePnlFromDate").isNull()).isTrue();

        clean();
        at("2026-12-14T09:00:00");
        scenarioV();
        JsonNode h = history(1, "?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-16");
        assertThat(h.get("points")).hasSize(2);
        assertThat(h.at("/summary/rangePnl").asText()).isEqualTo("-120.00");
        assertThat(h.at("/summary/latest/cumulativePnl").asText()).isEqualTo("149.35");
        assertThat(h.get("firstValuedDate").asText()).isEqualTo("2026-12-14");
    }

    @Test
    void expiredUnprocessedIsAGap_untilTheExpiryIsRecorded() throws Exception {
        openingRecords();
        at("2026-12-17T10:05:00");
        option("BTO", "ZEXA", "2026-12-18", "50", "PUT", "20.00", "2026-12-17T10:00");
        String p50 = quote("ZEXA261218P00050000", "0.10");
        cboe.put("ZEXA", Reply.of(200, chain("ZEXA", "2026-12-18 16:15:00", "52.00", quote(C55, "1.00") + "," + p50)));
        apply();
        at("2026-12-18T16:20:00");
        fetches.tick();
        assertThat(row(point(1, "2026-12-18"))).as("still valued on the expiration day")
                .isEqualTo("2026-12-18 OK 25239.35 20129.35 5200.00 -90.00 24800.00 439.35");
        close("2026-12-21", "52.00", "1.00");
        assertThat(messages(point(1, "2026-12-21"))).containsExactly("ZEXA 2026-12-18 50P，已过期未处理");
        send(1, post("/api/option-trades/expirations"), body("symbol", "ZEXA", "expirationDate", "2026-12-18",
                "strike", "50", "optionType", "PUT", "contracts", 1), 201);
        assertThat(row(point(1, "2026-12-21"))).startsWith("2026-12-21 OK 25229.35");
        assertThat(row(point(1, "2026-12-18"))).startsWith("2026-12-18 OK 25229.35");
    }

    @Test
    void split_adjustsTheDaysAfterIt_withoutCarryingOldPrices() throws Exception {
        scenarioV();
        // 2 : 1 split effective 12-17, entered late; the 16:20 prices are already the new ones
        cboe.put("ZEXA", Reply.of(200, chain("ZEXA", "2026-12-17 16:15:00", "25.00", null)));
        apply();
        at("2026-12-17T16:20:00");
        fetches.tick();
        assertThat(point(1, "2026-12-17").get("stockMarketValue").asText()).isEqualTo("2500.00");
        Map<String, Object> adj = body("expirationDate", "2027-01-15", "strike", "55", "optionType", "CALL",
                "newSymbol", "ZEXA1");
        Map<String, Object> split = body("symbol", "ZEXA", "effectiveDate", "2026-12-17", "ratioOld", 1, "ratioNew", 2);
        split.put("optionAdjustments", List.of(adj));
        send(1, post("/api/stock-splits"), split, 201);
        // 200 x 25; adjusted 55C by its deliverable: max(0, 200 x 25 - 5500) = 0
        assertThat(row(point(1, "2026-12-17"))).isEqualTo(
                "2026-12-17 OK 30149.35 25149.35 5000.00 0.00 29800.00 349.35");
        assertThat(row(point(1, "2026-12-16"))).startsWith("2026-12-16 OK 29949.35");
    }

    /** Contract target: 3 years, 10 positions at a time, one request under 1 second (warm). */
    @Test
    void threeYears_oneRequest() throws Exception {
        at("2026-12-14T17:00:00");
        String ts = "TIMESTAMP WITH TIME ZONE '%s 15:00:00+00'";
        long id = 900_000;
        List<String> sql = new ArrayList<>();
        java.time.LocalDate end = java.time.LocalDate.parse("2026-12-14");
        for (java.time.LocalDate m = java.time.LocalDate.parse("2023-12-14"); m.isBefore(end); m = m.plusMonths(1)) {
            java.time.LocalDate exp = m.plusMonths(1);
            for (int k = 0; k < 10; k++) {
                String contract = "'ZEXA', DATE '" + exp + "', " + (40 + k) + ", 'PUT'";
                for (String[] a : new String[][] {{"BTO", m.toString(), "-10", "OPTION_OPEN"},
                        {"STC", exp.toString(), "12", "OPTION_CLOSE"}}) {
                    String t = ts.formatted(a[1]);
                    sql.add("INSERT INTO option_trade (id, account_id, symbol, expiration_date, strike, option_type, "
                            + "action, contracts, multiplier, net_amount, traded_at, created_at) VALUES (" + id + ", 1, "
                            + contract + ", '" + a[0] + "', 1, 100, 10, " + t + ", " + t + ")");
                    sql.add("INSERT INTO cash_ledger_entry (account_id, occurred_at, source_type, source_id, amount, "
                            + "frozen_change, created_at) VALUES (1, " + t + ", '" + a[3] + "', " + id++ + ", " + a[2]
                            + ", 0, " + t + ")");
                }
                for (java.time.LocalDate d = m; !d.isAfter(exp) && !d.isAfter(end); d = d.plusDays(1)) {
                    String t = ts.formatted(d);
                    sql.add("INSERT INTO option_quote_close (snapshot_date, symbol, expiration_date, strike, "
                            + "option_type, bid, ask, quote_time, captured_at, quote_source) VALUES (DATE '" + d + "', "
                            + contract + ", 1, 1.1, " + t + ", " + t + ", 'CBOE')");
                }
            }
        }
        jdbc.batchUpdate(sql.toArray(new String[0]));
        history(1, "");
        long t0 = System.nanoTime();
        JsonNode h = history(1, "");
        long ms = (System.nanoTime() - t0) / 1_000_000;
        System.out.println("FEAT-064 request, 3 years x 10 positions: " + ms + " ms");
        assertThat(h.get("points").size()).isGreaterThan(740);
        assertThat(h.at("/summary/gapCount").asInt()).isZero();
        assertThat(ms).isLessThan(1000);
    }

    @Test
    void parameterErrors_andAccountHeader() throws Exception {
        assertError("?range=all", "BAD_REQUEST", "range");
        assertError("?range=CUSTOM&startDate=2026-02-30&endDate=2026-12-16", "BAD_REQUEST", "startDate");
        assertError("?range=CUSTOM&startDate=2026-12-17&endDate=2026-12-16", "VALIDATION_ERROR", "endDate");
        assertError("?range=CUSTOM", "VALIDATION_ERROR", "startDate");
        assertError("?startDate=2026-12-17", "VALIDATION_ERROR", "range");
        assertThat(mvc.perform(get(URL)).andReturn().getResponse().getStatus()).isEqualTo(400);
        assertThat(send("999", get(URL), null, 404).get("code").asText()).isEqualTo("ACCOUNT_NOT_FOUND");
    }

    void assertError(String query, String code, String field) throws Exception {
        JsonNode e = send(1, get(URL + query), null, 400);
        assertThat(e.get("code").asText()).isEqualTo(code);
        assertThat(e.at("/details/0/field").asText()).isEqualTo(field);
    }

    // ---------------------------------------------------------------- FEAT-066 scenario W

    static final String P40 = "QRTV261218P00040000";

    /** Account 1 in scenario W without the assignment of 12-18; returns the id of the BTC. */
    long scenarioWUntil1216(boolean lateBuy, boolean p40QuotedOn1216) throws Exception {
        transfer(1, "30000.00", "2026-12-14T08:00");
        at("2026-12-14T10:05:00");
        buy(1, "ZEXA", 100, "5000.00", "2026-12-14T10:00");
        option("STO", "ZEXA", "2027-01-15", "55", "CALL", "149.35", "2026-12-14T10:01");
        option("STO", "QRTV", "2026-12-18", "40", "PUT", "119.35", "2026-12-14T10:02");
        closeW("2026-12-14", "50.50", "1.50", "40.50", "1.20");
        if (lateBuy) {
            at("2026-12-14T18:05:00");
            buy(1, "ZEXA", 10, "510.00", "2026-12-14T18:00");
        }
        at("2026-12-15T11:05:00");
        send(1, post("/api/cash/transfers"), body("type", "WITHDRAWAL", "amount", "2000.00", "occurredAtLocal",
                "2026-12-15T09:00"), 201);
        long btc = send(1, post("/api/option-trades/closes"), optionBody("BTC", "ZEXA", "2027-01-15", "55", "CALL",
                "80.65", "2026-12-15T11:00"), 201).get("id").asLong();
        closeW("2026-12-15", "49.00", null, "39.50", "1.60");
        closeW("2026-12-16", "51.00", null, "38.50", p40QuotedOn1216 ? "2.10" : null);
        return btc;
    }

    void close1218() {
        closeW("2026-12-18", "52.00", null, "37.00", "3.00");
        at("2026-12-18T17:30:00");
    }

    void assign40P() throws Exception {
        send(1, post("/api/option-trades/assignments"), body("symbol", "QRTV", "expirationDate", "2026-12-18",
                "strike", "40", "optionType", "PUT", "contracts", 1, "assignmentDate", "2026-12-18", "assignmentFee",
                "0.00"), 201);
    }

    void buy(long account, String symbol, int shares, String amount, String time) throws Exception {
        send(account, post("/api/stock-trades"), body("type", "BUY", "symbol", symbol, "shares", shares, "amount",
                amount, "tradedAtLocal", time), 201);
    }

    /** The 16:20 run with ZEXA and QRTV; a null option mark = not listed. */
    void closeW(String date, String zexa, String c55, String qrtv, String p40) {
        cboe.put("QRTV", Reply.of(200, chain("QRTV", date + " 16:15:00", qrtv, p40 == null ? null : quote(P40, p40))));
        close(date, zexa, c55);
    }

    /** The summary of a custom range: checks everything that holds for every breakdown, returns the breakdown. */
    JsonNode breakdown(Object account, String from, String to) throws Exception {
        JsonNode h = history(account, "?range=CUSTOM&startDate=" + from + "&endDate=" + to);
        JsonNode s = h.get("summary");
        JsonNode b = s.get("breakdown");
        assertThat(b.at("/from/date").asText()).isEqualTo(s.get("rangePnlFromDate").asText());
        assertThat(b.get("to")).isEqualTo(s.get("latest"));
        assertThat(b.at("/change/cumulativePnl").asText()).isEqualTo(s.get("rangePnl").asText());
        assertThat(b.at("/total/pnl").asText()).isEqualTo(s.get("rangePnl").asText());
        assertThat(b.get("unclassified").isNull()).isTrue();
        // the realized column = the P&L summary page of (from, to]
        JsonNode pnl = send(account, get("/api/pnl-summary?startDate="
                + java.time.LocalDate.parse(b.at("/from/date").asText()).plusDays(1) + "&endDate="
                + b.at("/to/date").asText()), null, 200);
        assertThat(b.at("/option/realizedPnl").asText()).isEqualTo(pnl.at("/option/realizedPnl").asText());
        assertThat(b.at("/stock/realizedPnl").asText()).isEqualTo(pnl.at("/stock/realizedPnl").asText());
        return b;
    }

    /** "range P&L | stock | option | pending fraction", a row as "realized / change (from -> to) / pnl". */
    static String text(JsonNode b) {
        return b.at("/change/cumulativePnl").asText() + " | " + source(b.get("stock")) + " | "
                + source(b.get("option")) + " | " + b.get("pendingFraction").asText();
    }

    static String source(JsonNode r) {
        return r.get("realizedPnl").asText() + " / " + r.get("unrealizedPnlChange").asText() + " ("
                + r.get("unrealizedPnlFrom").asText() + " -> " + r.get("unrealizedPnlTo").asText() + ") / "
                + r.get("pnl").asText();
    }

    @Test
    void feat066_ac1_ac2_ac3_ac9_accountA() throws Exception {
        scenarioWUntil1216(false, true);
        close1218();
        assign40P();
        assertThat(rows(history(1, ""))).containsExactly(
                "2026-12-14 OK 30048.70 25268.70 5050.00 -270.00 30000.00 48.70",
                "2026-12-15 OK 27928.05 23188.05 4900.00 -160.00 28000.00 -71.95",
                "2026-12-16 OK 28078.05 23188.05 5100.00 -210.00 28000.00 78.05",
                "2026-12-17 GAP null 23188.05 null null 28000.00 null",
                "2026-12-18 OK 28088.05 19188.05 8900.00 0.00 28000.00 88.05");
        assertThat(breakdown(1, "2026-12-14", "2026-12-15")).isEqualTo(json.readTree("""
                {
                  "from": { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "netInvested": "30000.00", "cumulativePnl": "48.70" },
                  "to": { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "netInvested": "28000.00", "cumulativePnl": "-71.95" },
                  "change": { "totalValue": "-2120.65", "netInvested": "-2000.00", "cumulativePnl": "-120.65" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-150.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "-100.00", "pnl": "-150.00" },
                  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-39.35", "unrealizedPnlFrom": "-1.30", "unrealizedPnlTo": "-40.65", "pnl": "29.35" },
                  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "-189.35", "unrealizedPnlFrom": "48.70", "unrealizedPnlTo": "-140.65", "pnl": "-120.65" },
                  "dividends": null,
                  "interest": null,
                  "accountFees": null,
                  "pendingFraction": null,
                  "unclassified": null
                }"""));
        JsonNode assigned = breakdown(1, "2026-12-16", "2026-12-18");
        assertThat(text(assigned)).isEqualTo("10.00 | 0.00 / -200.00 (100.00 -> -100.00) / -200.00"
                + " | 119.35 / 90.65 (-90.65 -> 0.00) / 210.00 | null");
        assertThat(source(assigned.get("total"))).isEqualTo("119.35 / -109.35 (9.35 -> -100.00) / 10.00");
        // range=ALL is the same two points
        JsonNode all = history(1, "").at("/summary/breakdown");
        assertThat(all).isEqualTo(breakdown(1, "2026-12-14", "2026-12-18"));
        assertThat(text(all)).isEqualTo("39.35 | 0.00 / -150.00 (50.00 -> -100.00) / -150.00"
                + " | 188.05 / 1.30 (-1.30 -> 0.00) / 189.35 | null");
        // one valued point
        JsonNode one = history(1, "?range=CUSTOM&startDate=2026-12-17&endDate=2026-12-18").get("summary");
        assertThat(one.get("valuedCount").asInt()).isEqualTo(1);
        assertThat(one.get("breakdown").isNull()).isTrue();
        assertThat(one.get("rangePnl").isNull()).isTrue();
    }

    @Test
    void feat066_ac4_recordAfterTheClose() throws Exception {
        scenarioWUntil1216(true, true);
        JsonNode b = breakdown(1, "2026-12-14", "2026-12-15");
        assertThat(b.at("/from/totalValue").asText()).isEqualTo("30043.70");
        assertThat(b.at("/from/cumulativePnl").asText()).isEqualTo("43.70");
        assertThat(text(b)).isEqualTo("-135.65 | 0.00 / -165.00 (45.00 -> -120.00) / -165.00"
                + " | 68.70 / -39.35 (-1.30 -> -40.65) / 29.35 | null");
    }

    @Test
    void feat066_ac5_editedRecords() throws Exception {
        long btc = scenarioWUntil1216(false, true);
        send(1, put("/api/option-trades/" + btc), body("contracts", 1, "netAmount", "90.65", "tradedAtLocal",
                "2026-12-15T11:00"), 200);
        assertThat(text(breakdown(1, "2026-12-14", "2026-12-15"))).isEqualTo("-130.65"
                + " | 0.00 / -150.00 (50.00 -> -100.00) / -150.00 | 58.70 / -39.35 (-1.30 -> -40.65) / 19.35 | null");
        close1218();
        assertThat(text(breakdown(1, "2026-12-16", "2026-12-18"))).isEqualTo("10.00"
                + " | 0.00 / 100.00 (100.00 -> 200.00) / 100.00 | 0.00 / -90.00 (-90.65 -> -180.65) / -90.00 | null");
        assign40P();
        assertThat(text(breakdown(1, "2026-12-16", "2026-12-18"))).isEqualTo("10.00"
                + " | 0.00 / -200.00 (100.00 -> -100.00) / -200.00 | 119.35 / 90.65 (-90.65 -> 0.00) / 210.00 | null");
    }

    @Test
    void feat066_ac6_allAccounts() throws Exception {
        scenarioWUntil1216(false, true);
        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "1000.00", "2026-12-15T09:00");
        send(b, post("/api/stock-trades"), body("type", "TRANSFER_IN", "symbol", "QRTV", "shares", 10, "amount",
                "380.00", "tradeDate", "2026-12-15"), 201);
        JsonNode all = breakdown("ALL", "2026-12-14", "2026-12-15");
        assertThat(all.at("/from/totalValue").asText()).isEqualTo("30048.70");
        assertThat(all.at("/to/totalValue").asText()).isEqualTo("29323.05");
        assertThat(all.at("/change/netInvested").asText()).isEqualTo("-620.00");
        assertThat(text(all)).isEqualTo("-105.65 | 0.00 / -135.00 (50.00 -> -85.00) / -135.00"
                + " | 68.70 / -39.35 (-1.30 -> -40.65) / 29.35 | null");
        // account b alone has one point in the range
        assertThat(history(b, "?range=CUSTOM&startDate=2026-12-14&endDate=2026-12-15").at("/summary/breakdown")
                .isNull()).isTrue();
    }

    @Test
    void feat066_ac7_splitFractionAndAdjustedContract() throws Exception {
        transfer(1, "2000.00", "2026-12-14T08:00");
        at("2026-12-14T10:05:00");
        buy(1, "MNOX", 100, "1000.00", "2026-12-14T10:00");
        option("STO", "MNOX", "2027-01-15", "15", "CALL", "49.35", "2026-12-14T10:01");
        closeMnox("2026-12-15", "10.50", quote("MNOX270115C00015000", "0.30"));
        at("2026-12-16T10:00:00");
        Map<String, Object> split = body("symbol", "MNOX", "effectiveDate", "2026-12-16", "ratioOld", 8, "ratioNew", 1);
        split.put("optionAdjustments", List.of(body("expirationDate", "2027-01-15", "strike", "15", "optionType",
                "CALL", "newSymbol", "MNOX1")));
        long splitId = send(1, post("/api/stock-splits"), split, 201).get("id").asLong();
        closeMnox("2026-12-16", "82.00", null);
        assertThat(text(breakdown(1, "2026-12-15", "2026-12-16"))).isEqualTo("-36.00"
                + " | 0.00 / -26.00 (50.00 -> 24.00) / -26.00 | 0.00 / 30.00 (19.35 -> 49.35) / 30.00 | -40.00");
        closeMnox("2026-12-18", "83.00", null);
        at("2026-12-18T17:30:00");
        send(1, post("/api/stock-splits/" + splitId + "/fraction-cash"), body("amount", "41.00", "receivedDate",
                "2026-12-18"), 201);
        JsonNode received = breakdown(1, "2026-12-16", "2026-12-18");
        assertThat(text(received)).isEqualTo("53.00 | 1.00 / 12.00 (24.00 -> 36.00) / 13.00"
                + " | 0.00 / 0.00 (49.35 -> 49.35) / 0.00 | 40.00");
        assertThat(source(received.get("total"))).isEqualTo("1.00 / 12.00 (73.35 -> 85.35) / 53.00");
        assertThat(text(breakdown(1, "2026-12-15", "2026-12-18"))).isEqualTo("17.00"
                + " | 1.00 / -14.00 (50.00 -> 36.00) / -13.00 | 0.00 / 30.00 (19.35 -> 49.35) / 30.00 | null");
    }

    void closeMnox(String date, String stock, String option) {
        cboe.put("MNOX", Reply.of(200, chain("MNOX", date + " 16:15:00", stock, option)));
        apply();
        at(date + "T16:20:00");
        assertThat(fetches.tick().ran()).isTrue();
    }

    @Test
    void feat066_ac8_estimatedStart() throws Exception {
        scenarioWUntil1216(false, false);
        close1218();
        assign40P();
        JsonNode b = breakdown(1, "2026-12-16", "2026-12-18");
        assertThat(b.at("/from/status").asText()).isEqualTo("ESTIMATED");
        assertThat(b.at("/from/totalValue").asText()).isEqualTo("28128.05");
        assertThat(text(b)).isEqualTo("-40.00 | 0.00 / -200.00 (100.00 -> -100.00) / -200.00"
                + " | 119.35 / 40.65 (-40.65 -> 0.00) / 160.00 | null");
    }

    /** Which day a record belongs to: like the P&L summary, by its New York date, weekends included. */
    @Test
    void feat066_realizedDates_afterTheCloseAndAtTheWeekend() throws Exception {
        scenarioWUntil1216(false, true);
        close1218();
        assign40P();
        at("2026-12-19T12:00:00");
        sell(50, "2700.00", "2026-12-18T18:00");
        sell(10, "530.00", "2026-12-19T11:00");
        closeW("2026-12-21", "52.00", null, "37.00", null);
        // 50 x 50.00 cost; the end is Friday although the range runs to Sunday
        assertThat(breakdown(1, "2026-12-16", "2026-12-20").at("/stock/realizedPnl").asText()).isEqualTo("200.00");
        assertThat(breakdown(1, "2026-12-18", "2026-12-21").at("/stock/realizedPnl").asText()).isEqualTo("30.00");
        assertThat(breakdown(1, "2026-12-16", "2026-12-21").at("/stock/realizedPnl").asText()).isEqualTo("230.00");
    }

    void sell(int shares, String amount, String time) throws Exception {
        send(1, post("/api/stock-trades"), body("type", "SELL", "symbol", "ZEXA", "shares", shares, "amount", amount,
                "tradedAtLocal", time), 201);
    }

    /** Cannot happen through the API: a ledger entry whose record does not exist. */
    @Test
    @org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class)
    void feat066_unclassified_isShownAndLogged(org.springframework.boot.test.system.CapturedOutput output)
            throws Exception {
        scenarioWUntil1216(false, true);
        breakdown(1, "2026-12-14", "2026-12-15");
        assertThat(output).doesNotContain("does not add up");
        String t = "TIMESTAMP WITH TIME ZONE '2026-12-15 17:00:00+00'";
        jdbc.update("INSERT INTO cash_ledger_entry (account_id, occurred_at, source_type, source_id, amount, "
                + "frozen_change, created_at) VALUES (1, " + t + ", 'STOCK_SELL', 999999, 7, 0, " + t + ")");
        JsonNode s = history(1, "?range=CUSTOM&startDate=2026-12-14&endDate=2026-12-15").get("summary");
        assertThat(s.get("rangePnl").asText()).isEqualTo("-113.65");
        assertThat(s.at("/breakdown/unclassified").asText()).isEqualTo("7.00");
        assertThat(s.at("/breakdown/total/pnl").asText()).isEqualTo("-113.65");
        assertThat(s.at("/breakdown/option/pnl").asText()).isEqualTo("29.35");
        assertThat(output).contains("WARN").contains(
                "does not add up: accounts [1], 2026-12-14 to 2026-12-15, unclassified 7.00");
    }

    // ---------------------------------------------------------------- helpers

    void mark(String value) throws Exception {
        send(1, put("/api/market-data/overrides/options"), body("symbol", "ZEXA", "expirationDate", "2027-01-15",
                "strike", "55", "optionType", "CALL", "mark", value), 200);
    }

    void transfer(long account, String amount, String time) throws Exception {
        send(account, post("/api/cash/transfers"), body("type", "DEPOSIT", "amount", amount, "occurredAtLocal", time),
                201);
    }

    void option(String action, String symbol, String exp, String strike, String type, String net, String time)
            throws Exception {
        send(1, post("/api/option-trades"), optionBody(action, symbol, exp, strike, type, net, time), 201);
    }

    static Map<String, Object> optionBody(String action, String symbol, String exp, String strike, String type,
                                          String net, String time) {
        return body("symbol", symbol, "expirationDate", exp, "strike", strike, "optionType", type, "action", action,
                "contracts", 1, "netAmount", net, "tradedAtLocal", time);
    }

    static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    JsonNode send(Object account, MockHttpServletRequestBuilder req, Map<String, Object> body, Integer... expected)
            throws Exception {
        req.header("X-Account-Id", account.toString());
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        MvcResult r = mvc.perform(req).andReturn();
        String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(expected).as(raw).contains(r.getResponse().getStatus());
        return raw.isEmpty() ? null : json.readTree(raw);
    }

    JsonNode history(Object account, String query) throws Exception {
        return send(account, get(URL + query), null, 200);
    }

    JsonNode point(Object account, String date) throws Exception {
        for (JsonNode p : history(account, "").get("points")) {
            if (p.get("date").asText().equals(date)) {
                return p;
            }
        }
        return null;
    }

    static String row(JsonNode p) {
        return p.get("date").asText() + " " + p.get("status").asText() + " " + p.get("totalValue").asText() + " "
                + p.get("cash").asText() + " " + p.get("stockMarketValue").asText() + " "
                + p.get("optionMarketValue").asText() + " " + p.get("netInvested").asText() + " "
                + p.get("cumulativePnl").asText();
    }

    static List<String> rows(JsonNode h) {
        List<String> out = new ArrayList<>();
        h.get("points").forEach(p -> out.add(row(p)));
        return out;
    }

    static List<String> messages(JsonNode point) {
        List<String> out = new ArrayList<>();
        point.get("reasons").forEach(r -> out.add(r.get("message").asText()));
        return out;
    }
}
