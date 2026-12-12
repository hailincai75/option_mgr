package com.optionmgr.stock.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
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
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * FEAT-054 acceptance criteria (backend part), scenarios Q0 / Q of the requirement. QRTV is a fictional ticker; the
 * clock is 2026-11-25 17:30 New York (after the 2026-11-25 16:00 assignment / exercise time).
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(com.optionmgr.account.DefaultAccountMockMvc.class)
class StockLotSelectionControllerTest {

    static final Instant NOW = Instant.parse("2026-11-25T22:30:00Z");

    static final class TestClock extends Clock {
        private volatile Instant now = NOW;

        void set(Instant instant) {
            now = instant;
        }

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
    static class Config {
        @Bean
        @Primary
        TestClock stockLotSelectionTestClock() {
            return new TestClock();
        }
    }

    static final String TRADES = "/api/option-trades";
    static final String STOCKS = "/api/stock-trades";

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestClock clock;

    private String account = "1";
    private long t1;
    private long a1;
    private long putAssignment;

    @BeforeEach
    void setUp() {
        cleanUp();
        account = "1";
        clock.set(NOW);
    }

    @AfterEach
    void tearDown() {
        cleanUp();
    }

    void cleanUp() {
        jdbc.update("DELETE FROM audit_record");
        jdbc.update("DELETE FROM stock_sell_lot");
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

    private void rejected(JsonNode err, String code, String message) {
        assertThat(err.get("code").asText()).isEqualTo(code);
        assertThat(err.get("message").asText()).isEqualTo(message);
        assertThat(err.get("details")).isEmpty();
    }

    private void deposit(String amount, String nyTime) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("type", "DEPOSIT");
        n.put("amount", amount);
        n.put("occurredAtLocal", nyTime);
        send(post("/api/cash/transfers"), n, 201);
    }

    private ObjectNode contract(String strike, String type, String expiration) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "QRTV");
        n.put("expirationDate", expiration);
        n.put("strike", strike);
        n.put("optionType", type);
        return n;
    }

    private long open(String action, String strike, String type, String expiration, int contracts, String net,
                      String nyTime) throws Exception {
        ObjectNode n = contract(strike, type, expiration);
        n.put("action", action);
        n.put("contracts", contracts);
        n.put("netAmount", net);
        n.put("tradedAtLocal", nyTime);
        return send(post(TRADES), n, 201).get("id").asLong();
    }

    private ObjectNode stockBody(String type, int shares, String amount, String time) {
        ObjectNode n = json.createObjectNode();
        n.put("type", type);
        n.put("symbol", "QRTV");
        if (shares > 0) {
            n.put("shares", shares);
        }
        n.put("amount", amount);
        n.put(type.equals("TRANSFER_IN") ? "tradeDate" : "tradedAtLocal", time);
        return n;
    }

    private long stock(String type, int shares, String amount, String time) throws Exception {
        return send(post(STOCKS), stockBody(type, shares, amount, time), 201).get("id").asLong();
    }

    private ArrayNode lots(ObjectNode body, long... idAndShares) {
        ArrayNode a = body.putArray("selectedLots");
        for (int i = 0; i < idAndShares.length; i += 2) {
            a.add(json.createObjectNode().put("tradeId", idAndShares[i]).put("shares", idAndShares[i + 1]));
        }
        return a;
    }

    /** A sale with selected lots ({@code shares} 0 = omitted). */
    private ObjectNode sell(int shares, String amount, String time, long... idAndShares) {
        ObjectNode n = stockBody("SELL", shares, amount, time);
        lots(n, idAndShares);
        return n;
    }

    private ObjectNode assignBody(String strike, String type, String expiration, int contracts, String date) {
        ObjectNode n = contract(strike, type, expiration);
        n.put("contracts", contracts);
        n.put("assignmentDate", date);
        n.put("assignmentFee", "0.00");
        return n;
    }

    private ObjectNode exerciseBody(String strike, String type, String expiration, int contracts, String date) {
        ObjectNode n = contract(strike, type, expiration);
        n.put("contracts", contracts);
        n.put("exerciseDate", date);
        n.put("exerciseFee", "0.00");
        return n;
    }

    /** Scenario Q0: deposit, T1 transfer-in, STO 6 P assigned on 2026-11-20 -> A1. */
    private void scenarioQ0() throws Exception {
        deposit("10000.00", "2026-11-01T10:00");
        t1 = stock("TRANSFER_IN", 300, "4314.00", "2026-11-05");
        open("STO", "6", "PUT", "2026-11-20", 3, "36.00", "2026-11-10T10:00");
        JsonNode asg = send(post(TRADES + "/assignments"), assignBody("6", "PUT", "2026-11-20", 3, "2026-11-20"),
                201);
        putAssignment = asg.get("id").asLong();
        a1 = asg.get("assignment").get("stockTradeId").asLong();
        assertSummary("8236.00", "0.00", "8236.00");
    }

    /** Scenario Q: Q0 + STO 3 QRTV 2026-12-18 7 C. */
    private void scenarioQ() throws Exception {
        scenarioQ0();
        open("STO", "7", "CALL", "2026-12-18", 3, "45.00", "2026-11-23T10:00");
        assertSummary("8281.00", "0.00", "8281.00");
    }

    private void assertSummary(String total, String frozen, String available) throws Exception {
        JsonNode s = getJson("/api/cash/summary");
        assertThat(List.of(s.get("totalCash").asText(), s.get("frozenCash").asText(), s.get("availableCash").asText()))
                .containsExactly(total, frozen, available);
    }

    /** "tradeId type shares cost" of every open lot of QRTV. */
    private List<String> openLots() throws Exception {
        List<String> out = new ArrayList<>();
        for (JsonNode p : getJson("/api/stock-positions").get("positions")) {
            if (p.get("symbol").asText().equals("QRTV")) {
                p.get("lots").forEach(l -> out.add(l.get("tradeId").asLong() + " " + l.get("remainingShares").asInt()
                        + " " + l.get("remainingCost").asText()));
            }
        }
        return out;
    }

    private static List<String> soldLots(JsonNode lots) {
        List<String> out = new ArrayList<>();
        lots.forEach(l -> out.add(l.get("tradeId").asLong() + " " + l.get("type").asText() + " "
                + l.get("shares").asInt() + " " + l.get("cost").asText()));
        return out;
    }

    // ---------------------------------------------------------------- AC 1

    @Test
    void ac1_lotChoicesListFifoOrderWithDefault() throws Exception {
        scenarioQ();
        JsonNode c = getJson(STOCKS + "/lot-choices?symbol=qrtv&tradedAtLocal=2026-11-24T10:00");
        assertThat(c.get("symbol").asText()).isEqualTo("QRTV");
        assertThat(c.get("sellTradeId").isNull()).isTrue();
        assertThat(c.get("lotMode").isNull()).isTrue();
        assertThat(c.get("tradedAt").asText()).isEqualTo("2026-11-24T15:00:00Z");
        assertThat(c.get("tradedAtLocal").asText()).isEqualTo("2026-11-24T10:00:00");
        JsonNode lots = c.get("lots");
        assertThat(lots).hasSize(2);
        assertThat(lots.get(0).get("tradeId").asLong()).isEqualTo(t1);
        assertThat(lots.get(0).get("type").asText()).isEqualTo("TRANSFER_IN");
        assertThat(lots.get(0).get("tradeDate").asText()).isEqualTo("2026-11-05");
        assertThat(lots.get(0).get("tradedAtLocal").asText()).isEqualTo("2026-11-05T00:00:00");
        assertThat(lots.get(0).get("remainingShares").asInt()).isEqualTo(300);
        assertThat(lots.get(0).get("remainingCost").asText()).isEqualTo("4314.00");
        assertThat(lots.get(0).get("costPerShare").asText()).isEqualTo("14.3800");
        assertThat(lots.get(0).get("fifoDefault").asBoolean()).isTrue();
        assertThat(lots.get(0).get("selectedShares").isNull()).isTrue();
        assertThat(lots.get(1).get("tradeId").asLong()).isEqualTo(a1);
        assertThat(lots.get(1).get("type").asText()).isEqualTo("ASSIGN_BUY");
        assertThat(lots.get(1).get("tradeDate").isNull()).isTrue();
        assertThat(lots.get(1).get("tradedAtLocal").asText()).isEqualTo("2026-11-20T16:00:00");
        assertThat(lots.get(1).get("remainingCost").asText()).isEqualTo("1800.00");
        assertThat(lots.get(1).get("costPerShare").asText()).isEqualTo("6.0000");
        assertThat(lots.get(1).get("fifoDefault").asBoolean()).isFalse();

        // before the assignment time only T1 exists
        assertThat(getJson(STOCKS + "/lot-choices?symbol=QRTV&tradedAtLocal=2026-11-20T10:00").get("lots"))
                .hasSize(1);
    }

    @Test
    void ac1_lotChoicesParametersAndAccounts() throws Exception {
        JsonNode err = call(get(URI.create(STOCKS + "/lot-choices")), 400);
        assertThat(err.get("code").asText()).isEqualTo("VALIDATION_ERROR");
        assertThat(err.get("details").toString()).contains("symbol", "标的不能为空", "tradedAtLocal", "成交时间不能为空");
        err = call(get(URI.create(STOCKS + "/lot-choices?symbol=QRTV&tradedAtLocal=abc")), 400);
        assertThat(err.get("code").asText()).isEqualTo("BAD_REQUEST");
        account = "ALL";
        assertThat(call(get(URI.create(STOCKS + "/lot-choices?symbol=QRTV&tradedAtLocal=2026-11-24T10:00")), 400)
                .get("code").asText()).isEqualTo("ALL_ACCOUNTS_NOT_SUPPORTED");
    }

    // ---------------------------------------------------------------- AC 2, 3

    @Test
    void ac2_sellSpecifiedLowCostLot() throws Exception {
        scenarioQ();
        JsonNode r = send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", a1, 100), 201);
        assertThat(r.get("shares").asInt()).isEqualTo(100);
        assertThat(r.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(soldLots(r.get("soldLots"))).containsExactly(a1 + " ASSIGN_BUY 100 600.00");
        assertThat(r.get("soldCost").asText()).isEqualTo("600.00");
        assertThat(r.get("realizedPnl").asText()).isEqualTo("100.00");
        assertSummary("8981.00", "0.00", "8981.00");
        assertThat(openLots()).containsExactly(t1 + " 300 4314.00", a1 + " 200 1200.00");

        // AC 10: list, closed trades (also ALL)
        JsonNode row = getJson(STOCKS).get("items").get(0);
        assertThat(row.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(soldLots(row.get("soldLots"))).containsExactly(a1 + " ASSIGN_BUY 100 600.00");
        JsonNode closed = getJson("/api/closed-trades?type=STOCK").get("items").get(0);
        assertThat(closed.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(closed.get("soldLots").get(0).get("netAmount").asText()).isEqualTo("-600.00");
        account = "ALL";
        assertThat(getJson("/api/closed-trades?type=STOCK").get("items").get(0).get("lotMode").asText())
                .isEqualTo("SPECIFIED");
        assertThat(getJson(STOCKS).get("items").get(0).get("lotMode").asText()).isEqualTo("SPECIFIED");
    }

    @Test
    void ac3_defaultIsFifoAsBefore() throws Exception {
        scenarioQ();
        JsonNode r = send(post(STOCKS), stockBody("SELL", 100, "700.00", "2026-11-24T10:00"), 201);
        assertThat(r.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(soldLots(r.get("soldLots"))).containsExactly(t1 + " TRANSFER_IN 100 1438.00");
        assertThat(r.get("realizedPnl").asText()).isEqualTo("-738.00");
        assertThat(openLots()).containsExactly(t1 + " 200 2876.00", a1 + " 300 1800.00");
        // a buy has no lot mode
        assertThat(getJson(STOCKS + "/" + t1).get("lotMode").isNull()).isTrue();
    }

    // ---------------------------------------------------------------- AC 4, 5

    @Test
    void ac4_callAssignmentDeliversTheSpecifiedLot() throws Exception {
        scenarioQ();
        ObjectNode body = assignBody("7", "CALL", "2026-12-18", 3, "2026-11-25");
        lots(body, a1, 300);
        JsonNode r = send(post(TRADES + "/assignments"), body, 201);
        JsonNode a = r.get("assignment");
        assertThat(a.get("proceeds").asText()).isEqualTo("2100.00");
        assertThat(a.get("soldCost").asText()).isEqualTo("1800.00");
        assertThat(a.get("stockRealizedPnl").asText()).isEqualTo("300.00");
        assertThat(a.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(soldLots(a.get("soldLots"))).containsExactly(a1 + " ASSIGN_BUY 300 1800.00");
        assertThat(r.get("realizedPnl").asText()).isEqualTo("45.00"); // FEAT-061 Q329
        assertSummary("10381.00", "0.00", "10381.00");
        assertThat(openLots()).containsExactly(t1 + " 300 4314.00");
        JsonNode sale = getJson(STOCKS + "/" + a.get("stockTradeId").asLong());
        assertThat(sale.get("type").asText()).isEqualTo("ASSIGN_SELL");
        assertThat(sale.get("lotMode").asText()).isEqualTo("SPECIFIED");

        // AC 8 And: an assignment is not editable (Q299)
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 3);
        edit.put("netAmount", "45.00");
        edit.put("tradedAtLocal", "2026-11-25T16:00");
        rejected(send(put(TRADES + "/" + r.get("id").asLong()), edit, 422), "ASSIGNMENT_NOT_EDITABLE",
                "被指派不能修改，记错请删除后重新记录");
    }

    @Test
    void ac4_callAssignmentDefaultFifo() throws Exception {
        scenarioQ();
        JsonNode a = send(post(TRADES + "/assignments"), assignBody("7", "CALL", "2026-12-18", 3, "2026-11-25"), 201)
                .get("assignment");
        assertThat(a.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(soldLots(a.get("soldLots"))).containsExactly(t1 + " TRANSFER_IN 300 4314.00");
        assertThat(a.get("stockRealizedPnl").asText()).isEqualTo("-2214.00");
        assertThat(openLots()).containsExactly(a1 + " 300 1800.00");
    }

    @Test
    void ac5_putExerciseDeliversTheSpecifiedLot() throws Exception {
        scenarioQ();
        open("BTO", "8", "PUT", "2026-12-18", 1, "60.00", "2026-11-24T10:00");
        ObjectNode body = exerciseBody("8", "PUT", "2026-12-18", 1, "2026-11-25");
        lots(body, a1, 100);
        JsonNode e = send(post(TRADES + "/exercises"), body, 201).get("exercise");
        assertThat(e.get("proceeds").asText()).isEqualTo("800.00");
        assertThat(e.get("soldCost").asText()).isEqualTo("600.00");
        assertThat(e.get("stockRealizedPnl").asText()).isEqualTo("200.00");
        assertThat(e.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertSummary("9021.00", "0.00", "9021.00");
        assertThat(openLots()).containsExactly(t1 + " 300 4314.00", a1 + " 200 1200.00");
    }

    @Test
    void buyingOperationsCannotSelectLots() throws Exception {
        scenarioQ();
        ObjectNode put = assignBody("6", "PUT", "2026-11-20", 3, "2026-11-20");
        lots(put, t1, 300);
        JsonNode err = send(post(TRADES + "/assignments"), put, 400);
        assertThat(err.get("details").get(0).get("field").asText()).isEqualTo("selectedLots");
        assertThat(err.get("details").get(0).get("message").asText()).isEqualTo("被指派 put 是买入股票，不能选择批次");
        ObjectNode call = exerciseBody("7", "CALL", "2026-12-18", 1, "2026-11-25");
        lots(call, t1, 100);
        assertThat(send(post(TRADES + "/exercises"), call, 400).get("details").get(0).get("message").asText())
                .isEqualTo("行权 call 是买入股票，不能选择批次");
        ObjectNode buy = stockBody("BUY", 10, "100.00", "2026-11-24T10:00");
        lots(buy, t1, 10);
        assertThat(send(post(STOCKS), buy, 400).get("details").get(0).get("message").asText())
                .isEqualTo("只有卖出可以选择批次");
    }

    // ---------------------------------------------------------------- AC 6

    @Test
    void ac6_selectionValidation() throws Exception {
        scenarioQ();
        account = String.valueOf(send(post("/api/accounts"), json.createObjectNode().put("name", "乙"), 201)
                .get("id").asLong());
        long other = stock("TRANSFER_IN", 100, "1000.00", "2026-11-05");
        account = "1";
        int stocksBefore = getJson(STOCKS).get("totalItems").asInt();

        rejected(send(post(STOCKS), sell(100, "700.00", "2026-11-20T10:00", a1, 100), 422), "STOCK_LOTS_INVALID",
                "所选批次（指派买入 2026-11-20 16:00）在成交时间 2026-11-20 10:00 还不存在");
        rejected(send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", a1, 301), 422), "STOCK_LOTS_INVALID",
                "所选批次（指派买入 2026-11-20 16:00）只剩 300 股，不能扣 301 股");
        rejected(send(post(STOCKS), sell(0, "2800.00", "2026-11-24T10:00", t1, 300, a1, 100), 422),
                "COVERAGE_INSUFFICIENT", "卖出 400 股超过可用股数 300 股（持有 600 股，其中 300 股被 call 覆盖），请先平掉对应的 call");
        rejected(send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", other, 100), 422), "STOCK_LOTS_INVALID",
                "所选批次 #" + other + " 不是 QRTV 在本账户的股票批次");
        rejected(send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", a1, 50, a1, 50), 422),
                "STOCK_LOTS_INVALID", "所选批次（指派买入 2026-11-20 16:00）重复选择");
        rejected(send(post(STOCKS), sell(300, "700.00", "2026-11-24T10:00", a1, 100), 422), "STOCK_LOTS_INVALID",
                "所选批次合计 100 股，需要 300 股");
        JsonNode err = send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00"), 400);
        assertThat(err.get("details").get(0).get("field").asText()).isEqualTo("selectedLots");
        assertThat(err.get("details").get(0).get("message").asText()).isEqualTo("请至少选择一个批次");
        err = send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", 0, 0), 400);
        assertThat(err.get("details").toString()).contains("selectedLots[0].tradeId", "批次必须是股票记录 id",
                "selectedLots[0].shares", "扣除股数必须是正整数");

        ObjectNode body = assignBody("7", "CALL", "2026-12-18", 3, "2026-11-25");
        lots(body, a1, 200);
        rejected(send(post(TRADES + "/assignments"), body, 422), "STOCK_LOTS_INVALID", "所选批次合计 200 股，需要 300 股");

        assertThat(getJson(STOCKS).get("totalItems").asInt()).isEqualTo(stocksBefore);
        assertSummary("8281.00", "0.00", "8281.00");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM stock_sell_lot", Integer.class)).isZero();
    }

    // ---------------------------------------------------------------- AC 7

    @Test
    void ac7_replayUsesTheStoredLots() throws Exception {
        scenarioQ0();
        long s = send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", a1, 100), 201).get("id").asLong();

        rejected(send(post(STOCKS), sell(0, "1500.00", "2026-11-21T10:00", a1, 250), 422), "STOCK_LOTS_INVALID",
                "补录后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 当时只剩 50 股");
        rejected(call(delete(TRADES + "/" + putAssignment), 422), "STOCK_LOTS_INVALID",
                "删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 已被删除");
        // a FIFO back-filled sale takes T1 first: allowed
        stock("TRANSFER_IN", 100, "1000.00", "2026-11-01");
        JsonNode sale = getJson(STOCKS + "/" + s);
        assertThat(soldLots(sale.get("soldLots"))).containsExactly(a1 + " ASSIGN_BUY 100 600.00");
        assertThat(sale.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(sale.get("lotMode").asText()).isEqualTo("SPECIFIED");
    }

    // ---------------------------------------------------------------- AC 8

    @Test
    void ac8_editTheSelectedLotsOfASale() throws Exception {
        scenarioQ();
        long s = send(post(STOCKS), stockBody("SELL", 100, "700.00", "2026-11-24T10:00"), 201).get("id").asLong();

        JsonNode c = getJson(STOCKS + "/" + s + "/lot-choices");
        assertThat(c.get("sellTradeId").asLong()).isEqualTo(s);
        assertThat(c.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(c.get("lots").get(0).get("remainingShares").asInt()).isEqualTo(300);
        assertThat(c.get("lots").get(0).get("selectedShares").asInt()).isEqualTo(100);
        assertThat(c.get("lots").get(1).get("selectedShares").isNull()).isTrue();

        ObjectNode edit = json.createObjectNode();
        edit.put("lotMode", "SPECIFIED");
        lots(edit, a1, 100);
        edit.put("amount", "700.00");
        edit.put("tradedAtLocal", "2026-11-24T10:00");
        JsonNode r = send(put(STOCKS + "/" + s), edit, 200);
        assertThat(r.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(r.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(r.get("hasAuditLog").asBoolean()).isTrue();
        assertThat(openLots()).containsExactly(t1 + " 300 4314.00", a1 + " 200 1200.00");
        assertSummary("8981.00", "0.00", "8981.00");
        JsonNode audit = getJson("/api/audit-log?objectType=STOCK_TRADE").get("items").get(0);
        assertThat(audit.get("operation").asText()).isEqualTo("UPDATE");
        assertThat(audit.get("changes")).hasSize(1);
        assertThat(audit.get("changes").get(0).get("field").asText()).isEqualTo("selectedLots");
        assertThat(audit.get("changes").get(0).get("label").asText()).isEqualTo("被卖出批次");
        assertThat(audit.get("changes").get(0).get("before").asText()).isEqualTo("转入 2026-11-05 100 股（FIFO）");
        assertThat(audit.get("changes").get(0).get("after").asText())
                .isEqualTo("指派买入 2026-11-20 16:00 100 股（指定）");
        assertThat(audit.get("before").get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(audit.get("after").get("selectedLots").get(0).get("tradeId").asLong()).isEqualTo(a1);
        assertThat(audit.get("after").get("selectedLots").get(0).get("shares").asInt()).isEqualTo(100);

        // the same again: no changes
        rejected(send(put(STOCKS + "/" + s), edit, 422), "NO_CHANGES", "没有修改");
        // only the note, without lot fields: the stored selection is kept
        ObjectNode note = json.createObjectNode();
        note.put("shares", 100);
        note.put("amount", "700.00");
        note.put("tradedAtLocal", "2026-11-24T10:00");
        note.put("note", "x");
        assertThat(send(put(STOCKS + "/" + s), note, 200).get("lotMode").asText()).isEqualTo("SPECIFIED");
        // other shares without lot fields on a specified sale: the selection no longer adds up
        note.put("shares", 150);
        rejected(send(put(STOCKS + "/" + s), note, 422), "STOCK_LOTS_INVALID", "所选批次合计 100 股，需要 150 股");
        // back to FIFO
        ObjectNode fifo = json.createObjectNode();
        fifo.put("lotMode", "FIFO");
        fifo.put("shares", 100);
        fifo.put("amount", "700.00");
        fifo.put("tradedAtLocal", "2026-11-24T10:00");
        fifo.put("note", "x");
        JsonNode back = send(put(STOCKS + "/" + s), fifo, 200);
        assertThat(back.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(soldLots(back.get("soldLots"))).containsExactly(t1 + " TRANSFER_IN 100 1438.00");

        // lot fields on a buy; FIFO with lots; specified without lots
        ObjectNode bad = json.createObjectNode();
        bad.put("lotMode", "FIFO");
        bad.put("shares", 300);
        bad.put("amount", "4314.00");
        bad.put("tradeDate", "2026-11-05");
        assertThat(send(put(STOCKS + "/" + t1), bad, 400).get("details").get(0).get("message").asText())
                .isEqualTo("只有卖出可以选择批次");
        lots(fifo, a1, 100);
        assertThat(send(put(STOCKS + "/" + s), fifo, 400).get("details").get(0).get("message").asText())
                .isEqualTo("按 FIFO 时不能指定批次");
        // SPECIFIED without lots and without shares: the lots are missing, not the shares
        ObjectNode noLots = json.createObjectNode();
        noLots.put("lotMode", "SPECIFIED");
        noLots.put("amount", "700.00");
        noLots.put("tradedAtLocal", "2026-11-24T10:00");
        JsonNode noLotsErr = send(put(STOCKS + "/" + s), noLots, 400);
        assertThat(noLotsErr.get("details")).hasSize(1);
        assertThat(noLotsErr.get("details").get(0).get("field").asText()).isEqualTo("selectedLots");
        assertThat(noLotsErr.get("details").get(0).get("message").asText()).isEqualTo("请至少选择一个批次");
        assertThat(call(get(URI.create(STOCKS + "/" + t1 + "/lot-choices")), 422).get("message").asText())
                .isEqualTo("只有股票卖出可以修改所选批次");
    }

    /** Deleting a sale gives its lots back; deleting the selected lot first is rejected. */
    @Test
    void deleteSaleRestoresItsLots() throws Exception {
        scenarioQ();
        long buy = stock("BUY", 100, "500.00", "2026-11-24T09:00");
        long s = send(post(STOCKS), sell(0, "700.00", "2026-11-24T10:00", buy, 100), 201).get("id").asLong();
        rejected(call(delete(STOCKS + "/" + buy), 422), "STOCK_LOTS_INVALID",
                "删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 买入 2026-11-24 09:00 已被删除");
        JsonNode audit = getJson("/api/audit-log?objectType=STOCK_TRADE");
        assertThat(audit.get("totalItems").asInt()).isZero();
        call(delete(STOCKS + "/" + s), 204);
        JsonNode deleted = getJson("/api/audit-log?objectType=STOCK_TRADE").get("items").get(0);
        assertThat(deleted.get("before").get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM stock_sell_lot", Integer.class)).isZero();
        call(delete(STOCKS + "/" + buy), 204);
        assertThat(openLots()).containsExactly(t1 + " 300 4314.00", a1 + " 300 1800.00");
    }
}
