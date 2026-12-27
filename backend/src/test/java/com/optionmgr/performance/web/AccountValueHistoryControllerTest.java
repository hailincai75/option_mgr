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
        assertError("?range=CUSTOM&startDate=2026-12-17", "VALIDATION_ERROR", "endDate");
        assertError("?startDate=2026-12-17", "VALIDATION_ERROR", "range");
        assertThat(mvc.perform(get(URL)).andReturn().getResponse().getStatus()).isEqualTo(400);
        assertThat(send("999", get(URL), null, 404).get("code").asText()).isEqualTo("ACCOUNT_NOT_FOUND");
    }

    void assertError(String query, String code, String field) throws Exception {
        JsonNode e = send(1, get(URL + query), null, 400);
        assertThat(e.get("code").asText()).isEqualTo(code);
        assertThat(e.at("/details/0/field").asText()).isEqualTo(field);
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
