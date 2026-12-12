package com.optionmgr.stock.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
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
 * FEAT-028 acceptance criteria (backend part), scenario S of the requirement on account 1. ZEXA is a fictional
 * ticker; the clock is 2026-12-08 10:00 New York unless a test moves it.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(com.optionmgr.account.DefaultAccountMockMvc.class)
class StockSplitControllerTest {

    static final Instant NOW = Instant.parse("2026-12-08T15:00:00Z");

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
        TestClock stockSplitTestClock() {
            return new TestClock();
        }
    }

    static final String SPLITS = "/api/stock-splits";
    static final String STOCKS = "/api/stock-trades";
    static final String TRADES = "/api/option-trades";
    static final String LOCKED = "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA "
            + "股票记录；如需更正，请先删除该记录";

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestClock clock;

    private long t1;
    private long t2;
    private long s1;

    @BeforeEach
    void setUp() {
        cleanUp();
        clock.set(NOW);
    }

    @AfterEach
    void tearDown() {
        cleanUp();
    }

    void cleanUp() {
        jdbc.update("DELETE FROM audit_record");
        jdbc.update("DELETE FROM stock_sell_lot");
        jdbc.update("DELETE FROM option_contract_adjustment");
        jdbc.update("DELETE FROM option_close_lot");
        jdbc.update("DELETE FROM option_trade WHERE carried_from_trade_id IS NOT NULL");
        jdbc.update("DELETE FROM stock_trade WHERE split_trade_id IS NOT NULL");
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
        MvcResult r = mvc.perform(req.header("X-Account-Id", "1")).andReturn();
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
    }

    private void deposit(String amount, String nyTime) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("type", "DEPOSIT");
        n.put("amount", amount);
        n.put("occurredAtLocal", nyTime);
        send(post("/api/cash/transfers"), n, 201);
    }

    private ObjectNode stockBody(String type, int shares, String amount, String time) {
        ObjectNode n = json.createObjectNode();
        n.put("type", type);
        n.put("symbol", "ZEXA");
        n.put("shares", shares);
        n.put("amount", amount);
        n.put(type.equals("TRANSFER_IN") ? "tradeDate" : "tradedAtLocal", time);
        return n;
    }

    private long stock(String type, int shares, String amount, String time) throws Exception {
        return send(post(STOCKS), stockBody(type, shares, amount, time), 201).get("id").asLong();
    }

    private ObjectNode split(String date, int oldR, int newR) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "ZEXA");
        n.put("effectiveDate", date);
        n.put("ratioOld", oldR);
        n.put("ratioNew", newR);
        return n;
    }

    private long recordSplit(int oldR, int newR) throws Exception {
        return send(post(SPLITS), split("2026-12-07", oldR, newR), 201).get("id").asLong();
    }

    private ObjectNode cash(String amount, String date) {
        ObjectNode n = json.createObjectNode();
        n.put("amount", amount);
        n.put("receivedDate", date);
        return n;
    }

    private ObjectNode option(String action, String strike, String type, int contracts, String net, String time) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "ZEXA");
        n.put("expirationDate", "2026-12-18");
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("action", action);
        n.put("contracts", contracts);
        n.put("netAmount", net);
        n.put("tradedAtLocal", time);
        return n;
    }

    private JsonNode zexa() throws Exception {
        for (JsonNode p : getJson("/api/stock-positions").get("positions")) {
            if (p.get("symbol").asText().equals("ZEXA")) {
                return p;
            }
        }
        return null;
    }

    private String available() throws Exception {
        return getJson("/api/cash/summary").get("availableCash").asText();
    }

    private int stockRows() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM stock_trade", Integer.class);
    }

    /** Scenario S. */
    private void scenarioS() throws Exception {
        deposit("5000.00", "2026-10-01T00:00");
        t1 = stock("TRANSFER_IN", 100, "1000.00", "2026-10-01");
        t2 = stock("BUY", 34, "272.00", "2026-11-10T10:00");
        s1 = stock("SELL", 10, "120.00", "2026-11-20T10:00");
    }

    // ---------------------------------------------------------------- AC

    @Test
    void ac1_previewShowsTheAdjustmentAndStoresNothing() throws Exception {
        scenarioS();
        JsonNode p = send(post(SPLITS + "/preview"), split("2026-12-07", 8, 1), 200);
        assertThat(p.get("ratioLabel").asText()).isEqualTo("合股 8 : 1");
        assertThat(p.get("effectiveAt").asText()).isEqualTo("2026-12-07T14:30:00Z");
        assertThat(p.get("sharesBefore").asInt()).isEqualTo(124);
        assertThat(p.get("sharesAfter").asInt()).isEqualTo(15);
        assertThat(p.get("fraction").get("fractionalShares").asText()).isEqualTo("0.5000");
        assertThat(p.get("fraction").get("cost").asText()).isEqualTo("39.13");
        assertThat(p.get("fraction").get("status").isNull()).isTrue();
        JsonNode lot1 = p.get("lots").get(0);
        assertThat(lot1.get("tradeId").asLong()).isEqualTo(t1);
        assertThat(lot1.get("sharesBefore").asInt()).isEqualTo(90);
        assertThat(lot1.get("sharesAfter").asInt()).isEqualTo(11);
        assertThat(lot1.get("costAfter").asText()).isEqualTo("860.87");
        assertThat(lot1.get("costPerShareAfter").asText()).isEqualTo("78.2609");
        JsonNode lot2 = p.get("lots").get(1);
        assertThat(lot2.get("sharesAfter").asInt()).isEqualTo(4);
        assertThat(lot2.get("costPerShareAfter").asText()).isEqualTo("68.0000");
        assertThat(stockRows()).isEqualTo(3);
    }

    @Test
    void ac2_reverseSplitLeavesAPendingFraction() throws Exception {
        scenarioS();
        JsonNode before = getJson(STOCKS + "/" + t1);
        JsonNode created = send(post(SPLITS), split("2026-12-07", 8, 1), 201);
        long id = created.get("id").asLong();
        assertThat(created.get("type").asText()).isEqualTo("SPLIT");
        assertThat(created.get("shares").isNull()).isTrue();
        assertThat(created.get("split").get("fraction").get("status").asText()).isEqualTo("PENDING");

        JsonNode z = zexa();
        assertThat(z.get("shares").asInt()).isEqualTo(15);
        assertThat(z.get("totalCost").asText()).isEqualTo("1132.87");
        assertThat(z.get("averageCost").asText()).isEqualTo("75.5247");
        assertThat(z.get("pendingFractionalShares").asText()).isEqualTo("0.5000");
        JsonNode pending = z.get("pendingFractions").get(0);
        assertThat(pending.get("splitTradeId").asLong()).isEqualTo(id);
        assertThat(pending.get("cost").asText()).isEqualTo("39.13");
        assertThat(pending.get("sourceLot").get("tradeId").asLong()).isEqualTo(t1);
        assertThat(available()).isEqualTo("4848.00");
        assertThat(getJson(STOCKS + "/" + t1)).isEqualTo(before);
        assertThat(getJson(SPLITS + "/" + id).get("id").asLong()).isEqualTo(id);
    }

    @Test
    void ac3_fractionCashCreateUpdateDelete() throws Exception {
        scenarioS();
        long id = recordSplit(8, 1);
        clock.set(Instant.parse("2026-12-11T15:00:00Z"));
        JsonNode settled = send(post(SPLITS + "/" + id + "/fraction-cash"), cash("46.00", "2026-12-10"), 201);
        assertThat(settled.get("type").asText()).isEqualTo("FRACTION_CASH");
        assertThat(settled.get("fractionalShares").asText()).isEqualTo("0.5000");
        assertThat(settled.get("soldCost").asText()).isEqualTo("39.13");
        assertThat(settled.get("realizedPnl").asText()).isEqualTo("6.87");
        assertThat(settled.get("splitTradeId").asLong()).isEqualTo(id);
        assertThat(available()).isEqualTo("4894.00");
        assertThat(zexa().get("pendingFractionalShares").isNull()).isTrue();
        JsonNode fraction = getJson(SPLITS + "/" + id).get("split").get("fraction");
        assertThat(fraction.get("status").asText()).isEqualTo("SETTLED");
        assertThat(fraction.get("cashAmount").asText()).isEqualTo("46.00");
        JsonNode closed = getJson("/api/closed-trades");
        assertThat(closed.toString()).contains("FRACTION_CASH");

        JsonNode updated = send(put(SPLITS + "/" + id + "/fraction-cash"), cash("40.00", "2026-12-10"), 200);
        assertThat(updated.get("realizedPnl").asText()).isEqualTo("0.87");
        assertThat(available()).isEqualTo("4888.00");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_record WHERE operation = 'UPDATE'", Integer.class))
                .isEqualTo(1);

        call(delete(SPLITS + "/" + id + "/fraction-cash"), 204);
        assertThat(available()).isEqualTo("4848.00");
        assertThat(zexa().get("pendingFractionalShares").asText()).isEqualTo("0.5000");
    }

    @Test
    void ac4_forwardSplitHasNoFraction() throws Exception {
        scenarioS();
        JsonNode created = send(post(SPLITS), split("2026-12-07", 1, 2), 201);
        assertThat(created.get("split").get("fraction").isNull()).isTrue();
        JsonNode z = zexa();
        assertThat(z.get("shares").asInt()).isEqualTo(248);
        assertThat(z.get("totalCost").asText()).isEqualTo("1172.00");
        assertThat(z.get("averageCost").asText()).isEqualTo("4.7258");
        assertThat(z.get("lots").get(0).get("remainingShares").asInt()).isEqualTo(180);
        assertThat(z.get("lots").get(1).get("remainingShares").asInt()).isEqualTo(68);
        assertThat(z.get("pendingFractions")).isEmpty();
        assertThat(available()).isEqualTo("4848.00");
    }

    @Test
    void ac5_everyShareBecomesAFraction_thenSettledAtALoss() throws Exception {
        deposit("100.00", "2026-10-01T00:00");
        stock("TRANSFER_IN", 5, "50.00", "2026-11-01");
        long id = recordSplit(8, 1);
        JsonNode positions = getJson("/api/stock-positions");
        JsonNode z = zexa();
        assertThat(z.get("shares").asInt()).isZero();
        assertThat(z.get("averageCost").isNull()).isTrue();
        assertThat(z.get("lots")).isEmpty();
        assertThat(z.get("pendingFractionalShares").asText()).isEqualTo("0.6250");
        assertThat(z.get("pendingFractions").get(0).get("cost").asText()).isEqualTo("50.00");
        assertThat(positions.get("positionCount").asInt()).isZero();

        JsonNode settled = send(post(SPLITS + "/" + id + "/fraction-cash"), cash("4.00", "2026-12-08"), 201);
        assertThat(settled.get("realizedPnl").asText()).isEqualTo("-46.00");
        assertThat(available()).isEqualTo("104.00");
        assertThat(zexa()).isNull();
    }

    @Test
    void ac6_openOptionAtTheSplitPointNeedsAnAdjustedSymbol() throws Exception {
        // FEAT-062 replaced R6: an open option at the split point now needs an adjusted symbol
        scenarioS();
        long sto = send(post(TRADES), option("STO", "10", "CALL", 1, "50.00", "2026-11-25T10:00"), 201)
                .get("id").asLong();
        rejected(send(post(SPLITS), split("2026-12-07", 8, 1), 422), "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED",
                "请填写 ZEXA 2026-12-18 10C 调整后的代码");
        assertThat(stockRows()).isEqualTo(3);

        long btc = send(post(TRADES + "/closes"), option("BTC", "10", "CALL", 1, "20.00", "2026-12-07T09:30"), 201)
                .get("id").asLong();
        assertThat(sto).isNotEqualTo(btc);
        recordSplit(8, 1);
        String locked = "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 "
                + "ZEXA 期权记录；如需更正，请先删除该记录";
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "20.00");
        edit.put("tradedAtLocal", "2026-12-07T09:31");
        rejected(send(put(TRADES + "/" + btc), edit, 422), "STOCK_SPLIT_LOCKED", locked);
        rejected(call(delete(TRADES + "/" + btc), 422), "STOCK_SPLIT_LOCKED", locked);
        send(post(TRADES), option("STO", "10", "PUT", 1, "30.00", "2026-12-07T10:00"), 201);
    }

    @Test
    void ac7_rejections() throws Exception {
        scenarioS();
        JsonNode r1 = send(post(SPLITS), split("2026-12-09", 8, 1), 400);
        assertThat(r1.get("details").get(0).get("field").asText()).isEqualTo("effectiveDate");
        JsonNode r5 = send(post(SPLITS), split("2026-12-07", 8, 8), 400);
        assertThat(r5.get("details").get(0).get("message").asText()).isEqualTo("比例两边须为 1–1000 的整数且不相等");
        clock.set(Instant.parse("2026-12-08T14:29:00Z"));
        JsonNode r2 = send(post(SPLITS), split("2026-12-08", 8, 1), 400);
        assertThat(r2.get("details").get(0).get("field").asText()).isEqualTo("effectiveDate");
        clock.set(NOW);
        long id = recordSplit(8, 1);
        rejected(send(post(SPLITS), split("2026-12-07", 2, 1), 422), "STOCK_SPLIT_DUPLICATE",
                "ZEXA 在 2026-12-07 已有拆股 / 合股记录");
        JsonNode r10 = send(post(SPLITS + "/" + id + "/fraction-cash"), cash("46.00", "2026-12-06"), 400);
        assertThat(r10.get("details").get(0).get("message").asText()).isEqualTo("零股到账日期不能早于生效日（2026-12-07）");
        assertThat(stockRows()).isEqualTo(4);
    }

    @Test
    void ac8_recordsAtOrBeforeTheSplitAreLocked_laterSalesUseAdjustedLots() throws Exception {
        scenarioS();
        recordSplit(8, 1);
        rejected(send(post(STOCKS), stockBody("BUY", 8, "80.00", "2026-12-01T10:00"), 422), "STOCK_SPLIT_LOCKED",
                LOCKED);
        rejected(send(post(STOCKS), stockBody("SELL", 1, "80.00", "2026-12-07T09:30"), 422), "STOCK_SPLIT_LOCKED",
                LOCKED);
        rejected(send(put(STOCKS + "/" + s1), stockBody("SELL", 9, "120.00", "2026-11-20T10:00"), 422),
                "STOCK_SPLIT_LOCKED", LOCKED);
        rejected(call(delete(STOCKS + "/" + t2), 422), "STOCK_SPLIT_LOCKED", LOCKED);

        JsonNode sale = send(post(STOCKS), stockBody("SELL", 15, "1500.00", "2026-12-07T10:00"), 201);
        assertThat(sale.get("soldLots").get(0).get("tradeId").asLong()).isEqualTo(t1);
        assertThat(sale.get("soldLots").get(0).get("shares").asInt()).isEqualTo(11);
        assertThat(sale.get("soldLots").get(0).get("cost").asText()).isEqualTo("860.87");
        assertThat(sale.get("soldLots").get(1).get("shares").asInt()).isEqualTo(4);
        assertThat(zexa().get("pendingFractionalShares").asText()).isEqualTo("0.5000");
        JsonNode tooMany = send(put(STOCKS + "/" + sale.get("id").asLong()),
                stockBody("SELL", 16, "1500.00", "2026-12-07T10:00"), 422);
        assertThat(tooMany.get("code").asText()).isEqualTo("SHARES_INSUFFICIENT");
    }

    @Test
    void ac9_deleteSplitOnlyWhenLatestAndUnsettled() throws Exception {
        scenarioS();
        long id = recordSplit(8, 1);
        long sale = stock("SELL", 5, "500.00", "2026-12-08T10:00");
        rejected(call(delete(SPLITS + "/" + id), 422), "STOCK_SPLIT_NOT_DELETABLE",
                "只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-08 10:00 卖出 5 股）");
        call(delete(STOCKS + "/" + sale), 204);
        send(post(SPLITS + "/" + id + "/fraction-cash"), cash("46.00", "2026-12-08"), 201);
        rejected(call(delete(SPLITS + "/" + id), 422), "STOCK_SPLIT_FRACTION_SETTLED",
                "请先删除 ZEXA 的零股入账（2026-12-08 46.00）");
        call(delete(SPLITS + "/" + id + "/fraction-cash"), 204);
        call(delete(SPLITS + "/" + id), 204);
        JsonNode z = zexa();
        assertThat(z.get("shares").asInt()).isEqualTo(124);
        assertThat(z.get("totalCost").asText()).isEqualTo("1172.00");
        assertThat(z.get("pendingFractions")).isEmpty();
        assertThat(available()).isEqualTo("4848.00");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM audit_record WHERE operation = 'DELETE' "
                + "AND object_id = ?", Integer.class, id)).isEqualTo(1);
    }

    @Test
    void ac10_lotsCarryTheirSplitAdjustments() throws Exception {
        scenarioS();
        long id = recordSplit(8, 1);
        JsonNode lot = zexa().get("lots").get(0);
        assertThat(lot.get("remainingShares").asInt()).isEqualTo(11);
        assertThat(lot.get("costPerShare").asText()).isEqualTo("78.2609");
        assertThat(lot.get("originalShares").asInt()).isEqualTo(100);
        JsonNode adj = lot.get("splitAdjustments").get(0);
        assertThat(adj.get("splitTradeId").asLong()).isEqualTo(id);
        assertThat(adj.get("ratioLabel").asText()).isEqualTo("合股 8 : 1");
        assertThat(adj.get("sharesBefore").asInt()).isEqualTo(90);
        assertThat(adj.get("sharesAfter").asInt()).isEqualTo(11);
        // all accounts: shown, write rejected
        MvcResult r = mvc.perform(post(SPLITS).header("X-Account-Id", "ALL").contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(split("2026-12-07", 1, 2)))).andReturn();
        assertThat(r.getResponse().getStatus()).isEqualTo(400);
        assertThat(r.getResponse().getContentAsString(StandardCharsets.UTF_8)).contains("ALL_ACCOUNTS_READ_ONLY");
    }

    @Test
    void generalStockEndpointsRejectSplitRecords() throws Exception {
        scenarioS();
        long id = recordSplit(8, 1);
        JsonNode err = call(delete(STOCKS + "/" + id), 422);
        assertThat(err.get("code").asText()).isEqualTo("STOCK_TRADE_FROM_SPLIT");
        JsonNode bad = send(post(STOCKS), stockBody("SPLIT", 1, "1.00", "2026-12-07T10:00"), 400);
        assertThat(bad.get("details").get(0).get("field").asText()).isEqualTo("type");
    }
}
