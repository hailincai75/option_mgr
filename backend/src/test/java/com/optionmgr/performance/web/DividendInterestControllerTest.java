package com.optionmgr.performance.web;

import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.body;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.chain;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.quote;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.rows;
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

/** FEAT-068 acceptance criteria (backend) through the HTTP API: scenario H. Fictional tickers and accounts. */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
@Import(AccountValueHistoryControllerTest.ClockConfig.class)
class DividendInterestControllerTest {

    static final String TRANSFERS = "/api/cash/transfers";
    static final String X_TIME = "2026-12-21T11:00";
    static final Object ABSENT = new Object();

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
        at("2026-12-29T10:05:00");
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

    static Map<String, Object> request(String type, Object symbol, String amount, String time, String remark) {
        Map<String, Object> m = body("type", type, "amount", amount, "occurredAtLocal", time, "remark", remark);
        if (symbol != ABSENT) {
            m.put("symbol", symbol);
        }
        return m;
    }

    JsonNode add(Object account, String type, Object symbol, String amount, String time, int expected)
            throws Exception {
        return send(account, post(TRANSFERS), request(type, symbol, amount, time, null), expected);
    }

    long transfer(long account, String type, String amount, String time) throws Exception {
        return add(account, type, ABSENT, amount, time, 201).get("id").asLong();
    }

    /** Edits a record of account 1, remark 分红. */
    JsonNode edit(long id, String type, Object symbol, String amount, String time, int expected) throws Exception {
        return send(1, put(TRANSFERS + "/" + id), request(type, symbol, amount, time, "分红"), expected);
    }

    void xIsADividend() throws Exception {
        edit(x, "DIVIDEND", "ZEXA", "45.00", X_TIME, 200);
    }

    void call55(String action, String net, String time) throws Exception {
        send(1, post(action.equals("BTC") ? "/api/option-trades/closes" : "/api/option-trades"),
                body("symbol", "ZEXA", "expirationDate", "2027-01-15", "strike", "55", "optionType", "CALL", "action",
                        action, "contracts", 1, "netAmount", net, "tradedAtLocal", time), 201);
    }

    /** The 16:20 run of a day; mark = the 55C or null. */
    void close(String date, String price, String mark) {
        fake.configure(new InMemoryQuoteTransport.Sources(true, Map.of("ZEXA", Reply.of(200, chain("ZEXA",
                date + " 16:15:00", price, mark == null ? null : quote("ZEXA270115C00055000", mark)))), Map.of()));
        at(date + "T16:20:00");
        assertThat(fetches.tick().ran()).isTrue();
    }

    /** Account 1 of scenario H, X still a deposit; now = 12-29 10:05. */
    void scenarioH() throws Exception {
        at("2026-12-14T12:00:00");
        transfer(1, "DEPOSIT", "10000.00", "2026-12-14T08:00");
        send(1, post("/api/stock-trades"), body("type", "BUY", "symbol", "ZEXA", "shares", 100, "amount", "5000.00",
                "tradedAtLocal", "2026-12-14T10:00"), 201);
        call55("STO", "149.35", "2026-12-14T10:01");
        close("2026-12-18", "50.00", "1.40");
        at("2026-12-21T11:05:00");
        x = send(1, post(TRANSFERS), request("DEPOSIT", ABSENT, "45.00", X_TIME, "分红"), 201).get("id").asLong();
        close("2026-12-21", "49.50", "1.20");
        at("2026-12-28T12:00:00");
        transfer(1, "INTEREST", "3.20", "2026-12-22T10:00");
        transfer(1, "FEE", "25.00", "2026-12-23T10:00");
        call55("BTC", "80.65", "2026-12-28T11:00");
        close("2026-12-28", "51.00", null);
        at("2026-12-29T10:05:00");
    }

    /** Account 测试乙: deposit 2,000.00 and interest 1.80. */
    long scenarioB() throws Exception {
        long b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "DEPOSIT", "2000.00", "2026-12-14T09:00");
        transfer(b, "INTEREST", "1.80", "2026-12-22T10:00");
        return b;
    }

    JsonNode summary(Object account, String from, String to) throws Exception {
        return read(account, "/api/account-value-history?range=CUSTOM&startDate=" + from + "&endDate=" + to)
                .get("summary");
    }

    /** "range P&L | stock | option | dividends | interest | fees"; adds up, nothing unclassified. */
    String range(Object account, String from, String to) throws Exception {
        JsonNode s = summary(account, from, to);
        JsonNode b = s.get("breakdown");
        assertThat(b.get("unclassified").isNull()).isTrue();
        assertThat(b.at("/total/pnl").asText()).isEqualTo(s.get("rangePnl").asText());
        return s.get("rangePnl").asText() + " | " + b.at("/stock/pnl").asText() + " | " + b.at("/option/pnl").asText()
                + " | " + b.get("dividends").asText() + " | " + b.get("interest").asText() + " | "
                + b.get("accountFees").asText();
    }

    /** The closes of 12-18, 12-21 and 12-28. */
    List<String> closes(Object account) throws Exception {
        return rows(read(account, "/api/account-value-history")).stream()
                .filter(r -> r.matches("2026-12-(18|21|28) .*")).toList();
    }

    /** "dividends interest fees | after fees | all time before fees | all time total" of the P&L summary. */
    String pnl(Object account, String query) throws Exception {
        JsonNode p = read(account, "/api/pnl-summary" + query);
        return p.get("dividends").asText() + " " + p.get("interest").asText() + " " + p.get("accountFees").asText()
                + " | " + p.get("realizedPlusUnrealizedAfterFees").asText() + " | "
                + p.at("/allTime/beforeFees").path("pnl").asText("null") + " | " + p.at("/allTime/total/pnl").asText();
    }

    String totalCash() throws Exception {
        return read(1, "/api/cash/summary").get("totalCash").asText();
    }

    JsonNode line(Object account, long transferId) throws Exception {
        for (JsonNode l : read(account, "/api/cash/ledger?size=100").get("items")) {
            if (l.get("sourceId").asLong() == transferId && List.of("DEPOSIT", "WITHDRAWAL", "FEE", "DIVIDEND",
                    "INTEREST").contains(l.get("sourceType").asText())) {
                return l;
            }
        }
        throw new AssertionError("no ledger line of transfer " + transferId);
    }

    JsonNode audits(long transferId) throws Exception {
        return read(1, "/api/audit-log?objectType=CASH_TRANSFER&objectId=" + transferId).get("items");
    }

    static final List<String> H_DEPOSIT = List.of(
            "2026-12-18 OK 10009.35 5149.35 5000.00 -140.00 10000.00 9.35",
            "2026-12-21 OK 10024.35 5194.35 4950.00 -120.00 10045.00 -20.65",
            "2026-12-28 OK 10191.90 5091.90 5100.00 0.00 10045.00 146.90");
    static final List<String> H_DIVIDEND = List.of(H_DEPOSIT.get(0),
            "2026-12-21 OK 10024.35 5194.35 4950.00 -120.00 10000.00 24.35",
            "2026-12-28 OK 10191.90 5091.90 5100.00 0.00 10000.00 191.90");

    // ---------------------------------------------------------------- acceptance criteria

    @Test
    void ac1_depositBecomesADividend() throws Exception {
        scenarioH();
        assertThat(closes(1)).isEqualTo(H_DEPOSIT);
        JsonNode before = read(1, "/api/cash/ledger");

        JsonNode t = edit(x, "DIVIDEND", "ZEXA", "45.00", X_TIME, 200);
        long entry = t.get("ledgerEntryId").asLong();
        assertThat(t).isEqualTo(json.readTree("""
                { "id": %d, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00",
                  "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红",
                  "ledgerEntryId": %d, "createdAt": "2026-12-21T16:05:00Z" }""".formatted(x, entry)));

        assertThat(closes(1)).isEqualTo(H_DIVIDEND);
        assertThat(totalCash()).isEqualTo("5091.90");
        for (Object account : List.of(1, "ALL")) {
            JsonNode after = read(account, "/api/cash/ledger");
            assertThat(after.get("items")).hasSize(7);
            for (int i = 0; i < 7; i++) {
                ObjectNode expected = before.at("/items/" + i).deepCopy();
                if (expected.get("id").asLong() == entry) {
                    assertThat(expected.get("balanceAfter").asText()).isEqualTo("5194.35");
                    assertThat(expected.get("occurredAtLocal").asText()).isEqualTo("2026-12-21T11:00:00");
                    expected.put("sourceType", "DIVIDEND").put("symbol", "ZEXA").put("hasAuditLog", true);
                } else {
                    assertThat(expected.get("symbol").isNull()).as("trades too").isTrue();
                }
                assertThat(after.at("/items/" + i)).isEqualTo(expected);
            }
        }
        JsonNode a = audits(x);
        assertThat(a).hasSize(1);
        ((ObjectNode) a.get(0)).remove("id");
        assertThat(a.get(0)).isEqualTo(json.readTree("""
                {
                  "operatedAt": "2026-12-29T15:05:00Z", "operation": "UPDATE", "objectType": "CASH_TRANSFER", "objectId": %1$d,
                  "summary": "入金 45.00",
                  "before": { "id": %1$d, "type": "DEPOSIT", "symbol": null, "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
                  "after": { "id": %1$d, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
                  "changes": [
                    { "field": "type", "label": "类型", "before": "入金", "after": "股息", "text": "类型：入金 → 股息" },
                    { "field": "symbol", "label": "标的", "before": "—", "after": "ZEXA", "text": "标的：— → ZEXA" }
                  ],
                  "sideEffects": [], "expirationAdjustment": null
                }""".formatted(x)));
    }

    @Test
    void ac2_enteringADividend_andItsSymbol() throws Exception {
        scenarioH();
        xIsADividend();
        JsonNode t = add(1, "DIVIDEND", " zexa ", "6.00", "2026-12-28T12:00", 201);
        assertThat(t.get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(totalCash()).isEqualTo("5097.90");
        assertThat(closes(1).get(2)).isEqualTo("2026-12-28 OK 10197.90 5097.90 5100.00 0.00 10000.00 197.90");

        assertThat(error(add(1, "DIVIDEND", "ZE-XA", "6.00", "2026-12-28T12:00", 400)))
                .isEqualTo("VALIDATION_ERROR symbol 标的只能包含字母、数字和点");
        for (Object none : new Object[] {ABSENT, null, "", "  "}) {
            JsonNode n = add(1, "DIVIDEND", none, "1.00", "2026-12-28T12:00", 201);
            assertThat(n.get("symbol").isNull()).isTrue();
            assertThat(line(1, n.get("id").asLong()).get("symbol").isNull()).isTrue();
        }
    }

    /** "code field message[, field message]". */
    static String error(JsonNode e) {
        StringBuilder sb = new StringBuilder(e.get("code").asText());
        e.get("details").forEach(d -> sb.append(sb.indexOf(" ") < 0 ? " " : ", ").append(d.get("field").asText())
                .append(' ').append(d.get("message").asText()));
        return sb.toString();
    }

    @Test
    void ac3_composition() throws Exception {
        scenarioH();
        xIsADividend();
        assertThat(read(1, "/api/pnl-summary?range=ALL")).isEqualTo(json.readTree("""
                {
                  "startDate": null, "endDate": null, "closedCount": 1, "realizedPnlTotal": "68.70",
                  "option": { "closedCount": 1, "realizedPnl": "68.70" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [ %1$s ], "byMonth": [ %2$s ],
                  "unrealized": {
                    "asOfDate": "2026-12-29",
                    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null,
                    "quotesLastSuccessAt": "2026-12-28T21:20:00Z", "quotesLastSuccessAtLocal": "2026-12-28T16:20:00"
                  },
                  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
                  "dividends": "45.00", "interest": "3.20", "accountFees": "-25.00",
                  "realizedPlusUnrealizedAfterFees": "191.90",
                  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-29" },
                  "allTime": {
                    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                    "dividends": "45.00", "interest": "3.20",
                    "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "216.90" },
                    "accountFees": "-25.00",
                    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "191.90" }
                  },
                  "monthSeries": [ %2$s ], "symbolRanking": [ %1$s ],
                  "symbolTable": [ { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                    "option": { "closedCount": 1, "realizedPnl": "68.70" },
                    "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" } ]
                }""".formatted(group("\"symbol\": \"ZEXA\""), group("\"month\": \"2026-12\""))));
    }

    static String group(String key) {
        return "{ " + key + ", \"closedCount\": 1, \"realizedPnl\": \"68.70\", \"option\": { \"closedCount\": 1, "
                + "\"realizedPnl\": \"68.70\" }, \"stock\": { \"closedCount\": 0, \"realizedPnl\": \"0.00\" } }";
    }

    @Test
    void ac4_breakdown() throws Exception {
        scenarioH();
        assertThat(range(1, "2026-12-18", "2026-12-28")).isEqualTo("137.55 | 100.00 | 59.35 | null | 3.20 | -25.00");
        xIsADividend();
        assertThat(summary(1, "2026-12-18", "2026-12-28").get("breakdown")).isEqualTo(json.readTree("""
                {
                  "from": { "date": "2026-12-18", "status": "OK", "totalValue": "10009.35", "netInvested": "10000.00", "cumulativePnl": "9.35" },
                  "to": { "date": "2026-12-28", "status": "OK", "totalValue": "10191.90", "netInvested": "10000.00", "cumulativePnl": "191.90" },
                  "change": { "totalValue": "182.55", "netInvested": "0.00", "cumulativePnl": "182.55" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "100.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "100.00", "pnl": "100.00" },
                  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-9.35", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "0.00", "pnl": "59.35" },
                  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "90.65", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "100.00", "pnl": "182.55" },
                  "dividends": "45.00", "interest": "3.20", "accountFees": "-25.00",
                  "pendingFraction": null, "unclassified": null
                }"""));
    }

    @Test
    void ac5_firstDayIsInTheStart_butInTheSelectedRange() throws Exception {
        scenarioH();
        xIsADividend();
        assertThat(range(1, "2026-12-21", "2026-12-28")).isEqualTo("167.55 | 150.00 | 39.35 | null | 3.20 | -25.00");
        String q = "?range=CUSTOM&startDate=2026-12-21&endDate=2026-12-28";
        assertThat(pnl(1, q)).isEqualTo("45.00 3.20 -25.00 | null | 216.90 | 191.90");
        assertThat(read(1, "/api/pnl-summary" + q).get("realizedPlusUnrealized").isNull()).isTrue();
        assertThat(pnl(1, "?startDate=2026-12-22")).startsWith("null 3.20 -25.00 | null");
        assertThat(pnl(1, "?endDate=2026-12-21")).startsWith("45.00 null null | null");
        assertThat(pnl(1, "?endDate=2026-12-20")).isEqualTo("null null null | null | 216.90 | 191.90");

        edit(x, "DIVIDEND", "ZEXA", "45.00", "2026-12-22T11:00", 200);
        assertThat(range(1, "2026-12-21", "2026-12-28")).isEqualTo("212.55 | 150.00 | 39.35 | 45.00 | 3.20 | -25.00");
        assertThat(closes(1).get(1)).endsWith(" 10000.00 -20.65");
    }

    @Test
    void ac6_tradeFiguresAreTheSame() throws Exception {
        scenarioH();
        Map<String, JsonNode> before = tradeFigures();
        xIsADividend();
        assertThat(tradeFigures()).isEqualTo(before);
    }

    Map<String, JsonNode> tradeFigures() throws Exception {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String url : List.of("/api/closed-trades", "/api/statistics?range=ALL", "/api/option-positions",
                "/api/stock-positions", "/api/positions/unrealized-summary", "/api/positions/underlying-summary",
                "/api/option-trades", "/api/stock-trades", "/api/option-rolls/chains", "/api/cash/summary")) {
            out.put(url, read(1, url));
        }
        for (String url : List.of("/api/pnl-summary", "/api/dashboard")) {
            out.put(url, ((ObjectNode) read(1, url)).without(
                    List.of("dividends", "realizedPlusUnrealizedAfterFees", "allTime", "symbolTable")));
        }
        // the card shows the dividends and has them in its total (FEAT-070)
        out.get("/api/positions/underlying-summary").get("groups")
                .forEach(g -> ((ObjectNode) g).remove(List.of("dividends", "totalPnl")));
        return out;
    }

    @Test
    void ac7_allAccounts_andDashboard() throws Exception {
        scenarioH();
        xIsADividend();
        long b = scenarioB();
        assertThat(closes("ALL").get(2)).startsWith("2026-12-28 OK 12193.70 ").endsWith(" 12000.00 193.70");
        assertThat(range("ALL", "2026-12-18", "2026-12-28"))
                .isEqualTo("184.35 | 100.00 | 59.35 | 45.00 | 5.00 | -25.00");
        assertThat(pnl("ALL", "")).isEqualTo("45.00 5.00 -25.00 | 193.70 | 218.70 | 193.70");
        assertThat(pnl(b, "")).as("no fee").isEqualTo("null 1.80 null | null | null | 1.80");
        assertThat(line("ALL", x).get("symbol").asText()).isEqualTo("ZEXA");

        assertThat(read(1, "/api/dashboard")).isEqualTo(json.readTree("""
                {
                  "asOfDate": "2026-12-29", "currentMonth": "2026-12",
                  "cash": { "totalCash": "5091.90", "frozenCash": "0.00", "availableCash": "5091.90" },
                  "realizedPnl": { "closedCount": 1, "total": "68.70" },
                  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
                  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
                  "stockPositions": { "positionCount": 1 },
                  "dividends": { "total": "45.00", "currentMonth": "45.00" },
                  "interest": { "total": "3.20", "currentMonth": "3.20" },
                  "accountFees": { "total": "-25.00", "currentMonth": "-25.00" }
                }"""));
        JsonNode all = read("ALL", "/api/dashboard");
        assertThat(all.get("interest").toString()).isEqualTo("{\"total\":\"5.00\",\"currentMonth\":\"5.00\"}");
        at("2027-01-04T10:00:00");
        assertThat(read(1, "/api/dashboard").get("dividends").toString())
                .isEqualTo("{\"total\":\"45.00\",\"currentMonth\":\"0.00\"}");
        assertThat(read(b, "/api/dashboard").get("dividends").isNull()).isTrue();
        assertThat(add("ALL", "DIVIDEND", ABSENT, "1.00", "2026-12-28T10:00", 400).get("code").asText())
                .isEqualTo("ALL_ACCOUNTS_READ_ONLY");
    }

    @Test
    void ac8_editAndDelete() throws Exception {
        scenarioH();
        xIsADividend();
        edit(x, "DIVIDEND", "ZEXA", "40.00", X_TIME, 200);
        assertThat(closes(1).get(2)).endsWith(" 10000.00 186.90");
        assertThat(pnl(1, "")).endsWith(" | 186.90");
        assertThat(audits(x).at("/0/summary").asText()).isEqualTo("股息 ZEXA 45.00");
        edit(x, "DIVIDEND", "ZEXA", "45.00", X_TIME, 200);

        JsonNode t = edit(x, "DEPOSIT", ABSENT, "45.00", X_TIME, 200);
        assertThat(t.get("symbol").isNull()).isTrue();
        assertThat(closes(1)).isEqualTo(H_DEPOSIT);
        assertThat(audits(x).at("/0/changes")).extracting(c -> c.get("text").asText())
                .containsExactly("类型：股息 → 入金", "标的：ZEXA → —");

        xIsADividend();
        send(1, delete(TRANSFERS + "/" + x), null, 204);
        assertThat(totalCash()).isEqualTo("5046.90");
        assertThat(closes(1).get(2)).isEqualTo("2026-12-28 OK 10146.90 5046.90 5100.00 0.00 10000.00 146.90");
        JsonNode a = audits(x).get(0);
        assertThat(a.get("operation").asText() + " " + a.get("summary").asText()).isEqualTo("DELETE 股息 ZEXA 45.00");
        assertThat(a.at("/before/symbol").asText()).isEqualTo("ZEXA");
    }

    @Test
    void ac9_cashMayNotBecomeNegative() throws Exception {
        transfer(1, "DEPOSIT", "1000.00", "2026-12-14T08:00");
        for (String type : List.of("DIVIDEND", "INTEREST")) {
            long id = transfer(1, type, "50.00", "2026-12-21T10:00");
            long out = transfer(1, "WITHDRAWAL", "1030.00", "2026-12-22T10:00");
            JsonNode e = send(1, delete(TRANSFERS + "/" + id), null, 422);
            assertThat(e.get("code").asText()).isEqualTo("CASH_INSUFFICIENT");
            assertThat(e.get("message").asText())
                    .isEqualTo("可用现金不足：删除后 2026-12-22 10:00 时可用现金将变为 −30.00");
            assertThat(edit(id, type, ABSENT, "29.99", "2026-12-21T10:00", 422).get("message").asText())
                    .isEqualTo("可用现金不足：修改后 2026-12-22 10:00 时可用现金将变为 −0.01");
            assertThat(edit(id, type, ABSENT, "50.00", "2026-12-23T10:00", 422).get("code").asText())
                    .isEqualTo("CASH_INSUFFICIENT");
            assertThat(edit(id, "FEE", ABSENT, "50.00", "2026-12-21T10:00", 422).get("code").asText())
                    .isEqualTo("CASH_INSUFFICIENT");
            edit(id, type, ABSENT, "30.00", "2026-12-21T10:00", 200);
            assertThat(totalCash()).isEqualTo("0.00");
            send(1, delete(TRANSFERS + "/" + out), null, 204);
            send(1, delete(TRANSFERS + "/" + id), null, 204);
        }
        // as a deposit: never checked when entered, even when the account is empty before it
        transfer(1, "DIVIDEND", "1.00", "2026-12-01T10:00");
    }

    // ---------------------------------------------------------------- the symbol, types, dates, consistency

    @Test
    void put_absentSymbolKeepsIt_nullOrBlankClearsIt() throws Exception {
        long id = add(1, "DIVIDEND", "ZEXA", "45.00", X_TIME, 201).get("id").asLong();
        assertThat(edit(id, "DIVIDEND", ABSENT, "46.00", X_TIME, 200).get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(edit(id, "DIVIDEND", ABSENT, "46.00", X_TIME, 422).get("code").asText()).isEqualTo("NO_CHANGES");
        assertThat(edit(id, "DIVIDEND", " zexa", "46.00", X_TIME, 422).get("code").asText()).isEqualTo("NO_CHANGES");
        for (Object none : new Object[] {null, "", " "}) {
            assertThat(edit(id, "DIVIDEND", none, "46.00", X_TIME, 200).get("symbol").isNull()).isTrue();
            assertThat(audits(id).at("/0/changes")).hasSize(1);
            assertThat(audits(id).at("/0/changes/0/text").asText()).isEqualTo("标的：ZEXA → —");
            assertThat(edit(id, "DIVIDEND", none, "46.00", X_TIME, 422).get("code").asText()).isEqualTo("NO_CHANGES");
            assertThat(edit(id, "DIVIDEND", "zexa", "46.00", X_TIME, 200).get("symbol").asText()).isEqualTo("ZEXA");
            assertThat(audits(id).at("/0/summary").asText()).isEqualTo("股息 46.00");
        }
        assertThat(edit(id, "DIVIDEND", "QRTV", "46.00", X_TIME, 200).get("symbol").asText()).isEqualTo("QRTV");
        // no longer a dividend: cleared for good
        edit(id, "INTEREST", null, "46.00", X_TIME, 200);
        assertThat(edit(id, "DIVIDEND", ABSENT, "46.00", X_TIME, 200).get("symbol").isNull()).isTrue();
    }

    @Test
    void symbolErrors() throws Exception {
        long id = transfer(1, "DEPOSIT", "100.00", "2026-12-14T08:00");
        for (String type : List.of("DEPOSIT", "WITHDRAWAL", "FEE", "INTEREST")) {
            for (String symbol : List.of("ZEXA", "ZE-XA TOO LONG")) {
                assertThat(error(add(1, type, symbol, "1.00", X_TIME, 400)))
                        .isEqualTo("VALIDATION_ERROR symbol 只有股息可以填标的");
                assertThat(error(edit(id, type, symbol, "1.00", X_TIME, 400)))
                        .isEqualTo("VALIDATION_ERROR symbol 只有股息可以填标的");
            }
            add(1, type, " ", "1.00", X_TIME, 201);
        }
        assertThat(error(add(1, "DIVIDEND", "ABCDEFGHIJK", "0", X_TIME, 400)))
                .isEqualTo("VALIDATION_ERROR amount 金额必须大于 0, symbol 标的最多 10 个字符");
        assertThat(add(1, "DIVIDEND", "ABCDEFGH.1", "1.00", X_TIME, 201).get("symbol").asText())
                .isEqualTo("ABCDEFGH.1");
        for (Object notText : List.of(12, true, List.of("ZEXA"), Map.of("value", "ZEXA"))) {
            JsonNode e = add(1, "DIVIDEND", notText, "1.00", X_TIME, 400);
            assertThat(e.get("code").asText()).isEqualTo("BAD_REQUEST");
            assertThat(e.at("/details/0/field").asText()).isEqualTo("symbol");
        }
    }

    @Test
    void otherFields_asForDeposits() throws Exception {
        for (String type : List.of("DIVIDEND", "INTEREST")) {
            assertThat(error(add(1, type, ABSENT, "-1.00", X_TIME, 400)))
                    .isEqualTo("VALIDATION_ERROR amount 金额必须大于 0");
            assertThat(error(add(1, type, ABSENT, "1.005", X_TIME, 400)))
                    .isEqualTo("VALIDATION_ERROR amount 金额最多 2 位小数");
            assertThat(error(add(1, type, ABSENT, "1.00", "2026-12-29T10:06", 400)))
                    .isEqualTo("VALIDATION_ERROR occurredAtLocal 时间不能晚于当前时间");
        }
    }

    @Test
    void everyTypeCanBecomeEveryOther() throws Exception {
        transfer(1, "DEPOSIT", "100.00", "2026-12-14T08:00");
        long id = transfer(1, "DEPOSIT", "30.00", X_TIME);
        long entry = line(1, id).get("id").asLong();
        Map<String, String> labels = Map.of("DEPOSIT", "入金", "WITHDRAWAL", "出金", "FEE", "费用", "DIVIDEND", "股息",
                "INTEREST", "利息");
        String current = "DEPOSIT";
        // passes every ordered pair of the five types
        for (String next : ("WITHDRAWAL FEE DIVIDEND INTEREST DEPOSIT FEE INTEREST WITHDRAWAL DIVIDEND DEPOSIT DIVIDEND "
                + "WITHDRAWAL INTEREST FEE DEPOSIT INTEREST DIVIDEND FEE WITHDRAWAL DEPOSIT").split(" ")) {
            JsonNode t = edit(id, next, ABSENT, "30.00", X_TIME, 200);
            assertThat(t.get("ledgerEntryId").asLong()).isEqualTo(entry);
            boolean out = next.equals("WITHDRAWAL") || next.equals("FEE");
            assertThat(totalCash()).as(next).isEqualTo(out ? "70.00" : "130.00");
            JsonNode line = line(1, id);
            assertThat(line.get("sourceType").asText() + " " + line.get("hasAuditLog").asText())
                    .isEqualTo(next + " true");
            assertThat(audits(id).at("/0/changes/0/text").asText())
                    .isEqualTo("类型：" + labels.get(current) + " → " + labels.get(next));
            current = next;
        }
    }

    @Test
    void withoutAnyRecord_everythingIsNull_andWithoutFeesThereIsNoBeforeFeesRow() throws Exception {
        transfer(1, "DEPOSIT", "1000.00", "2026-12-14T08:00");
        assertThat(pnl(1, "")).isEqualTo("null null null | null | null | 0.00");
        JsonNode allTime = read(1, "/api/pnl-summary").get("allTime");
        assertThat(allTime.get("dividends").isNull() && allTime.get("interest").isNull()).isTrue();
        JsonNode d = read(1, "/api/dashboard");
        assertThat(d.get("dividends").isNull() && d.get("interest").isNull()).isTrue();

        transfer(1, "DIVIDEND", "45.00", X_TIME);
        assertThat(pnl(1, "")).isEqualTo("45.00 null null | null | null | 45.00");
        assertThat(read(1, "/api/pnl-summary").at("/allTime/total").toString())
                .isEqualTo("{\"realizedPnl\":\"0.00\",\"unrealizedPnl\":\"0.00\",\"pnl\":\"45.00\"}");
    }

    /** Saturday 12-19 is in Monday's point; 23:30 New York belongs to that day although it is the next one in UTC. */
    @Test
    void weekend_lateEvening_andGapDays() throws Exception {
        scenarioH();
        add(1, "DIVIDEND", ABSENT, "6.00", "2026-12-19T12:00", 201);
        assertThat(range(1, "2026-12-18", "2026-12-21")).startsWith("-24.00 ").contains(" | 6.00 | null | null");
        add(1, "INTEREST", ABSENT, "2.00", "2026-12-18T23:30", 201);
        assertThat(closes(1).get(0)).endsWith(" 10000.00 11.35");
        assertThat(range(1, "2026-12-18", "2026-12-21")).startsWith("-24.00 ").contains(" | 6.00 | null | null");
        assertThat(pnl(1, "?startDate=2026-12-18&endDate=2026-12-18")).startsWith("null 2.00 null");
        // 12-23 has no close record: in the next valued point
        add(1, "DIVIDEND", ABSENT, "7.00", "2026-12-23T12:00", 201);
        assertThat(range(1, "2026-12-21", "2026-12-28")).contains(" | 7.00 | 3.20 | -25.00");
    }

    /** Audit records written before FEAT-068 have no symbol in their snapshots; they are returned as stored. */
    @Test
    void oldAuditRecord_isReturnedAsStored() throws Exception {
        long id = transfer(1, "DEPOSIT", "40.00", X_TIME);
        edit(id, "DEPOSIT", ABSENT, "45.00", X_TIME, 200);
        assertThat(audits(id).at("/0/before").has("symbol")).isTrue();
        assertThat(jdbc.update("UPDATE audit_record SET before_json = REPLACE(before_json, '\"symbol\":null,', ''), "
                + "after_json = REPLACE(after_json, '\"symbol\":null,', '')")).isEqualTo(1);
        JsonNode a = audits(id).get(0);
        assertThat(a.get("before").has("symbol") || a.get("after").has("symbol")).isFalse();
        assertThat(a.get("before").get("amount").asText()).isEqualTo("40.00");
        edit(id, "DIVIDEND", "ZEXA", "45.00", X_TIME, 200);
        assertThat(audits(id)).hasSize(2);
    }

    /** Cannot happen through the API: the record is a DIVIDEND, its ledger entry still a DEPOSIT. */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void recordAndLedgerDisagree_unclassifiedIsShownAndLogged(CapturedOutput output) throws Exception {
        scenarioH();
        xIsADividend();
        range(1, "2026-12-18", "2026-12-28");
        assertThat(output).doesNotContain("does not add up");
        assertThat(jdbc.update("UPDATE cash_ledger_entry SET source_type = 'DEPOSIT' WHERE source_type = 'DIVIDEND'"))
                .isEqualTo(1);
        JsonNode b = summary(1, "2026-12-18", "2026-12-28").get("breakdown");
        assertThat(b.get("dividends").asText()).isEqualTo("45.00");
        assertThat(b.get("unclassified").asText()).isEqualTo("-45.00");
        assertThat(output).contains("WARN").contains("unclassified -45.00");
    }
}
