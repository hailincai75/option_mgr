package com.optionmgr.performance.web;

import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.body;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.chain;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.quote;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.rows;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.source;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.service.InMemoryQuoteTransport;
import com.optionmgr.quote.service.InMemoryQuoteTransport.Reply;
import com.optionmgr.quote.service.QuoteFetchService;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** FEAT-067 acceptance criteria 1-10 (backend) through the HTTP API: scenario F. Fictional tickers and accounts. */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
@Import(AccountValueHistoryControllerTest.ClockConfig.class)
class AccountFeeControllerTest {

    static final String TRANSFERS = "/api/cash/transfers";

    @Autowired
    MockMvc mvc;
    @Autowired
    ObjectMapper json;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    AccountValueHistoryControllerTest.MovableClock clock;
    @Autowired
    InMemoryQuoteTransport fake;
    @Autowired
    QuoteFetchService fetches;

    /** Record X. */
    long x;

    @BeforeEach
    void setUp() {
        clean();
        jdbc.update("UPDATE account SET name = '测试甲', name_key = '测试甲' WHERE id = 1");
        at("2026-12-14T10:05:00");
    }

    @AfterEach
    void tearDown() {
        clean();
        jdbc.update("UPDATE account SET name = '默认账户', name_key = '默认账户' WHERE id = 1");
    }

    void clean() {
        for (String sql : List.of("audit_record", "stock_sell_lot", "option_contract_adjustment", "option_close_lot",
                "stock_trade WHERE split_trade_id IS NOT NULL", "stock_trade", "option_trade", "cash_ledger_entry",
                "cash_transfer", "cash_account WHERE id <> 1", "account WHERE id <> 1", "underlying_quote",
                "option_quote", "underlying_quote_close", "option_quote_close")) {
            jdbc.update("DELETE FROM " + sql);
        }
        jdbc.update("UPDATE market_data_status SET last_attempt_at = NULL, last_success_at = NULL, "
                + "last_refresh_at = NULL");
        fake.reset();
        fetches.resetCatchUp();
    }

    // ---------------------------------------------------------------- helpers

    void at(String nyLocal) {
        clock.now = MarketTime.toInstant(LocalDateTime.parse(nyLocal));
    }

    JsonNode send(Object account, MockHttpServletRequestBuilder req, Map<String, Object> body, int expected)
            throws Exception {
        req.header("X-Account-Id", account.toString());
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        MvcResult r = mvc.perform(req).andReturn();
        String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(raw).isEqualTo(expected);
        return raw.isEmpty() ? null : json.readTree(raw);
    }

    JsonNode read(Object account, String url) throws Exception {
        return send(account, get(url), null, 200);
    }

    static Map<String, Object> transferBody(String type, String amount, String time, String remark) {
        return body("type", type, "amount", amount, "occurredAtLocal", time, "remark", remark);
    }

    long transfer(long account, String type, String amount, String time) throws Exception {
        return send(account, post(TRANSFERS), transferBody(type, amount, time, null), 201).get("id").asLong();
    }

    JsonNode edit(long id, String type, String amount, String time, int expected) throws Exception {
        return send(1, put(TRANSFERS + "/" + id), transferBody(type, amount, time, "合股手续费"), expected);
    }

    void option(String action, String symbol, String strike, String type, String net, String time) throws Exception {
        send(1, post(action.equals("BTC") ? "/api/option-trades/closes" : "/api/option-trades"),
                body("symbol", symbol, "expirationDate", "2027-01-15", "strike", strike, "optionType", type, "action",
                        action, "contracts", 1, "netAmount", net, "tradedAtLocal", time), 201);
    }

    void buy(String symbol, String amount) throws Exception {
        send(1, post("/api/stock-trades"), body("type", "BUY", "symbol", symbol, "shares", 100, "amount", amount,
                "tradedAtLocal", "2026-12-14T10:00"), 201);
    }

    /** The 16:20 run of a day with one symbol; option = null or a quote. */
    void close(String date, String symbol, String price, String option) {
        fake.configure(new InMemoryQuoteTransport.Sources(true,
                Map.of(symbol, Reply.of(200, chain(symbol, date + " 16:15:00", price, option))), Map.of()));
        at(date + "T16:20:00");
        assertThat(fetches.tick().ran()).isTrue();
    }

    /** Account 1 of scenario F, X still a withdrawal; now = 12-16 17:00. */
    void scenarioF() throws Exception {
        transfer(1, "DEPOSIT", "10000.00", "2026-12-14T08:00");
        buy("ZEXA", "5000.00");
        option("STO", "ZEXA", "55", "CALL", "149.35", "2026-12-14T10:01");
        close("2026-12-14", "ZEXA", "50.50", quote("ZEXA270115C00055000", "1.50"));
        at("2026-12-15T11:05:00");
        transfer(1, "WITHDRAWAL", "1000.00", "2026-12-15T09:00");
        x = send(1, post(TRANSFERS), transferBody("WITHDRAWAL", "25.00", "2026-12-15T11:00", "合股手续费"), 201)
                .get("id").asLong();
        close("2026-12-15", "ZEXA", "49.00", quote("ZEXA270115C00055000", "1.60"));
        at("2026-12-16T11:05:00");
        option("BTC", "ZEXA", "55", "CALL", "80.65", "2026-12-16T11:00");
        close("2026-12-16", "ZEXA", "51.00", null);
        at("2026-12-16T17:00:00");
    }

    void xIsAFee() throws Exception {
        edit(x, "FEE", "25.00", "2026-12-15T11:00", 200);
    }

    JsonNode summary(Object account, String from, String to) throws Exception {
        return read(account, "/api/account-value-history?range=CUSTOM&startDate=" + from + "&endDate=" + to)
                .get("summary");
    }

    /** "range P&L | fees | pending fraction"; the total row adds up and nothing is unclassified. */
    String range(Object account, String from, String to) throws Exception {
        JsonNode s = summary(account, from, to);
        JsonNode b = s.get("breakdown");
        assertThat(b.get("unclassified").isNull()).isTrue();
        assertThat(b.at("/total/pnl").asText()).isEqualTo(s.get("rangePnl").asText());
        return s.get("rangePnl").asText() + " | " + b.get("accountFees").asText() + " | "
                + b.get("pendingFraction").asText();
    }

    List<String> points(Object account) throws Exception {
        return rows(read(account, "/api/account-value-history"));
    }

    /** "fees / after fees" of the P&L summary. */
    String pnlFees(Object account, String query) throws Exception {
        JsonNode p = read(account, "/api/pnl-summary" + query);
        return p.get("accountFees").asText() + " / " + p.get("realizedPlusUnrealizedAfterFees").asText();
    }

    String totalCash() throws Exception {
        return read(1, "/api/cash/summary").get("totalCash").asText();
    }

    static final List<String> F_WITHDRAWAL = List.of(
            "2026-12-14 OK 10049.35 5149.35 5050.00 -150.00 10000.00 49.35",
            "2026-12-15 OK 8864.35 4124.35 4900.00 -160.00 8975.00 -110.65",
            "2026-12-16 OK 9143.70 4043.70 5100.00 0.00 8975.00 168.70");
    static final List<String> F_FEE = List.of(F_WITHDRAWAL.get(0),
            "2026-12-15 OK 8864.35 4124.35 4900.00 -160.00 9000.00 -135.65",
            "2026-12-16 OK 9143.70 4043.70 5100.00 0.00 9000.00 143.70");

    // ---------------------------------------------------------------- acceptance criteria

    @Test
    void ac1_withdrawalBecomesAFee() throws Exception {
        scenarioF();
        JsonNode before = read(1, "/api/cash/ledger");
        assertThat(points(1)).isEqualTo(F_WITHDRAWAL);

        JsonNode t = edit(x, "FEE", "25.00", "2026-12-15T11:00", 200);
        assertThat(t.get("id").asLong()).isEqualTo(x);
        assertThat(t.get("type").asText()).isEqualTo("FEE");
        assertThat(t.get("amount").asText()).isEqualTo("25.00");
        assertThat(t.get("remark").asText()).isEqualTo("合股手续费");

        assertThat(points(1)).isEqualTo(F_FEE);
        assertThat(totalCash()).isEqualTo("4043.70");
        for (Object account : List.of(1, "ALL")) {
            JsonNode after = read(account, "/api/cash/ledger");
            assertThat(after.get("items")).hasSize(6);
            for (int i = 0; i < 6; i++) {
                ObjectNode expected = before.at("/items/" + i).deepCopy();
                if (expected.get("id").equals(t.get("ledgerEntryId"))) {
                    assertThat(expected.get("sourceType").asText()).isEqualTo("WITHDRAWAL");
                    assertThat(expected.get("amount").asText()).isEqualTo("-25.00");
                    assertThat(expected.get("balanceAfter").asText()).isEqualTo("4124.35");
                    expected.put("sourceType", "FEE").put("hasAuditLog", true);
                }
                assertThat(after.at("/items/" + i)).as("only the entry of X changes").isEqualTo(expected);
            }
        }
        JsonNode a = read(1, "/api/audit-log?objectType=CASH_TRANSFER&objectId=" + x).get("items");
        assertThat(a).hasSize(1);
        assertThat(a.at("/0/operation").asText()).isEqualTo("UPDATE");
        assertThat(a.at("/0/summary").asText()).isEqualTo("出金 25.00");
        assertThat(a.at("/0/before/type").asText()).isEqualTo("WITHDRAWAL");
        assertThat(a.at("/0/after/type").asText()).isEqualTo("FEE");
        assertThat(a.at("/0/changes")).isEqualTo(json.readTree("""
                [ { "field": "type", "label": "类型", "before": "出金", "after": "费用", "text": "类型：出金 → 费用" } ]"""));
    }

    @Test
    void ac2_breakdown() throws Exception {
        scenarioF();
        assertThat(range(1, "2026-12-14", "2026-12-16")).isEqualTo("119.35 | null | null");
        xIsAFee();
        assertThat(summary(1, "2026-12-14", "2026-12-16").get("breakdown")).isEqualTo(json.readTree("""
                {
                  "from": { "date": "2026-12-14", "status": "OK", "totalValue": "10049.35", "netInvested": "10000.00", "cumulativePnl": "49.35" },
                  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "9143.70", "netInvested": "9000.00", "cumulativePnl": "143.70" },
                  "change": { "totalValue": "-905.65", "netInvested": "-1000.00", "cumulativePnl": "94.35" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "50.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "100.00", "pnl": "50.00" },
                  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "0.65", "unrealizedPnlFrom": "-0.65", "unrealizedPnlTo": "0.00", "pnl": "69.35" },
                  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "50.65", "unrealizedPnlFrom": "49.35", "unrealizedPnlTo": "100.00", "pnl": "94.35" },
                  "dividends": null,
                  "interest": null,
                  "accountFees": "-25.00",
                  "pendingFraction": null,
                  "unclassified": null
                }"""));
    }

    @Test
    void ac3_feeOnTheFirstDayIsInTheStart_movedToTheLastDayItCounts() throws Exception {
        scenarioF();
        xIsAFee();
        assertThat(range(1, "2026-12-15", "2026-12-16")).isEqualTo("279.35 | null | null");
        edit(x, "FEE", "25.00", "2026-12-16T12:00", 200);
        assertThat(points(1).get(1)).endsWith(" 9000.00 -110.65");
        assertThat(range(1, "2026-12-15", "2026-12-16")).isEqualTo("254.35 | -25.00 | null");
        assertThat(range(1, "2026-12-14", "2026-12-16")).isEqualTo("94.35 | -25.00 | null");
    }

    @Test
    void ac4_editAmount_andDelete() throws Exception {
        scenarioF();
        xIsAFee();
        edit(x, "FEE", "30.00", "2026-12-15T11:00", 200);
        assertThat(points(1).get(2)).isEqualTo("2026-12-16 OK 9138.70 4038.70 5100.00 0.00 9000.00 138.70");
        assertThat(edit(x, "FEE", "30.00", "2026-12-15T11:00", 422).get("code").asText()).isEqualTo("NO_CHANGES");

        send(1, delete(TRANSFERS + "/" + x), null, 204);
        assertThat(totalCash()).isEqualTo("4068.70");
        assertThat(points(1).get(2)).isEqualTo("2026-12-16 OK 9168.70 4068.70 5100.00 0.00 9000.00 168.70");
        assertThat(range(1, "2026-12-14", "2026-12-16")).isEqualTo("119.35 | null | null");
        JsonNode a = read(1, "/api/audit-log?objectType=CASH_TRANSFER&objectId=" + x).get("items");
        assertThat(a).extracting(i -> i.get("operation").asText() + " " + i.get("summary").asText())
                .containsExactly("DELETE 费用 30.00", "UPDATE 费用 25.00", "UPDATE 出金 25.00");
        assertThat(a.at("/1/changes/0/text").asText()).isEqualTo("金额：25.00 → 30.00");
        assertThat(pnlFees(1, "")).isEqualTo("null / null");
    }

    @Test
    void ac5_pnlSummaryAndDashboard() throws Exception {
        scenarioF();
        xIsAFee();
        assertThat(read(1, "/api/pnl-summary")).isEqualTo(json.readTree("""
                {
                  "startDate": null, "endDate": null, "closedCount": 1, "realizedPnlTotal": "68.70",
                  "option": { "closedCount": 1, "realizedPnl": "68.70" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "byMonth": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "unrealized": {
                    "asOfDate": "2026-12-16",
                    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null,
                    "quotesLastSuccessAt": "2026-12-16T21:20:00Z",
                    "quotesLastSuccessAtLocal": "2026-12-16T16:20:00"
                  },
                  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
                  "dividends": null, "interest": null, "accountFees": "-25.00",
                  "realizedPlusUnrealizedAfterFees": "143.70",
                  "period": { "asOfDate": "2026-12-16", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-16" },
                  "allTime": {
                    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                    "dividends": null, "interest": null,
                    "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "168.70" },
                    "accountFees": "-25.00",
                    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "143.70" }
                  },
                  "monthSeries": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "symbolRanking": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "symbolTable": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                      "dividends": null }
                  ]
                }"""));
        JsonNode feeDay = read(1, "/api/pnl-summary?startDate=2026-12-15&endDate=2026-12-15");
        assertThat(feeDay.get("closedCount").asInt()).isZero();
        assertThat(feeDay.get("realizedPnlTotal").asText()).isEqualTo("0.00");
        assertThat(feeDay.get("realizedPlusUnrealized").isNull()).isTrue();
        assertThat(pnlFees(1, "?startDate=2026-12-15&endDate=2026-12-15")).isEqualTo("-25.00 / null");
        assertThat(pnlFees(1, "?startDate=2026-12-15")).isEqualTo("-25.00 / null");
        assertThat(pnlFees(1, "?endDate=2026-12-15")).isEqualTo("-25.00 / null");
        assertThat(pnlFees(1, "?endDate=2026-12-14")).isEqualTo("null / null");
        assertThat(pnlFees(1, "?startDate=2026-12-16&endDate=2026-12-16")).isEqualTo("null / null");

        assertThat(read(1, "/api/dashboard")).isEqualTo(json.readTree("""
                {
                  "asOfDate": "2026-12-16", "currentMonth": "2026-12",
                  "cash": { "totalCash": "4043.70", "frozenCash": "0.00", "availableCash": "4043.70" },
                  "realizedPnl": { "closedCount": 1, "total": "68.70" },
                  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
                  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
                  "stockPositions": { "positionCount": 1 },
                  "dividends": null, "interest": null,
                  "accountFees": { "total": "-25.00", "currentMonth": "-25.00" }
                }"""));
        at("2027-01-04T10:00:00");
        assertThat(read(1, "/api/dashboard").get("accountFees").toString())
                .isEqualTo("{\"total\":\"-25.00\",\"currentMonth\":\"0.00\"}");
    }

    /** Acceptance 6 and 10: nothing about trades changes; without a fee the new fields are null. */
    @Test
    void ac6_ac10_everythingElseIsTheSame() throws Exception {
        scenarioF();
        Map<String, JsonNode> before = tradeFigures();
        JsonNode pnl = read(1, "/api/pnl-summary");
        JsonNode dashboard = read(1, "/api/dashboard");
        assertThat(pnl.get("accountFees").isNull()).isTrue();
        assertThat(pnl.get("realizedPlusUnrealizedAfterFees").isNull()).isTrue();
        assertThat(pnl.at("/realizedPlusUnrealized/total").asText()).isEqualTo("168.70");
        assertThat(dashboard.has("accountFees")).isTrue();
        assertThat(dashboard.get("accountFees").isNull()).isTrue();
        assertThat(range(1, "2026-12-14", "2026-12-16")).isEqualTo("119.35 | null | null");

        xIsAFee();
        assertThat(tradeFigures()).isEqualTo(before);
        JsonNode withFee = read(1, "/api/pnl-summary");
        assertThat(without(withFee)).isEqualTo(without(pnl));
        assertThat(pnl.at("/allTime/total/pnl").asText()).isEqualTo("168.70");
        assertThat(withFee.at("/allTime/total/pnl").asText()).isEqualTo("143.70");
        assertThat(without(read(1, "/api/dashboard"))).isEqualTo(without(dashboard));
    }

    static JsonNode without(JsonNode response) {
        return ((ObjectNode) response.deepCopy()).without(
                List.of("accountFees", "realizedPlusUnrealizedAfterFees", "allTime"));
    }

    Map<String, JsonNode> tradeFigures() throws Exception {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String url : List.of("/api/closed-trades", "/api/statistics?range=ALL", "/api/option-positions",
                "/api/stock-positions", "/api/positions/unrealized-summary", "/api/positions/underlying-summary",
                "/api/option-trades", "/api/stock-trades", "/api/cash/summary")) {
            out.put(url, read(1, url));
        }
        return out;
    }

    @Test
    void ac7_allAccounts() throws Exception {
        scenarioF();
        xIsAFee();
        long b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "DEPOSIT", "2000.00", "2026-12-14T09:00");
        transfer(b, "FEE", "10.00", "2026-12-16T10:00");
        JsonNode s = summary("ALL", "2026-12-14", "2026-12-16");
        assertThat(s.at("/breakdown/from").toString()).isEqualTo("{\"date\":\"2026-12-14\",\"status\":\"OK\","
                + "\"totalValue\":\"12049.35\",\"netInvested\":\"12000.00\",\"cumulativePnl\":\"49.35\"}");
        assertThat(s.get("latest").toString()).isEqualTo("{\"date\":\"2026-12-16\",\"status\":\"OK\","
                + "\"totalValue\":\"11133.70\",\"netInvested\":\"11000.00\",\"cumulativePnl\":\"133.70\"}");
        assertThat(range("ALL", "2026-12-14", "2026-12-16")).isEqualTo("84.35 | -35.00 | null");
        assertThat(s.at("/breakdown/stock/pnl").asText()).isEqualTo("50.00");
        assertThat(s.at("/breakdown/option/pnl").asText()).isEqualTo("69.35");
        assertThat(pnlFees("ALL", "")).isEqualTo("-35.00 / 133.70");
        assertThat(pnlFees(b, "")).isEqualTo("-10.00 / -10.00");
        assertThat(pnlFees(1, "")).isEqualTo("-25.00 / 143.70");
        assertThat(read("ALL", "/api/dashboard").at("/accountFees/total").asText()).isEqualTo("-35.00");
        assertThat(send("ALL", post(TRANSFERS), transferBody("FEE", "1.00", "2026-12-16T10:00", null), 400)
                .get("code").asText()).isEqualTo("ALL_ACCOUNTS_READ_ONLY");
    }

    @Test
    void ac8_withAPendingFraction() throws Exception {
        transfer(1, "DEPOSIT", "2000.00", "2026-12-14T08:00");
        buy("MNOX", "1000.00");
        close("2026-12-15", "MNOX", "10.50", null);
        at("2026-12-16T11:05:00");
        long split = send(1, post("/api/stock-splits"), body("symbol", "MNOX", "effectiveDate", "2026-12-16",
                "ratioOld", 8, "ratioNew", 1), 201).get("id").asLong();
        transfer(1, "FEE", "15.00", "2026-12-16T11:00");
        close("2026-12-16", "MNOX", "82.00", null);
        assertThat(range(1, "2026-12-15", "2026-12-16")).isEqualTo("-81.00 | -15.00 | -40.00");
        assertThat(source(summary(1, "2026-12-15", "2026-12-16").at("/breakdown/stock")))
                .isEqualTo("0.00 / -26.00 (50.00 -> 24.00) / -26.00");

        close("2026-12-18", "MNOX", "83.00", null);
        at("2026-12-18T17:30:00");
        send(1, post("/api/stock-splits/" + split + "/fraction-cash"), body("amount", "41.00", "receivedDate",
                "2026-12-18"), 201);
        assertThat(range(1, "2026-12-15", "2026-12-18")).isEqualTo("-28.00 | -15.00 | null");
        assertThat(source(summary(1, "2026-12-15", "2026-12-18").at("/breakdown/stock")))
                .isEqualTo("1.00 / -14.00 (50.00 -> 36.00) / -13.00");
    }

    @Test
    void ac9_cashCheck_sameAsAWithdrawal() throws Exception {
        transfer(1, "DEPOSIT", "5000.00", "2026-12-14T08:00");
        option("STO", "QRTV", "40", "PUT", "119.35", "2026-12-14T10:00");
        at("2026-12-16T17:00:00");
        JsonNode e = send(1, post(TRANSFERS), transferBody("FEE", "1119.36", "2026-12-15T10:00", null), 422);
        assertThat(e.get("code").asText()).isEqualTo("CASH_INSUFFICIENT");
        assertThat(e.get("message").asText()).isEqualTo("可用现金不足：需要 1,119.36，可用 1,119.35");
        long id = transfer(1, "FEE", "1119.35", "2026-12-15T10:00");
        assertThat(read(1, "/api/cash/summary").get("availableCash").asText()).isEqualTo("0.00");
        assertThat(totalCash()).isEqualTo("4000.00");
        // edits are replayed too
        assertThat(edit(id, "FEE", "1119.36", "2026-12-15T10:00", 422).get("message").asText())
                .startsWith("可用现金不足：修改后 2026-12-15 10:00");
        // enough at its time, not later
        edit(id, "FEE", "19.35", "2026-12-15T10:00", 200);
        transfer(1, "WITHDRAWAL", "1100.00", "2026-12-16T10:00");
        assertThat(send(1, post(TRANSFERS), transferBody("FEE", "5.00", "2026-12-15T11:00", null), 422)
                .get("message").asText())
                .isEqualTo("可用现金不足：需要 5.00；2026-12-16 10:00 时可用现金将变为 −5.00");
    }

    // ---------------------------------------------------------------- types, dates, consistency

    @Test
    void everyTypeCanBecomeEveryOther_andDepositToFeeIsChecked() throws Exception {
        transfer(1, "DEPOSIT", "100.00", "2026-12-14T08:00");
        long id = transfer(1, "FEE", "30.00", "2026-12-14T09:00");
        long entry = read(1, "/api/cash/ledger").at("/items/0/id").asLong();
        String[][] steps = {{"WITHDRAWAL", "70.00", "费用 → 出金"}, {"FEE", "70.00", "出金 → 费用"},
                {"DEPOSIT", "130.00", "费用 → 入金"}, {"FEE", "70.00", "入金 → 费用"},
                {"DEPOSIT", "130.00", "费用 → 入金"}, {"WITHDRAWAL", "70.00", "入金 → 出金"},
                {"DEPOSIT", "130.00", "出金 → 入金"}};
        for (String[] s : steps) {
            JsonNode t = edit(id, s[0], "30.00", "2026-12-14T09:00", 200);
            assertThat(t.get("id").asLong()).isEqualTo(id);
            assertThat(t.get("ledgerEntryId").asLong()).isEqualTo(entry);
            assertThat(totalCash()).isEqualTo(s[1]);
            JsonNode line = read(1, "/api/cash/ledger").at("/items/0");
            assertThat(line.get("sourceType").asText()).isEqualTo(s[0]);
            assertThat(line.get("hasAuditLog").asBoolean()).isTrue();
            assertThat(read(1, "/api/audit-log").at("/items/0/changes/0/text").asText()).isEqualTo("类型：" + s[2]);
        }
        long big = transfer(1, "DEPOSIT", "200.00", "2026-12-14T09:30");
        assertThat(edit(big, "FEE", "200.00", "2026-12-14T09:30", 422).get("message").asText())
                .isEqualTo("可用现金不足：修改后 2026-12-14 09:30 时可用现金将变为 −70.00");
        assertThat(read(1, "/api/cash/ledger").at("/items/0/sourceType").asText()).isEqualTo("DEPOSIT");
    }

    @Test
    void validation_asForWithdrawals() throws Exception {
        JsonNode e = send(1, post(TRANSFERS), transferBody("BONUS", "1.00", "2026-12-14T09:00", null), 400);
        assertThat(e.get("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(e.at("/details/0/field").asText()).isEqualTo("type");
        for (String[] bad : new String[][] {{"-1.00", "2026-12-14T09:00", "amount"}, {"0", "2026-12-14T09:00", "amount"},
                {"1.005", "2026-12-14T09:00", "amount"}, {"1.00", "2026-12-14T10:06", "occurredAtLocal"}}) {
            e = send(1, post(TRANSFERS), transferBody("FEE", bad[0], bad[1], null), 400);
            assertThat(e.get("code").asText()).isEqualTo("VALIDATION_ERROR");
            assertThat(e.at("/details/0/field").asText()).isEqualTo(bad[2]);
        }
    }

    /** A Saturday fee is in Monday's point; 23:30 New York belongs to that day although it is the next day in UTC. */
    @Test
    void weekendFee_andLateEveningFee() throws Exception {
        scenarioF();
        close("2026-12-17", "ZEXA", "51.00", null);
        close("2026-12-18", "ZEXA", "51.00", null);
        close("2026-12-21", "ZEXA", "51.00", null);
        at("2026-12-21T17:00:00");
        transfer(1, "FEE", "8.00", "2026-12-19T12:00");
        assertThat(points(1)).element(4).asString().startsWith("2026-12-18").endsWith(" 8975.00 168.70");
        assertThat(points(1)).element(5).asString().startsWith("2026-12-21").endsWith(" 8975.00 160.70");
        assertThat(range(1, "2026-12-17", "2026-12-18")).isEqualTo("0.00 | null | null");
        assertThat(range(1, "2026-12-18", "2026-12-21")).isEqualTo("-8.00 | -8.00 | null");
        assertThat(pnlFees(1, "?startDate=2026-12-19&endDate=2026-12-19")).isEqualTo("-8.00 / null");

        transfer(1, "FEE", "2.00", "2026-12-17T23:30");
        assertThat(range(1, "2026-12-16", "2026-12-17")).isEqualTo("-2.00 | -2.00 | null");
        assertThat(range(1, "2026-12-17", "2026-12-18")).isEqualTo("0.00 | null | null");
        assertThat(pnlFees(1, "?startDate=2026-12-17&endDate=2026-12-17")).isEqualTo("-2.00 / null");
        assertThat(pnlFees(1, "?startDate=2026-12-18&endDate=2026-12-18")).isEqualTo("null / null");
    }

    /** Cannot happen through the API: the record is a FEE, its ledger entry still a WITHDRAWAL. */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void recordAndLedgerDisagree_unclassifiedIsShownAndLogged(CapturedOutput output) throws Exception {
        scenarioF();
        xIsAFee();
        range(1, "2026-12-14", "2026-12-16");
        assertThat(output).doesNotContain("does not add up");
        assertThat(jdbc.update("UPDATE cash_ledger_entry SET source_type = 'WITHDRAWAL' WHERE source_type = 'FEE'"))
                .isEqualTo(1);
        JsonNode b = summary(1, "2026-12-14", "2026-12-16").get("breakdown");
        assertThat(b.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(b.get("unclassified").asText()).isEqualTo("25.00");
        assertThat(b.at("/total/pnl").asText()).isEqualTo("119.35");
        assertThat(output).contains("WARN").contains(
                "does not add up: accounts [1], 2026-12-14 to 2026-12-16, unclassified 25.00");
    }
}
