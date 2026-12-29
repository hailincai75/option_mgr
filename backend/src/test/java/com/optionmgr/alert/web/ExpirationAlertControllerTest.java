package com.optionmgr.alert.web;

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

/** FEAT-065 acceptance criteria (backend) through the HTTP API: scenario D. Fictional tickers, in-memory quotes. */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
class ExpirationAlertControllerTest {

    static final String URL = "/api/expiration-alerts";
    static final String N1 = "ZEXA 2026-12-31 50 P";
    static final String N2 = "ZEXA 2026-12-31 48.5 C";
    static final String N3 = "QRTV 2027-01-04 30 P";
    static final String N4 = "QRTV 2026-12-31 32 C";
    static final String N5 = "ZEXA 2027-01-05 47 P";
    static final String N6 = "IXQZ 2026-12-24 20 P";
    static final String N7 = "ZEXA 2026-12-28 45 P";
    static final String N8 = "QRTV 2027-01-15 35 P";

    static final class MovableClock extends Clock {
        volatile Instant now = Instant.parse("2026-12-28T16:05:00Z");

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
        MovableClock alertTestClock() {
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

    long b;

    @BeforeEach
    void setUp() {
        clean();
        jdbc.update("INSERT INTO market_holiday (holiday_date, event_name, trading_hour, fetched_at) VALUES "
                + "(DATE '2026-12-24', 'Christmas', '09:30-13:00', CURRENT_TIMESTAMP), "
                + "(DATE '2026-12-25', 'Christmas', NULL, CURRENT_TIMESTAMP)");
        at("2026-12-28T11:05:00");
    }

    @AfterEach
    void clean() {
        for (String sql : List.of("audit_record_object", "audit_record", "stock_sell_lot",
                "option_contract_adjustment", "option_close_lot", "stock_trade WHERE split_trade_id IS NOT NULL",
                "option_trade WHERE carried_from_trade_id IS NOT NULL", "stock_trade", "option_trade",
                "cash_ledger_entry", "cash_transfer", "cash_account WHERE id <> 1", "account WHERE id <> 1",
                "underlying_quote", "option_quote", "underlying_quote_close", "option_quote_close", "market_holiday",
                "adhoc_closure")) {
            jdbc.update("DELETE FROM " + sql);
        }
        jdbc.update("UPDATE market_data_status SET last_attempt_at = NULL, last_success_at = NULL, "
                + "last_refresh_at = NULL");
        fake.reset();
    }

    // ---------------------------------------------------------------- scenario D

    void accountA() throws Exception {
        deposit(1, "30000.00");
        stock(1, "ZEXA", 100);
        open(1, "STO 1 ZEXA 2026-12-31 50P");
        open(1, "STO 1 ZEXA 2026-12-31 48.5C");
        open(1, "STO 2 QRTV 2027-01-04 30P");
        open(1, "BTO 1 QRTV 2026-12-31 32C");
        open(1, "STO 1 ZEXA 2027-01-05 47P");
        open(1, "STO 1 IXQZ 2026-12-24 20P");
        open(1, "STO 1 QRTV 2027-01-15 35P");
    }

    void accountB() throws Exception {
        b = account("测试乙");
        deposit(b, "10000.00");
        open(b, "STO 1 ZEXA 2026-12-28 45P");
    }

    void scenarioD() throws Exception {
        accountA();
        quotes("2026-12-28 10:45:00", "ZEXA", "48.00", "QRTV", "33.00");
    }

    // ---------------------------------------------------------------- acceptance

    @Test
    void ac1_ac2_groupsAndRows() throws Exception {
        scenarioD();
        JsonNode r = alerts(1);
        assertGroups(r, List.of(N6, N2, N1, N8), List.of(N4, N3), null);
        assertThat(r.get("asOf").asText()).isEqualTo("2026-12-28T16:05:00Z");
        assertThat(r.get("asOfLocal").asText()).isEqualTo("2026-12-28T11:05:00");
        assertThat(r.get("asOfDate").asText()).isEqualTo("2026-12-28");
        assertThat(r.at("/unjudged/total").asInt()).isZero();
        JsonNode dash = send(1, get("/api/dashboard"), null, 200);
        assertThat(dash.toString()).contains("\"expiringWithin7DaysCount\":4").contains("\"expiredUnprocessedCount\":1");

        assertThat(line(r, N1)).isEqualTo("3 天后到期（3 个交易日） | 价内 2.00（4.00%） | ZEXA 48.00（12-28 10:45） | "
                + "若被指派：付 5,000.00，买入 100 股 | [] | [IN_THE_MONEY] | 7");
        assertThat(line(r, N2)).isEqualTo("3 天后到期（3 个交易日） | 价外 0.50（1.03%） | ZEXA 48.00（12-28 10:45） | "
                + "若被指派：交出 100 股 | [接近行权价] | [NEAR_STRIKE] | 7");
        assertThat(line(r, N3)).isEqualTo("7 天后到期（4 个交易日） | 价外 3.00（10.00%） | QRTV 33.00（12-28 10:45） | "
                + "若被指派：付 6,000.00，买入 200 股 | [] | [] | 7");
        assertThat(line(r, N4)).isEqualTo("3 天后到期（3 个交易日） | 价内 1.00（3.13%） | QRTV 33.00（12-28 10:45） | "
                + "若行权：付 3,200.00，买入 100 股 | [] | [] | 7");
        assertThat(line(r, N8)).isEqualTo("18 天后到期（13 个交易日） | 价内 2.00（5.71%） | QRTV 33.00（12-28 10:45） | "
                + "若被指派：付 3,500.00，买入 100 股 | [] | [IN_THE_MONEY] | null");
        assertThat(line(r, N6)).isEqualTo("已过期 4 天，待处理 | null | null | null | [] | [EXPIRED] | expired");

        JsonNode n1 = row(r, N1);
        assertThat(n1.get("group").asText()).isEqualTo("ATTENTION");
        assertThat(n1.get("moneyness").asText()).isEqualTo("ITM");
        assertThat(n1.get("difference").asText()).isEqualTo("2.00");
        assertThat(n1.get("differencePercent").asText()).isEqualTo("4.00");
        assertThat(n1.get("differenceBasis").asText()).isEqualTo("PER_SHARE");
        assertThat(n1.at("/settlement/cashToPay").asText()).isEqualTo("5000.00");
        assertThat(n1.at("/settlement/stockSide").asText()).isEqualTo("BUY");
        assertThat(n1.at("/quote/source").asText()).isEqualTo("CBOE");
        assertThat(n1.at("/quote/quoteTime").asText()).isEqualTo("2026-12-28T15:45:00Z");
        assertThat(n1.at("/quote/quoteTimeLocal").asText()).isEqualTo("2026-12-28T10:45:00");
        assertThat(n1.get("coveredShares").isNull()).isTrue();
        JsonNode n2 = row(r, N2);
        assertThat(n2.get("coveredShares").asLong()).isEqualTo(100);
        assertThat(n2.get("uncoveredContracts").asInt()).isZero();
        assertThat(n2.at("/settlement/cashToPay").isNull()).isTrue();
        assertThat(row(r, N4).at("/settlement/note").asText()).isEqualTo("到期时价内通常会被自动行权");
        assertThat(row(r, N4).get("group").asText()).isEqualTo("UPCOMING");
        assertThat(row(r, N8).get("far").asBoolean()).isTrue();
        assertThat(row(r, N6).get("dte").asInt()).isEqualTo(-4);
        assertThat(row(r, N6).get("daysPastExpiration").asInt()).isEqualTo(4);
        assertThat(row(r, N6).get("remainingTradingDays").isNull()).isTrue();
        // contract fields are those of the position row
        for (JsonNode p : send(1, get("/api/option-positions"), null, 200).get("positions")) {
            if (!p.get("contractLabel").asText().equals(N5)) {
                JsonNode a = row(r, p.get("contractLabel").asText());
                for (String f : List.of("accountId", "accountName", "symbol", "expirationDate", "strike", "optionType",
                        "direction", "contracts", "multiplier", "dte", "remainingTradingDays", "adjusted",
                        "deliverableSymbol", "deliverableSharesPerContract", "expiresOnAdhocClosure")) {
                    assertThat(a.get(f)).as(f).isEqualTo(p.get(f));
                }
            }
        }
    }

    @Test
    void ac3_fivePercentLimit() throws Exception {
        scenarioD();
        quotes("2026-12-28 10:45:00", "ZEXA", "48.00", "QRTV", "31.50");
        assertGroups(alerts(1), List.of(N6, N2, N1, N3, N8), List.of(N4), null);
        assertThat(row(alerts(1), N3).get("moneynessLabel").asText()).isEqualTo("价外 1.50（5.00%）");
        quotes("2026-12-28 10:45:00", "ZEXA", "48.00", "QRTV", "31.51");
        assertGroups(alerts(1), List.of(N6, N2, N1, N8), List.of(N4, N3), null);
        assertThat(row(alerts(1), N3).get("moneynessLabel").asText()).isEqualTo("价外 1.51（5.03%）");
        quotes("2026-12-28 10:45:00", "ZEXA", "48.50", "QRTV", "33.00");
        assertGroups(alerts(1), List.of(N6, N2, N1, N8), List.of(N4, N3), null);
        assertThat(row(alerts(1), N2).get("moneyness").asText()).isEqualTo("ATM");
        assertThat(row(alerts(1), N2).get("moneynessLabel").asText()).isEqualTo("平值");
        assertThat(row(alerts(1), N2).get("difference").asText()).isEqualTo("0.00");
    }

    @Test
    void ac4_farInTheMoney() throws Exception {
        scenarioD();
        quotes("2026-12-28 10:45:00", "ZEXA", "48.00", "QRTV", "35.00");
        assertGroups(alerts(1), List.of(N6, N2, N1), List.of(N4, N3), null);
        quotes("2026-12-28 10:45:00", "ZEXA", "47.00", "QRTV", "33.00");
        assertGroups(alerts(1), List.of(N6, N2, N1, N8), List.of(N4, N3), null);
        quotes("2026-12-28 10:45:00", "ZEXA", "46.99", "QRTV", "33.00");
        assertGroups(alerts(1), List.of(N6, N2, N1, N5, N8), List.of(N4, N3), null);
        assertThat(row(alerts(1), N5).get("moneynessLabel").asText()).isEqualTo("价内 0.01（0.02%）");
    }

    @Test
    void ac5_staleQuotes() throws Exception {
        scenarioD();
        at("2026-12-28T14:00:00");
        JsonNode r = alerts(1);
        assertGroups(r, List.of(N6, N2, N1, N3, N8), List.of(N4), "另有 1 个较远到期的空头未判断价内 / 价外：报价已过期 1 个");
        for (String n : List.of(N1, N2, N3, N4, N8)) {
            assertThat(row(r, n).at("/quote/stale").asBoolean()).as(n).isTrue();
            assertThat(row(r, n).at("/quote/label").asText()).contains("12-28 10:45");
            assertThat(row(r, n).get("tags").toString()).contains("报价已过期");
        }
        at("2026-12-29T08:00:00");
        r = alerts(1);
        assertGroups(r, List.of(N6, N2, N1, N3, N5, N8), List.of(N4), null);
        assertThat(row(r, N5).get("dte").asInt()).isEqualTo(7);
        quotes("2026-12-28 16:00:00", "ZEXA", "48.00", "QRTV", "33.00");
        r = alerts(1);
        assertGroups(r, List.of(N6, N2, N1, N5, N8), List.of(N4, N3), null);
        assertThat(row(r, N5).get("moneynessLabel").asText()).isEqualTo("价外 1.00（2.13%）");
        assertThat(r.toString()).doesNotContain("QUOTE_STALE").doesNotContain("\"stale\":true");
    }

    @Test
    void ac6_noQuote_thenManualPrice() throws Exception {
        scenarioD();
        open(1, "STO 1 WOLV 2026-12-31 10P");
        open(1, "STO 1 WOLV 2027-01-15 10P");
        String w1 = "WOLV 2026-12-31 10 P";
        String w2 = "WOLV 2027-01-15 10 P";
        JsonNode r = alerts(1);
        assertGroups(r, List.of(N6, w1, N2, N1, N8), List.of(N4, N3),
                "另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个");
        assertThat(line(r, w1)).isEqualTo("3 天后到期（3 个交易日） | 没有标的报价，无法判断价内 / 价外 | null | "
                + "若被指派：付 1,000.00，买入 100 股 | [] | [NO_QUOTE] | 7");
        assertThat(row(r, w1).get("moneyness").isNull()).isTrue();
        send(1, put("/api/market-data/overrides/underlyings/WOLV"), body("price", "9.00"), 200);
        r = alerts(1);
        assertGroups(r, List.of(N6, w1, N2, N1, N8, w2), List.of(N4, N3), null);
        for (String w : List.of(w1, w2)) {
            assertThat(row(r, w).get("moneynessLabel").asText()).isEqualTo("价内 1.00（10.00%）");
            assertThat(row(r, w).at("/quote/source").asText()).isEqualTo("MANUAL");
            assertThat(row(r, w).at("/quote/label").asText()).isEqualTo("WOLV 9.00（手动，12-28 11:05）");
        }
    }

    @Test
    void ac7_expirationDay() throws Exception {
        accountB();
        quotes("2026-12-28 10:45:00", "ZEXA", "48.00");
        JsonNode r = alerts(b);
        assertGroups(r, List.of(N7), List.of(), null);
        assertThat(line(r, N7)).isEqualTo("今天到期 | 价外 3.00（6.67%） | ZEXA 48.00（12-28 10:45） | "
                + "若被指派：付 4,500.00，买入 100 股 | [] | [EXPIRES_TODAY] | today");
        at("2026-12-28T16:30:00");
        assertThat(row(alerts(b), N7).get("statusLabel").asText()).isEqualTo("到期待确认");
        at("2026-12-28T17:30:00");
        assertThat(row(alerts(b), N7).get("statusLabel").asText()).isEqualTo("今天到期，待处理");
        at("2026-12-29T09:00:00");
        assertThat(row(alerts(b), N7).get("statusLabel").asText()).isEqualTo("已过期 1 天，待处理");
    }

    @Test
    void ac7_earlyClose() throws Exception {
        at("2026-12-24T10:05:00");
        deposit(1, "30000.00");
        open(1, "STO 1 IXQZ 2026-12-24 20P");
        quotes("2026-12-24 09:50:00", "IXQZ", "22.00");
        JsonNode r = alerts(1);
        assertThat(line(r, N6)).isEqualTo("今天到期 | 价外 2.00（10.00%） | IXQZ 22.00（12-24 09:50） | "
                + "若被指派：付 2,000.00，买入 100 股 | [今天 13:00 提前收盘] | [EXPIRES_TODAY] | today");
        assertThat(row(r, N6).get("earlyCloseTime").asText()).isEqualTo("13:00");
        at("2026-12-24T15:00:00");
        quotes("2026-12-24 13:00:00", "IXQZ", "22.00");
        r = alerts(1);
        assertThat(row(r, N6).at("/quote/stale").asBoolean()).isFalse();
        assertThat(row(r, N6).get("statusLabel").asText()).isEqualTo("今天到期");
    }

    @Test
    void ac8_adjustedContracts() throws Exception {
        long c = account("测试丙");
        deposit(c, "10000.00");
        stock(c, "ZEXA", 200);
        open(c, "STO 1 ZEXA 2026-12-31 5C");
        open(c, "STO 1 ZEXA 2027-01-15 5C");
        open(c, "STO 1 ZEXA 2027-01-15 5P");
        Map<String, Object> split = body("symbol", "ZEXA", "effectiveDate", "2026-12-07", "ratioOld", 8, "ratioNew", 1);
        split.put("optionAdjustments", List.of(adjustment("2026-12-31", "CALL"), adjustment("2027-01-15", "CALL"),
                adjustment("2027-01-15", "PUT")));
        send(c, post("/api/stock-splits"), split, 201);
        String x1 = "ZEXA1 2026-12-31 5 C";
        String x2 = "ZEXA1 2027-01-15 5 C";
        String x3 = "ZEXA1 2027-01-15 5 P";

        quotes("2026-12-28 10:45:00", "ZEXA", "39.00");
        JsonNode r = alerts(c);
        assertGroups(r, List.of(x1), List.of(), "另有 2 个较远到期的空头未判断价内 / 价外：交割现金未定 2 个");
        assertThat(r.at("/unjudged/cashPendingCount").asInt()).isEqualTo(2);
        assertThat(line(r, x1)).isEqualTo("3 天后到期（3 个交易日） | 每张价外 32.00（6.40%） | ZEXA 39.00（12-28 10:45） | "
                + "若被指派：交出 12 股 | [按交割物, 交割现金未定] | [DELIVERABLE_CASH_PENDING] | 7");
        assertThat(row(r, x1).get("differenceBasis").asText()).isEqualTo("PER_CONTRACT");
        assertThat(row(r, x1).get("coveredShares").asLong()).isEqualTo(12);
        assertThat(row(r, x1).get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金）");
        assertThat(row(r, x1).get("deliverableCashPerContract").isNull()).isTrue();

        quotes("2026-12-28 10:45:00", "ZEXA", "42.00");
        r = alerts(c);
        assertGroups(r, List.of(x1, x2), List.of(), "另有 1 个较远到期的空头未判断价内 / 价外：交割现金未定 1 个");
        for (String x : List.of(x1, x2)) {
            assertThat(row(r, x).get("moneynessLabel").asText()).isEqualTo("每张价内 4.00（0.80%）");
        }

        quotes("2026-12-28 10:45:00", "ZEXA", "39.00");
        for (String[] k : new String[][] {{"2026-12-31", "CALL"}, {"2027-01-15", "CALL"}, {"2027-01-15", "PUT"}}) {
            send(c, put("/api/adjusted-contracts/deliverable-cash"), body("symbol", "ZEXA1", "expirationDate", k[0],
                    "strike", "5", "optionType", k[1], "deliverableCashPerContract", "5.00"), 200);
        }
        r = alerts(c);
        assertGroups(r, List.of(x3), List.of(x1), null);
        assertThat(row(r, x1).get("moneynessLabel").asText()).isEqualTo("每张价外 27.00（5.40%）");
        assertThat(line(r, x3)).isEqualTo("18 天后到期（13 个交易日） | 每张价内 27.00（5.40%） | ZEXA 39.00（12-28 10:45） | "
                + "若被指派：付 500.00，买入 12 股 | [按交割物] | [IN_THE_MONEY] | null");
        assertThat(row(r, x3).get("deliverableCashPerContract").asText()).isEqualTo("5.00");
    }

    @Test
    void ac9_disappearsAndReturns() throws Exception {
        scenarioD();
        long id = send(1, post("/api/option-trades/expirations"), body("symbol", "IXQZ", "expirationDate",
                "2026-12-24", "strike", "20", "optionType", "PUT", "contracts", 1), 201).get("id").asLong();
        assertGroups(alerts(1), List.of(N2, N1, N8), List.of(N4, N3), null);
        send(1, delete("/api/option-trades/" + id), null, 204);
        assertGroups(alerts(1), List.of(N6, N2, N1, N8), List.of(N4, N3), null);
    }

    @Test
    void ac10_allAccounts_empty_errors() throws Exception {
        scenarioD();
        accountB();
        long empty = account("测试空");
        JsonNode all = alerts("ALL");
        assertGroups(all, List.of(N6, N7, N2, N1, N8), List.of(N4, N3), null);
        assertThat(row(all, N7)).isEqualTo(row(alerts(b), N7));
        assertThat(row(all, N7).get("accountName").asText()).isEqualTo("测试乙");
        assertThat(row(all, N1)).isEqualTo(row(alerts(1), N1));
        JsonNode none = alerts(empty);
        assertGroups(none, List.of(), List.of(), null);

        // the same contract in two accounts: two rows, by account id
        open(b, "STO 1 ZEXA 2026-12-31 50P");
        List<Long> owners = new ArrayList<>();
        alerts("all").get("attention").forEach(x -> {
            if (x.get("contractLabel").asText().equals(N1)) {
                owners.add(x.get("accountId").asLong());
            }
        });
        assertThat(owners).containsExactly(1L, b);

        assertThat(send("999999", get(URL), null, 404).get("code").asText()).isEqualTo("ACCOUNT_NOT_FOUND");
        assertThat(send("x", get(URL), null, 400).get("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(send(" ", get(URL), null, 400).get("code").asText()).isEqualTo("ACCOUNT_REQUIRED");
        assertThat(send(1, post(URL), null, 405).get("code").asText()).isEqualTo("METHOD_NOT_ALLOWED");
    }

    @Test
    void adhocClosure_isTaggedEvenWhenExpired() throws Exception {
        scenarioD();
        jdbc.update("INSERT INTO adhoc_closure (closure_date, event_name, status, detected_on) VALUES "
                + "(DATE '2026-12-24', '测试临时休市', 'ACTIVE', DATE '2026-12-23')");
        JsonNode n6 = row(alerts(1), N6);
        assertThat(n6.get("tags").toString()).isEqualTo("[{\"code\":\"ADHOC_CLOSURE\",\"label\":\"临时休市\"}]");
        assertThat(n6.get("adhocClosureEventName").asText()).isEqualTo("测试临时休市");
    }

    // ---------------------------------------------------------------- helpers

    JsonNode alerts(Object account) throws Exception {
        return send(account, get(URL), null, 200);
    }

    static void assertGroups(JsonNode r, List<String> attention, List<String> upcoming, String unjudged) {
        assertThat(labels(r.get("attention"))).isEqualTo(attention);
        assertThat(labels(r.get("upcoming"))).isEqualTo(upcoming);
        assertThat(r.get("attentionCount").asInt()).isEqualTo(attention.size());
        assertThat(r.get("upcomingCount").asInt()).isEqualTo(upcoming.size());
        assertThat(r.get("totalCount").asInt()).isEqualTo(attention.size() + upcoming.size());
        assertThat(r.at("/unjudged/label").textValue()).isEqualTo(unjudged);
    }

    static List<String> labels(JsonNode rows) {
        List<String> out = new ArrayList<>();
        rows.forEach(x -> out.add(x.get("contractLabel").asText()));
        return out;
    }

    static JsonNode row(JsonNode r, String contract) {
        for (String g : List.of("attention", "upcoming")) {
            for (JsonNode x : r.get(g)) {
                if (x.get("contractLabel").asText().equals(contract)) {
                    return x;
                }
            }
        }
        throw new AssertionError("no row " + contract);
    }

    /** status | moneyness | quote | settlement | tags | reasons | link filter. */
    static String line(JsonNode r, String contract) {
        JsonNode x = row(r, contract);
        List<String> tags = new ArrayList<>();
        x.get("tags").forEach(t -> tags.add(t.get("label").asText()));
        List<String> reasons = new ArrayList<>();
        x.get("reasons").forEach(t -> reasons.add(t.get("code").asText()));
        return String.join(" | ", x.get("statusLabel").asText(), x.get("moneynessLabel").asText(),
                String.valueOf(x.at("/quote/label").textValue()), String.valueOf(x.at("/settlement/label").textValue()),
                tags.toString(), reasons.toString(), x.get("expiryFilter").asText());
    }

    /** One refresh with these fake CBOE prices (symbol, price, ...), quoted at {@code time} New York. */
    void quotes(String time, String... symbolPrice) throws Exception {
        Map<String, Reply> cboe = new HashMap<>();
        for (int i = 0; i < symbolPrice.length; i += 2) {
            cboe.put(symbolPrice[i], Reply.of(200, "{\"timestamp\":\"" + time + "\",\"data\":{\"symbol\":\""
                    + symbolPrice[i] + "\",\"current_price\":" + symbolPrice[i + 1]
                    + ",\"bid\":0,\"ask\":0,\"prev_day_close\":50.00,\"options\":[]}}"));
        }
        fake.configure(new InMemoryQuoteTransport.Sources(true, cboe, Map.of()));
        jdbc.update("UPDATE market_data_status SET last_refresh_at = NULL");
        assertThat(send(1, post("/api/market-data/refresh"), null, 200).get("performed").asBoolean()).isTrue();
    }

    long account(String name) throws Exception {
        return send(1, post("/api/accounts"), body("name", name), 201).get("id").asLong();
    }

    void deposit(long account, String amount) throws Exception {
        send(account, post("/api/cash/transfers"), body("type", "DEPOSIT", "amount", amount, "occurredAtLocal",
                "2026-10-01T09:00"), 201);
    }

    void stock(long account, String symbol, int shares) throws Exception {
        send(account, post("/api/stock-trades"), body("type", "TRANSFER_IN", "symbol", symbol, "shares", shares,
                "amount", "1000.00", "tradeDate", "2026-10-01"), 201);
    }

    /** "STO 1 ZEXA 2026-12-31 50P", traded 2026-12-01 10:00. */
    void open(long account, String trade) throws Exception {
        String[] t = trade.split(" ");
        int end = t[4].length() - 1;
        send(account, post("/api/option-trades"), body("action", t[0], "contracts", Integer.parseInt(t[1]), "symbol",
                t[2], "expirationDate", t[3], "strike", t[4].substring(0, end), "optionType",
                t[4].charAt(end) == 'C' ? "CALL" : "PUT", "netAmount", "50.00", "tradedAtLocal", "2026-12-01T10:00"),
                201);
    }

    static Map<String, Object> adjustment(String expiration, String type) {
        return body("expirationDate", expiration, "strike", "5", "optionType", type, "newSymbol", "ZEXA1");
    }

    void at(String nyLocal) {
        clock.now = MarketTime.toInstant(LocalDateTime.parse(nyLocal));
    }

    static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    JsonNode send(Object account, MockHttpServletRequestBuilder req, Object body, int status) throws Exception {
        req.header("X-Account-Id", String.valueOf(account));
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        MvcResult r = mvc.perform(req).andReturn();
        String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(raw).isEqualTo(status);
        return raw.isEmpty() ? null : json.readTree(raw);
    }
}
