package com.optionmgr.statistics.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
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
 * FEAT-031 acceptance criteria (backend part), scenario S. "Now" = 2026-11-24 10:00 New York (15:00Z). All tickers
 * are fictional.
 */
@SpringBootTest
@AutoConfigureMockMvc
class StatisticsControllerTest {

    static final Instant NOW = Instant.parse("2026-11-24T15:00:00Z");
    static final String STATS = "/api/statistics";
    static final String WEEKS = "/api/statistics/expiration-weeks";

    static final class FixedClock extends Clock {
        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(NOW, zone);
        }

        @Override
        public Instant instant() {
            return NOW;
        }
    }

    @TestConfiguration
    static class ClockConfig {
        @Bean
        @Primary
        FixedClock statisticsTestClock() {
            return new FixedClock();
        }
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    private String account = "1";
    private long t5ExpiryId;

    @BeforeEach
    void setUp() {
        cleanUp();
        account = "1";
    }

    @AfterEach
    void tearDown() {
        cleanUp();
    }

    void cleanUp() {
        jdbc.update("DELETE FROM expiration_adjustment");
        jdbc.update("DELETE FROM audit_record_object");
        jdbc.update("DELETE FROM audit_record");
        jdbc.update("DELETE FROM stock_trade");
        jdbc.update("DELETE FROM option_close_lot");
        jdbc.update("DELETE FROM option_trade");
        jdbc.update("DELETE FROM cash_ledger_entry");
        jdbc.update("DELETE FROM cash_transfer");
        jdbc.update("DELETE FROM cash_account WHERE id <> 1");
        jdbc.update("DELETE FROM account WHERE id <> 1");
        jdbc.execute("ALTER TABLE account ALTER COLUMN id RESTART WITH 2");
    }

    // ---------------------------------------------------------------- helpers

    private JsonNode call(MockHttpServletRequestBuilder req, int expectedStatus) throws Exception {
        MvcResult r = mvc.perform(req.header("X-Account-Id", account)).andReturn();
        String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(raw).isEqualTo(expectedStatus);
        return raw.isEmpty() ? null : json.readTree(raw);
    }

    private JsonNode send(MockHttpServletRequestBuilder req, ObjectNode body, int expectedStatus) throws Exception {
        return call(req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body)), expectedStatus);
    }

    private JsonNode getJson(String url) throws Exception {
        return call(get(URI.create(url)), 200);
    }

    private JsonNode stats(String query) throws Exception {
        return getJson(STATS + (query.isEmpty() ? "" : "?" + query));
    }

    private void deposit(String amount, String nyTime) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("type", "DEPOSIT");
        n.put("amount", amount);
        n.put("occurredAtLocal", nyTime);
        send(post("/api/cash/transfers"), n, 201);
    }

    private ObjectNode contract(String symbol, String exp, String strike, String type) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        return n;
    }

    private long trade(String action, String symbol, String exp, String strike, String type, int contracts,
                       String net, String nyTime) throws Exception {
        ObjectNode n = contract(symbol, exp, strike, type);
        n.put("action", action);
        n.put("contracts", contracts);
        if (action.endsWith("O")) {
            n.put("multiplier", 100);
        }
        n.put("netAmount", net);
        n.put("tradedAtLocal", nyTime);
        String url = action.endsWith("C") ? "/api/option-trades/closes" : "/api/option-trades";
        return send(post(url), n, 201).get("id").asLong();
    }

    private long expire(String symbol, String exp, String strike, String type, int contracts) throws Exception {
        ObjectNode n = contract(symbol, exp, strike, type);
        n.put("contracts", contracts);
        return send(post("/api/option-trades/expirations"), n, 201).get("id").asLong();
    }

    private void assign(String symbol, String exp, String strike, String type, int contracts, String date)
            throws Exception {
        ObjectNode n = contract(symbol, exp, strike, type);
        n.put("contracts", contracts);
        n.put("assignmentDate", date);
        n.put("assignmentFee", "0.00");
        send(post("/api/option-trades/assignments"), n, 201);
    }

    private void newAccount(String name) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("name", name);
        account = String.valueOf(send(post("/api/accounts"), n, 201).get("id").asLong());
    }

    private void scenarioS() throws Exception {
        deposit("50000.00", "2026-08-03T10:00");
        trade("STO", "IXQZ", "2026-09-18", "20", "PUT", 1, "120.00", "2026-09-02T10:00");      // T1
        trade("BTC", "IXQZ", "2026-09-18", "20", "PUT", 1, "40.00", "2026-09-10T10:00");       // T2
        trade("BTO", "QRTL", "2026-10-16", "50", "CALL", 2, "300.00", "2026-09-15T10:00");     // T3
        trade("STC", "QRTL", "2026-10-16", "50", "CALL", 2, "180.00", "2026-10-05T10:00");     // T4
        trade("STO", "ZVNX", "2026-10-16", "30", "PUT", 1, "90.00", "2026-10-01T10:00");       // T5
        trade("STO", "IXQZ", "2026-10-16", "18", "PUT", 1, "75.00", "2026-10-02T10:00");       // T6
        t5ExpiryId = expire("ZVNX", "2026-10-16", "30", "PUT", 1);
        assign("IXQZ", "2026-10-16", "18", "PUT", 1, "2026-10-16");
        trade("STO", "IXQZ", "2026-11-20", "19", "CALL", 1, "60.00", "2026-11-03T10:00");      // T7
        trade("STO", "QRTL", "2026-12-18", "45", "PUT", 1, "150.00", "2026-11-10T10:00");      // T8
        trade("STO", "ZVNX", "2027-01-15", "25", "PUT", 2, "200.00", "2026-11-12T10:00");      // T9
        trade("BTO", "IXQZ", "2026-12-18", "22", "CALL", 1, "50.00", "2026-11-13T10:00");      // T10
        assign("IXQZ", "2026-11-20", "19", "CALL", 1, "2026-11-20");
    }

    private static List<String> realizedMonths(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("monthlyRealized").get("months").forEach(m -> out.add(m.get("month").asText() + " "
                + m.get("closedCount").asInt() + " " + m.get("realizedPnl").asText() + " "
                + m.get("cumulativeRealizedPnl").asText()));
        return out;
    }

    private static List<String> premiumMonths(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("monthlyPremium").get("months").forEach(m -> out.add(m.get("month").asText() + " "
                + m.get("tradeCount").asInt() + " " + m.get("received").asText() + " " + m.get("paid").asText()
                + " " + m.get("net").asText()));
        return out;
    }

    private static String part(JsonNode p) {
        return p.get("closedCount").asInt() + " " + p.get("realizedPnl").asText();
    }

    private static List<String> symbols(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("bySymbol").forEach(g -> out.add(g.get("symbol").asText() + " " + part(g) + " | "
                + part(g.get("option")) + " | " + part(g.get("stock"))));
        return out;
    }

    private static List<String> bins(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("winLoss").get("histogram").get("bins").forEach(b -> out.add(b.get("lower").asText() + ".."
                + b.get("upper").asText() + "=" + b.get("count").asInt()));
        return out;
    }

    private static List<String> endings(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("endings").get("byType").forEach(t -> out.add(t.get("type").asText() + " " + t.get("contracts").asInt()
                + " " + t.get("count").asInt() + " " + (t.get("percent").isNull() ? "null" : t.get("percent").asText())));
        return out;
    }

    private static List<String> weeks(JsonNode w) {
        List<String> out = new ArrayList<>();
        w.get("weeks").forEach(k -> out.add(k.get("weekStart").asText() + "~" + k.get("weekEnd").asText() + " "
                + k.get("positionCount").asInt() + " " + k.get("contracts").asInt() + " " + k.get("frozen").asText()));
        return out;
    }

    private static String text(JsonNode n) {
        return n.isNull() ? "null" : n.asText();
    }

    private JsonNode error(String url, int status, String code) throws Exception {
        JsonNode err = call(get(URI.create(url)), status);
        assertThat(err.get("code").asText()).isEqualTo(code);
        return err;
    }

    private static List<String> details(JsonNode err) {
        List<String> out = new ArrayList<>();
        err.get("details").forEach(d -> out.add(d.get("field").asText() + ": " + d.get("message").asText()));
        return out;
    }

    // ---------------------------------------------------------------- AC 1 - 5 (range ALL)

    @Test
    void ac1to5_allRangeOfScenarioS() throws Exception {
        scenarioS();
        JsonNode s = stats("range=ALL");
        assertThat(s.get("range").asText()).isEqualTo("ALL");
        assertThat(s.get("startDate").asText()).isEqualTo("2026-09-01");
        assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
        assertThat(s.get("asOfDate").asText()).isEqualTo("2026-11-24");

        // AC 1: chart A = P&L summary of all time
        JsonNode a = s.get("monthlyRealized");
        assertThat(a.get("closedCount").asInt()).isEqualTo(6);
        assertThat(a.get("realizedPnlTotal").asText()).isEqualTo("285.00");
        assertThat(realizedMonths(s)).containsExactly("2026-09 1 80.00 80.00", "2026-10 3 -30.00 50.00",
                "2026-11 2 235.00 285.00");
        JsonNode summary = getJson("/api/pnl-summary");
        assertThat(summary.get("closedCount").asInt()).isEqualTo(6);
        assertThat(summary.get("realizedPnlTotal").asText()).isEqualTo("285.00");

        // AC 2: chart B
        JsonNode b = s.get("monthlyPremium");
        assertThat(b.get("tradeCount").asInt()).isEqualTo(10);
        assertThat(b.get("received").asText()).isEqualTo("875.00");
        assertThat(b.get("paid").asText()).isEqualTo("390.00");
        assertThat(b.get("net").asText()).isEqualTo("485.00");
        assertThat(premiumMonths(s)).containsExactly("2026-09 3 120.00 340.00 -220.00",
                "2026-10 3 345.00 0.00 345.00", "2026-11 4 410.00 50.00 360.00");

        // AC 3: chart C, highest first; same per-symbol numbers as the P&L summary
        assertThat(symbols(s)).containsExactly("IXQZ 4 315.00 | 3 80.00 | 1 235.00",
                "ZVNX 1 90.00 | 1 90.00 | 0 0.00", "QRTL 1 -120.00 | 1 -120.00 | 0 0.00");
        List<String> summarySymbols = new ArrayList<>();
        summary.get("bySymbol").forEach(g -> summarySymbols.add(g.get("symbol").asText() + " " + part(g) + " | "
                + part(g.get("option")) + " | " + part(g.get("stock"))));
        assertThat(symbols(s)).containsExactlyInAnyOrderElementsOf(summarySymbols);

        // AC 4: chart D
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(4);
        assertThat(d.get("excludedCount").asInt()).isEqualTo(2);
        assertThat(d.get("excluded")).hasSize(1);
        assertThat(d.get("excluded").get(0).get("reason").asText()).isEqualTo("ASSIGNMENT");
        assertThat(d.get("excluded").get(0).get("count").asInt()).isEqualTo(2);
        assertThat(d.get("winCount").asInt()).isEqualTo(3);
        assertThat(d.get("lossCount").asInt()).isEqualTo(1);
        assertThat(d.get("breakevenCount").asInt()).isZero();
        assertThat(d.get("winRatePercent").asText()).isEqualTo("75.0");
        assertThat(d.get("averageWin").asText()).isEqualTo("135.00");
        assertThat(d.get("averageLoss").asText()).isEqualTo("-120.00");
        assertThat(d.get("winLossRatio").asText()).isEqualTo("1.13");
        assertThat(d.get("largestWin").asText()).isEqualTo("235.00");
        assertThat(d.get("largestLoss").asText()).isEqualTo("-120.00");
        assertThat(d.get("histogram").get("binWidth").asText()).isEqualTo("50");
        assertThat(bins(s)).containsExactly("-150..-100=1", "-100..-50=0", "-50..0=0", "0..50=0", "50..100=2",
                "100..150=0", "150..200=0", "200..250=1");

        // AC 5: chart E
        assertThat(s.get("endings").get("totalContracts").asInt()).isEqualTo(6);
        assertThat(s.get("endings").get("totalCount").asInt()).isEqualTo(5);
        assertThat(endings(s)).containsExactly("CLOSE 3 2 50.0", "EXPIRE 1 1 16.7", "ASSIGN 2 2 33.3",
                "EXERCISE 0 0 0.0");
    }

    // ---------------------------------------------------------------- AC 6

    @Test
    void ac6_expirationWeeksEqualPositionsPageAndIgnoreRange() throws Exception {
        scenarioS();
        JsonNode w = getJson(WEEKS);
        assertThat(w.get("asOfDate").asText()).isEqualTo("2026-11-24");
        assertThat(w.get("positionCount").asInt()).isEqualTo(3);
        assertThat(w.get("contracts").asInt()).isEqualTo(4);
        assertThat(w.get("frozenTotal").asText()).isEqualTo("9500.00");
        assertThat(w.get("expiredUnprocessed").isNull()).isTrue();
        assertThat(weeks(w)).containsExactly("2026-12-14~2026-12-20 2 2 4500.00",
                "2027-01-11~2027-01-17 1 2 5000.00");
        JsonNode positions = getJson("/api/option-positions");
        assertThat(w.get("frozenTotal").asText()).isEqualTo(positions.get("frozenTotal").asText());
        assertThat(w.get("positionCount").asInt()).isEqualTo(positions.get("positionCount").asInt());
        // the endpoint has no range: a query string changes nothing
        assertThat(getJson(WEEKS + "?range=ALL")).isEqualTo(w);
    }

    // ---------------------------------------------------------------- AC 7

    @Test
    void ac7_customRange() throws Exception {
        scenarioS();
        JsonNode s = stats("range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31");
        assertThat(s.get("range").asText()).isEqualTo("CUSTOM");
        assertThat(s.get("startDate").asText()).isEqualTo("2026-10-01");
        assertThat(s.get("endDate").asText()).isEqualTo("2026-10-31");
        assertThat(realizedMonths(s)).containsExactly("2026-10 3 -30.00 -30.00");
        assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("-30.00");
        assertThat(premiumMonths(s)).containsExactly("2026-10 3 345.00 0.00 345.00");
        assertThat(s.get("monthlyPremium").get("net").asText()).isEqualTo("345.00");
        assertThat(symbols(s)).containsExactly("ZVNX 1 90.00 | 1 90.00 | 0 0.00", "IXQZ 1 0.00 | 1 0.00 | 0 0.00",
                "QRTL 1 -120.00 | 1 -120.00 | 0 0.00");
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(2);
        assertThat(d.get("excludedCount").asInt()).isEqualTo(1);
        assertThat(d.get("winRatePercent").asText()).isEqualTo("50.0");
        assertThat(d.get("averageWin").asText()).isEqualTo("90.00");
        assertThat(d.get("winLossRatio").asText()).isEqualTo("0.75");
        assertThat(d.get("histogram").get("binWidth").asText()).isEqualTo("50");
        assertThat(bins(s)).containsExactly("-150..-100=1", "-100..-50=0", "-50..0=0", "0..50=0", "50..100=1");
        assertThat(endings(s)).containsExactly("CLOSE 2 1 50.0", "EXPIRE 1 1 25.0", "ASSIGN 1 1 25.0",
                "EXERCISE 0 0 0.0");
        // = P&L summary of the same range
        JsonNode summary = getJson("/api/pnl-summary?startDate=2026-10-01&endDate=2026-10-31");
        assertThat(summary.get("closedCount").asInt()).isEqualTo(3);
        assertThat(summary.get("realizedPnlTotal").asText()).isEqualTo("-30.00");
    }

    @Test
    void ac7_defaultIsLastTwelveMonthsAndThisYear() throws Exception {
        scenarioS();
        JsonNode s = stats("");
        assertThat(s.get("range").asText()).isEqualTo("LAST_12_MONTHS");
        assertThat(s.get("startDate").asText()).isEqualTo("2025-12-01");
        assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
        List<String> months = realizedMonths(s);
        assertThat(months).hasSize(12);
        assertThat(months.subList(0, 9)).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00"));
        assertThat(months.get(0)).startsWith("2025-12 ");
        assertThat(months.get(8)).startsWith("2026-08 ");
        assertThat(months.subList(9, 12)).containsExactly("2026-09 1 80.00 80.00", "2026-10 3 -30.00 50.00",
                "2026-11 2 235.00 285.00");
        assertThat(premiumMonths(s)).hasSize(12);
        // B - E same as ALL
        JsonNode all = stats("range=ALL");
        for (String key : List.of("bySymbol", "winLoss", "endings")) {
            assertThat(s.get(key)).as(key).isEqualTo(all.get(key));
        }
        assertThat(s.get("monthlyPremium").get("net")).isEqualTo(all.get("monthlyPremium").get("net"));
        assertThat(stats("range=LAST_12_MONTHS")).isEqualTo(s);
        assertThat(stats("range=&startDate=&endDate=")).isEqualTo(s);

        JsonNode year = stats("range=THIS_YEAR");
        assertThat(year.get("startDate").asText()).isEqualTo("2026-01-01");
        assertThat(realizedMonths(year)).hasSize(11);
        assertThat(year.get("monthlyRealized").get("months").get(10).get("cumulativeRealizedPnl").asText())
                .isEqualTo("285.00");
    }

    @Test
    void ac7_startAfterEndAndOtherBadParameters() throws Exception {
        JsonNode err = error(STATS + "?range=CUSTOM&startDate=2026-11-07&endDate=2026-11-06", 400,
                "VALIDATION_ERROR");
        assertThat(err.get("message").asText()).isEqualTo("Request validation failed");
        assertThat(err.get("path").asText()).isEqualTo(STATS);
        assertThat(details(err)).containsExactly("endDate: 开始日期不能晚于结束日期");

        assertThat(details(error(STATS + "?range=WEEK", 400, "BAD_REQUEST")))
                .containsExactly("range: 范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM");
        assertThat(details(error(STATS + "?range=all", 400, "BAD_REQUEST")))
                .containsExactly("range: 范围只能是 THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM");
        assertThat(details(error(STATS + "?range=CUSTOM&startDate=2026-02-30&endDate=2026/03/01", 400,
                "BAD_REQUEST"))).containsExactly("endDate: 日期格式不正确（YYYY-MM-DD）",
                "startDate: 日期格式不正确（YYYY-MM-DD）");
        // BAD_REQUEST first, VALIDATION_ERROR not reported with it
        assertThat(details(error(STATS + "?range=CUSTOM&startDate=x", 400, "BAD_REQUEST")))
                .containsExactly("startDate: 日期格式不正确（YYYY-MM-DD）");
        assertThat(details(error(STATS + "?range=CUSTOM", 400, "VALIDATION_ERROR")))
                .containsExactly("endDate: 自定义范围需要结束日期", "startDate: 自定义范围需要开始日期");
        assertThat(details(error(STATS + "?range=CUSTOM&startDate=2026-10-01", 400, "VALIDATION_ERROR")))
                .containsExactly("endDate: 自定义范围需要结束日期");
        assertThat(details(error(STATS + "?range=ALL&startDate=2026-10-01", 400, "VALIDATION_ERROR")))
                .containsExactly("range: 只有自定义范围可以指定开始 / 结束日期");
        assertThat(details(error(STATS + "?endDate=2026-10-01", 400, "VALIDATION_ERROR")))
                .containsExactly("range: 只有自定义范围可以指定开始 / 结束日期");
        // a custom range may end after today and start == end is fine
        assertThat(stats("range=CUSTOM&startDate=2026-11-24&endDate=2027-01-31").get("monthlyRealized")
                .get("months")).hasSize(3);
        assertThat(stats("range=CUSTOM&startDate=2026-09-10&endDate=2026-09-10").get("monthlyRealized")
                .get("closedCount").asInt()).isZero();
    }

    // ---------------------------------------------------------------- AC 8

    @Test
    void ac8_accountsAreIndependentAndAllIsRejected() throws Exception {
        scenarioS();
        JsonNode aAll = stats("range=ALL");
        JsonNode aWeeks = getJson(WEEKS);

        newAccount("账户B");
        deposit("10000.00", "2026-11-02T09:00");
        trade("STO", "IXQZ", "2026-11-20", "15", "PUT", 1, "500.00", "2026-11-02T10:00");
        expire("IXQZ", "2026-11-20", "15", "PUT", 1);
        JsonNode b = stats("");
        List<String> months = realizedMonths(b);
        assertThat(months).hasSize(12);
        assertThat(months.get(11)).isEqualTo("2026-11 1 500.00 500.00");
        assertThat(months.subList(0, 11)).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00"));
        assertThat(symbols(b)).containsExactly("IXQZ 1 500.00 | 1 500.00 | 0 0.00");
        JsonNode bWeeks = getJson(WEEKS);
        assertThat(bWeeks.get("positionCount").asInt()).isZero();
        assertThat(bWeeks.get("weeks")).isEmpty();

        account = "1";
        assertThat(stats("range=ALL")).isEqualTo(aAll);
        assertThat(getJson(WEEKS)).isEqualTo(aWeeks);

        account = "ALL";
        for (String url : List.of(STATS, STATS + "?range=ALL", WEEKS)) {
            JsonNode err = error(url, 400, "ALL_ACCOUNTS_NOT_SUPPORTED");
            assertThat(err.get("message").asText()).isEqualTo("此接口暂不支持全部账户，请选择一个账户");
            assertThat(details(err)).containsExactly("X-Account-Id: 请选择一个账户");
        }
        account = "abc";
        error(STATS, 400, "BAD_REQUEST");
        account = "999";
        error(WEEKS, 404, "ACCOUNT_NOT_FOUND");
        account = "";
        error(STATS, 400, "ACCOUNT_REQUIRED");
    }

    // ---------------------------------------------------------------- AC 9

    @Test
    void ac9_deletingTheExpiryChangesTheNumbers() throws Exception {
        scenarioS();
        call(delete(URI.create("/api/option-trades/" + t5ExpiryId)), 204);
        JsonNode s = stats("range=ALL");
        assertThat(realizedMonths(s)).containsExactly("2026-09 1 80.00 80.00", "2026-10 2 -120.00 -40.00",
                "2026-11 2 235.00 195.00");
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(3);
        assertThat(d.get("winRatePercent").asText()).isEqualTo("66.7");
        assertThat(d.get("averageWin").asText()).isEqualTo("157.50");
        assertThat(endings(s).get(1)).isEqualTo("EXPIRE 0 0 0.0");

        JsonNode w = getJson(WEEKS);
        assertThat(w.get("positionCount").asInt()).isEqualTo(4);
        assertThat(w.get("contracts").asInt()).isEqualTo(5);
        assertThat(w.get("frozenTotal").asText()).isEqualTo("12500.00");
        JsonNode expired = w.get("expiredUnprocessed");
        assertThat(expired.get("positionCount").asInt()).isEqualTo(1);
        assertThat(expired.get("contracts").asInt()).isEqualTo(1);
        assertThat(expired.get("frozen").asText()).isEqualTo("3000.00");
        assertThat(weeks(w)).containsExactly("2026-12-14~2026-12-20 2 2 4500.00",
                "2027-01-11~2027-01-17 1 2 5000.00");
        assertThat(w.get("frozenTotal").asText()).isEqualTo(getJson("/api/option-positions").get("frozenTotal")
                .asText());
    }

    // ---------------------------------------------------------------- AC 10

    @Test
    void ac10_emptyAccount() throws Exception {
        newAccount("新账户");
        deposit("1000.00", "2026-11-02T10:00");
        JsonNode s = stats("");
        assertThat(s.get("monthlyRealized").get("closedCount").asInt()).isZero();
        assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("0.00");
        assertThat(realizedMonths(s)).hasSize(12).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00"));
        assertThat(s.get("monthlyPremium").get("tradeCount").asInt()).isZero();
        assertThat(s.get("monthlyPremium").get("net").asText()).isEqualTo("0.00");
        assertThat(premiumMonths(s)).hasSize(12).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00 0.00"));
        assertThat(s.get("bySymbol")).isEmpty();
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isZero();
        assertThat(d.get("excludedCount").asInt()).isZero();
        assertThat(d.get("excluded")).isEmpty();
        for (String key : List.of("winRatePercent", "averageWin", "averageLoss", "winLossRatio", "largestWin",
                "largestLoss")) {
            assertThat(d.has(key)).as(key).isTrue();
            assertThat(text(d.get(key))).as(key).isEqualTo("null");
        }
        assertThat(text(d.get("histogram").get("binWidth"))).isEqualTo("null");
        assertThat(d.get("histogram").get("bins")).isEmpty();
        assertThat(endings(s)).containsExactly("CLOSE 0 0 null", "EXPIRE 0 0 null", "ASSIGN 0 0 null",
                "EXERCISE 0 0 null");

        JsonNode all = stats("range=ALL");
        assertThat(text(all.get("startDate"))).isEqualTo("null");
        assertThat(all.get("endDate").asText()).isEqualTo("2026-11-24");
        assertThat(all.get("monthlyRealized").get("months")).isEmpty();
        assertThat(all.get("monthlyPremium").get("months")).isEmpty();

        JsonNode w = getJson(WEEKS);
        assertThat(w.get("positionCount").asInt()).isZero();
        assertThat(w.get("contracts").asInt()).isZero();
        assertThat(w.get("frozenTotal").asText()).isEqualTo("0.00");
        assertThat(text(w.get("expiredUnprocessed"))).isEqualTo("null");
        assertThat(w.get("weeks")).isEmpty();
    }
}
