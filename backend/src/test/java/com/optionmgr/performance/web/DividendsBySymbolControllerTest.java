package com.optionmgr.performance.web;

import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.body;
import static com.optionmgr.performance.web.AccountValueHistoryControllerTest.chain;
import static org.assertj.core.api.Assertions.assertThat;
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
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * FEAT-070 acceptance criteria 1–6 (the backend's part) through the HTTP API: scenario J. Fictional tickers and
 * accounts.
 */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
@Import(AccountValueHistoryControllerTest.ClockConfig.class)
class DividendsBySymbolControllerTest {

    static final String CARDS = "/api/positions/underlying-summary";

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

    /** Account 测试乙 and the MNOX dividend of 测试甲. */
    long b;
    long mnox;

    @BeforeEach
    void scenarioJ() throws Exception {
        clean();
        at("2026-12-29T10:05:00");
        transfer(1, "DEPOSIT", null, "10000.00", "2026-12-14T08:00");
        stock("BUY", "ZEXA", 100, "5000.00", "2026-12-14T10:00");
        call55("STO", "149.35", "2026-12-14T10:01");
        stock("BUY", "QRTV", 50, "1000.00", "2026-12-16T10:00");
        stock("SELL", "QRTV", 50, "1030.00", "2026-12-17T10:00");
        transfer(1, "DIVIDEND", "ZEXA", "45.00", "2026-12-21T11:00");
        transfer(1, "INTEREST", null, "3.20", "2026-12-22T10:00");
        transfer(1, "FEE", null, "25.00", "2026-12-23T10:00");
        transfer(1, "DIVIDEND", "QRTV", "12.00", "2026-12-24T09:30");
        mnox = transfer(1, "DIVIDEND", "MNOX", "8.00", "2026-12-24T09:31");
        transfer(1, "DIVIDEND", null, "5.00", "2026-12-24T09:32");
        call55("BTC", "80.65", "2026-12-28T11:00");

        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "DEPOSIT", null, "2000.00", "2026-12-14T09:00");
        transfer(b, "INTEREST", null, "1.80", "2026-12-22T10:00");
        transfer(b, "DIVIDEND", "ZEXA", "2.00", "2026-12-24T09:30");

        fake.configure(new InMemoryQuoteTransport.Sources(true, Map.of("ZEXA",
                Reply.of(200, chain("ZEXA", "2026-12-29 10:04:00", "51.00", null))), Map.of()));
        send(1, post("/api/market-data/refresh"), null, 200);
    }

    @AfterEach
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
        return json.readTree(raw);
    }

    JsonNode read(Object account, String url) throws Exception {
        return send(account, get(url), null, 200);
    }

    long transfer(long account, String type, String symbol, String amount, String time) throws Exception {
        return send(account, post("/api/cash/transfers"), body("type", type, "symbol", symbol, "amount", amount,
                "occurredAtLocal", time), 201).get("id").asLong();
    }

    void stock(String type, String symbol, int shares, String amount, String time) throws Exception {
        send(1, post("/api/stock-trades"), body("type", type, "symbol", symbol, "shares", shares, "amount", amount,
                "tradedAtLocal", time), 201);
    }

    void call55(String action, String net, String time) throws Exception {
        send(1, post(action.equals("BTC") ? "/api/option-trades/closes" : "/api/option-trades"),
                body("symbol", "ZEXA", "expirationDate", "2027-01-15", "strike", "55", "optionType", "CALL", "action",
                        action, "contracts", 1, "netAmount", net, "tradedAtLocal", time), 201);
    }

    JsonNode pnl(Object account, String query) throws Exception {
        return read(account, "/api/pnl-summary?" + query);
    }

    static String custom(String from, String to) {
        return "range=CUSTOM&startDate=" + from + "&endDate=" + to;
    }

    /** "symbol count realized dividends" of every row, then "= count realized dividends" of the top level. */
    static List<String> table(JsonNode p) {
        List<String> rows = new ArrayList<>();
        for (JsonNode r : p.get("symbolTable")) {
            rows.add(r.get("symbol").asText() + " " + r.get("closedCount").asInt() + " "
                    + r.get("realizedPnl").asText() + " " + r.get("dividends").asText());
        }
        rows.add("= " + p.get("closedCount").asInt() + " " + p.get("realizedPnlTotal").asText() + " "
                + p.get("dividends").asText());
        return rows;
    }

    List<String> ranking(Object account, String query) throws Exception {
        return pnl(account, query).get("symbolRanking").findValuesAsText("symbol");
    }

    List<String> cards(Object account) throws Exception {
        List<String> out = new ArrayList<>();
        for (JsonNode g : read(account, CARDS).get("groups")) {
            out.add(g.get("accountId").asLong() + " " + g.get("symbol").asText() + " "
                    + g.at("/realized/realizedPnl").asText() + " " + g.get("dividends").asText() + " "
                    + g.get("unrealizedPnl").asText() + " " + g.get("totalPnl").asText());
        }
        return out;
    }

    // ---------------------------------------------------------------- acceptance criteria

    @Test
    void ac1_table() throws Exception {
        JsonNode p = pnl(1, "range=ALL");
        assertThat(p.get("symbolTable")).isEqualTo(json.readTree("""
                [
                  { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                    "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" },
                  { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "30.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "30.00" }, "dividends": "12.00" },
                  { "symbol": "MNOX", "closedCount": 0, "realizedPnl": "0.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "8.00" },
                  { "symbol": null, "closedCount": 0, "realizedPnl": "0.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "5.00" }
                ]"""));
        assertThat(table(p)).last().isEqualTo("= 2 98.70 70.00");
        assertThat(p.at("/allTime/total/pnl").asText()).isEqualTo("246.90");
        // the chart and the old rows have the closed symbols only
        assertThat(ranking(1, "range=ALL")).containsExactly("ZEXA", "QRTV");
        assertThat(p.get("bySymbol").findValuesAsText("symbol")).containsExactly("QRTV", "ZEXA");
        assertThat(read(1, "/api/pnl-summary")).as("without range").isEqualTo(p);
    }

    @Test
    void ac2_followsTheRange() throws Exception {
        assertThat(table(pnl(1, custom("2026-12-24", "2026-12-28")))).containsExactly("ZEXA 1 68.70 null",
                "QRTV 0 0.00 12.00", "MNOX 0 0.00 8.00", "null 0 0.00 5.00", "= 1 68.70 25.00");
        assertThat(ranking(1, custom("2026-12-24", "2026-12-28"))).containsExactly("ZEXA");
        assertThat(table(pnl(1, "startDate=2026-12-24&endDate=2026-12-24"))).as("both ends included")
                .containsExactly("QRTV 0 0.00 12.00", "MNOX 0 0.00 8.00", "null 0 0.00 5.00", "= 0 0.00 25.00");
    }

    @Test
    void ac3_dividendsOnly_orNone() throws Exception {
        assertThat(table(pnl(1, custom("2026-12-21", "2026-12-23"))))
                .containsExactly("ZEXA 0 0.00 45.00", "= 0 0.00 45.00");
        assertThat(ranking(1, custom("2026-12-21", "2026-12-23"))).isEmpty();
        assertThat(table(pnl(1, custom("2026-12-14", "2026-12-18"))))
                .containsExactly("QRTV 1 30.00 null", "= 1 30.00 null");
        assertThat(table(pnl(1, custom("2026-12-22", "2026-12-23")))).containsExactly("= 0 0.00 null");
    }

    @Test
    void ac4_card() throws Exception {
        assertThat(read(1, CARDS).get("groups")).isEqualTo(json.readTree("""
                [ {
                  "accountId": 1, "accountName": "默认账户", "symbol": "ZEXA",
                  "realized": { "closedCount": 1, "realizedPnl": "68.70",
                    "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                  "dividends": "45.00",
                  "marketValue": "5100.00", "unrealizedPnl": "100.00", "totalPnl": "213.70", "netPremium": null,
                  "optionPositionCount": 0, "hasStockPosition": true,
                  "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0, "excludedLabel": null
                } ]"""));

        send(1, put("/api/cash/transfers/" + mnox), body("type", "DIVIDEND", "symbol", "ZEXA", "amount", "8.00",
                "occurredAtLocal", "2026-12-24T09:31"), 200);
        assertThat(cards(1)).containsExactly("1 ZEXA 68.70 53.00 100.00 221.70");
        assertThat(table(pnl(1, "range=ALL"))).containsExactly("ZEXA 1 68.70 53.00", "QRTV 1 30.00 12.00",
                "null 0 0.00 5.00", "= 2 98.70 70.00");

        jdbc.update("DELETE FROM underlying_quote");
        assertThat(cards(1)).as("no quote").containsExactly("1 ZEXA 68.70 53.00 null 121.70");
    }

    @Test
    void ac5_allAccounts() throws Exception {
        assertThat(table(pnl("ALL", "range=ALL"))).containsExactly("ZEXA 1 68.70 47.00", "QRTV 1 30.00 12.00",
                "MNOX 0 0.00 8.00", "null 0 0.00 5.00", "= 2 98.70 72.00");
        assertThat(table(pnl(b, "range=ALL"))).containsExactly("ZEXA 0 0.00 2.00", "= 0 0.00 2.00");
        assertThat(cards("ALL")).containsExactly("1 ZEXA 68.70 45.00 100.00 213.70");
        assertThat(cards(b)).as("no position, no card").isEmpty();

        // a card of the other account has its own dividends only
        send(b, post("/api/stock-trades"), body("type", "BUY", "symbol", "ZEXA", "shares", 10, "amount", "500.00",
                "tradedAtLocal", "2026-12-28T10:00"), 201);
        assertThat(cards("ALL")).containsExactly("1 ZEXA 68.70 45.00 100.00 213.70", b + " ZEXA 0.00 2.00 10.00 12.00");
    }

    /** The backend's part of the MCP entry: a lower-case symbol lands in the ZEXA row. */
    @Test
    void ac6_anotherDividend() throws Exception {
        transfer(1, "DIVIDEND", "zexa", "20.00", "2026-12-28T09:30");
        JsonNode p = pnl(1, "range=ALL");
        assertThat(table(p)).first().isEqualTo("ZEXA 1 68.70 65.00");
        assertThat(p.at("/allTime/total/pnl").asText()).isEqualTo("266.90");
    }

    /** Rule 6: the closes of an adjusted contract count under ZEXA, so they share the row with its dividends. */
    @Test
    void afterASplit_oneRowPerStockSymbol() throws Exception {
        call55("STO", "100.00", "2026-12-28T12:00");
        send(1, post("/api/stock-splits"), body("symbol", "ZEXA", "effectiveDate", "2026-12-29", "ratioOld", 2,
                "ratioNew", 1, "optionAdjustments", List.of(body("expirationDate", "2027-01-15", "strike", "55",
                        "optionType", "CALL", "newSymbol", "ZEXA1"))), 201);
        send(1, post("/api/option-trades/closes"), body("symbol", "ZEXA1", "expirationDate", "2027-01-15", "strike",
                "55", "optionType", "CALL", "action", "BTC", "contracts", 1, "netAmount", "40.00", "tradedAtLocal",
                "2026-12-29T10:00"), 201);
        List<String> rows = table(pnl(1, "range=ALL"));
        assertThat(rows).noneMatch(r -> r.startsWith("ZEXA1"));
        assertThat(rows.get(0)).startsWith("ZEXA ").contains(" 128.70 ").endsWith(" 45.00");
        assertThat(cards(1)).singleElement().asString().startsWith("1 ZEXA 128.70 45.00 ");
    }
}
