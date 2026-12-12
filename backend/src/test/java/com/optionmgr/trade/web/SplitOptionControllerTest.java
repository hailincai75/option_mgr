package com.optionmgr.trade.web;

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
 * FEAT-062 acceptance criteria (backend part): scenario P of the requirement on account 1 (ZEXA / ZEXA1 are
 * fictional). Clock 2026-12-08 10:00 New York unless a test moves it.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(com.optionmgr.account.DefaultAccountMockMvc.class)
class SplitOptionControllerTest {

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
        TestClock splitOptionTestClock() {
            return new TestClock();
        }
    }

    static final String SPLITS = "/api/stock-splits";
    static final String STOCKS = "/api/stock-trades";
    static final String TRADES = "/api/option-trades";
    static final String EXP = "2027-01-15";
    static final String OLD_5C = "ZEXA 2027-01-15 5 C";
    static final String NEW_5C = "ZEXA1 2027-01-15 5 C";

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    TestClock clock;

    private long c5;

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
        jdbc.update("DELETE FROM option_trade");
        jdbc.update("DELETE FROM cash_ledger_entry");
        jdbc.update("DELETE FROM cash_transfer");
        jdbc.update("DELETE FROM underlying_quote");
        jdbc.update("DELETE FROM option_quote");
        jdbc.update("DELETE FROM underlying_quote_close");
        jdbc.update("DELETE FROM option_quote_close");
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

    private static void rejected(JsonNode err, String code, String message) {
        assertThat(err.get("code").asText()).isEqualTo(code);
        assertThat(err.get("message").asText()).isEqualTo(message);
    }

    private void deposit(String amount) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("type", "DEPOSIT");
        n.put("amount", amount);
        n.put("occurredAtLocal", "2026-10-01T00:00");
        send(post("/api/cash/transfers"), n, 201);
    }

    private long transferIn(int shares, String amount) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("type", "TRANSFER_IN");
        n.put("symbol", "ZEXA");
        n.put("shares", shares);
        n.put("amount", amount);
        n.put("tradeDate", "2026-10-01");
        return send(post(STOCKS), n, 201).get("id").asLong();
    }

    private ObjectNode option(String action, String strike, String type, int contracts, String net, String time) {
        return option("ZEXA", action, strike, type, contracts, net, time);
    }

    private ObjectNode option(String symbol, String action, String strike, String type, int contracts, String net,
                              String time) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", EXP);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("action", action);
        n.put("contracts", contracts);
        n.put("netAmount", net);
        n.put("tradedAtLocal", time);
        return n;
    }

    private ObjectNode adj(String strike, String type, String newSymbol) {
        ObjectNode n = json.createObjectNode();
        n.put("expirationDate", EXP);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("newSymbol", newSymbol);
        return n;
    }

    private ObjectNode split(int oldR, int newR, ObjectNode... adjustments) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "ZEXA");
        n.put("effectiveDate", "2026-12-07");
        n.put("ratioOld", oldR);
        n.put("ratioNew", newR);
        ArrayNode a = n.putArray("optionAdjustments");
        for (ObjectNode x : adjustments) {
            a.add(x);
        }
        return n;
    }

    private JsonNode stockRow() throws Exception {
        for (JsonNode p : getJson("/api/stock-positions").get("positions")) {
            if (p.get("symbol").asText().equals("ZEXA")) {
                return p;
            }
        }
        return null;
    }

    private JsonNode optionRow(String label) throws Exception {
        for (JsonNode p : getJson("/api/option-positions").get("positions")) {
            if (p.get("contractLabel").asText().equals(label)) {
                return p;
            }
        }
        return null;
    }

    private void price(String price) throws Exception {
        ObjectNode n = json.createObjectNode();
        n.put("price", price);
        send(put("/api/market-data/overrides/underlyings/ZEXA"), n, 200);
    }

    private static String valuation(JsonNode row) {
        return row.get("marketValue").asText() + " " + row.get("unrealizedPnl").asText() + " "
                + row.get("valuationSource").asText() + " " + row.get("valuationLabel").asText();
    }

    private String cash() throws Exception {
        JsonNode s = getJson("/api/cash/summary");
        return s.get("totalCash").asText() + " / " + s.get("frozenCash").asText() + " / "
                + s.get("availableCash").asText();
    }

    /** Scenario P: transfer 100 ZEXA (1,000.00), STO ZEXA 2027-01-15 5C net 13.80. */
    private void scenarioP() throws Exception {
        transferIn(100, "1000.00");
        c5 = send(post(TRADES), option("STO", "5", "CALL", 1, "13.80", "2026-11-25T10:00"), 201).get("id").asLong();
    }

    private JsonNode recordSplit() throws Exception {
        return send(post(SPLITS), split(8, 1, adj("5", "CALL", "ZEXA1")), 201);
    }

    // ---------------------------------------------------------------- AC

    @Test
    void ac1_previewListsTheAffectedPositionWithDefaults() throws Exception {
        scenarioP();
        ObjectNode body = split(8, 1);
        body.remove("optionAdjustments");
        JsonNode p = send(post(SPLITS + "/preview"), body, 200);
        assertThat(p.get("sharesAfter").asLong()).isEqualTo(12);
        JsonNode o = p.get("options").get(0);
        assertThat(o.get("contractLabel").asText()).isEqualTo(OLD_5C);
        assertThat(o.get("direction").asText()).isEqualTo("SHORT");
        assertThat(o.get("openingNetTotal").asText()).isEqualTo("13.80");
        assertThat(o.get("averageNetPerContract").asText()).isEqualTo("13.80");
        assertThat(o.get("newSymbol").asText()).isEqualTo("ZEXA1");
        assertThat(o.get("newSymbolDefault").asText()).isEqualTo("ZEXA1");
        assertThat(o.get("newSymbolProblem").isNull()).isTrue();
        assertThat(o.get("newContractLabel").asText()).isEqualTo(NEW_5C);
        assertThat(o.get("deliverableSharesPerContract").asInt()).isEqualTo(12);
        assertThat(o.get("coveredShares").asLong()).isEqualTo(12);
        assertThat(o.get("lots").get(0).get("tradeId").asLong()).isEqualTo(c5);
        assertThat(o.get("lots").get(0).get("adjustedTradeId").isNull()).isTrue();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_trade", Integer.class)).isEqualTo(1);
    }

    @Test
    void ac2_saveRemovesAndCarriesTheShortCall() throws Exception {
        scenarioP();
        String cashBefore = cash();
        rejected(send(post(SPLITS), split(8, 1), 422), "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED",
                "请填写 ZEXA 2027-01-15 5C 调整后的代码");
        JsonNode s = recordSplit();
        JsonNode o = s.get("split").get("options").get(0);
        long removeId = o.get("removeTradeId").asLong();
        long openId = o.get("lots").get(0).get("adjustedTradeId").asLong();
        assertThat(o.get("adjustedContractId").isNull()).isFalse();
        assertThat(openId).isGreaterThan(removeId);

        JsonNode stock = stockRow();
        assertThat(stock.get("shares").asLong()).isEqualTo(12);
        assertThat(stock.get("coveredShares").asLong()).isEqualTo(12);
        assertThat(stock.get("availableShares").asLong()).isEqualTo(0);
        assertThat(optionRow(OLD_5C)).isNull();
        JsonNode row = optionRow(NEW_5C);
        assertThat(row.get("adjusted").asBoolean()).isTrue();
        assertThat(row.get("averageNetPerContract").asText()).isEqualTo("13.80");
        assertThat(row.get("lots").get(0).get("action").asText()).isEqualTo("SPLIT_OPEN");
        assertThat(row.get("lots").get(0).get("tradedAtLocal").asText()).isEqualTo("2026-11-25T10:00:00");
        assertThat(row.get("lots").get(0).get("carriedFrom").get("tradeId").asLong()).isEqualTo(c5);
        assertThat(row.get("lots").get(0).get("requiredShares").asLong()).isEqualTo(12);
        assertThat(row.get("assignable").asBoolean()).isFalse();
        assertThat(row.get("expirationAdjustable").asBoolean()).isFalse();
        assertThat(row.get("greeks").get("status").asText()).isEqualTo("NOT_APPLICABLE");
        assertThat(row.get("greeks").get("label").asText()).isEqualTo("—");
        assertThat(row.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金）");

        JsonNode remove = getJson(TRADES + "/" + removeId);
        assertThat(remove.get("action").asText()).isEqualTo("SPLIT_REMOVE");
        assertThat(remove.get("realizedPnl").asText()).isEqualTo("0.00");
        assertThat(remove.get("adjustedContract").get("contractLabel").asText()).isEqualTo(NEW_5C);
        JsonNode open = getJson(TRADES + "/" + openId);
        assertThat(open.get("carriedFrom").get("tradedAtLocal").asText()).isEqualTo("2026-11-25T10:00:00");
        assertThat(open.get("deliverableSymbol").asText()).isEqualTo("ZEXA");
        assertThat(getJson(TRADES + "?symbol=ZEXA&size=100").get("items")).hasSize(3);
        assertThat(getJson("/api/closed-trades").get("filteredCount").asInt()).isZero();
        assertThat(cash()).isEqualTo(cashBefore);
        // GET of the split carries the same options
        assertThat(getJson(SPLITS + "/" + s.get("id").asLong()).get("split").get("options").get(0)
                .get("removeTradeId").asLong()).isEqualTo(removeId);
    }

    @Test
    void ac3_adjustedCallCoversTheDeliverableShares() throws Exception {
        scenarioP();
        recordSplit();
        ObjectNode sell = json.createObjectNode();
        sell.put("type", "SELL");
        sell.put("symbol", "ZEXA");
        sell.put("shares", 1);
        sell.put("amount", "40.00");
        sell.put("tradedAtLocal", "2026-12-08T09:45");
        assertThat(send(post(STOCKS), sell, 422).get("code").asText()).isEqualTo("COVERAGE_INSUFFICIENT");
        rejected(send(post(TRADES), option("STO", "10", "CALL", 1, "5.00", "2026-12-08T09:45"), 422),
                "COVERAGE_INSUFFICIENT", "需要 100 股 ZEXA，可用 0 股（持有 12 股，其中 12 股已覆盖其它 call）");
    }

    @Test
    void ac4_ac5_valuedByTheDeliverable() throws Exception {
        scenarioP();
        recordSplit();
        assertThat(optionRow(NEW_5C).get("unrealizedStatus").asText()).isEqualTo("NO_QUOTE");
        price("40.00");
        JsonNode row = optionRow(NEW_5C);
        assertThat(valuation(row)).isEqualTo("0.00 13.80 DELIVERABLE 按交割物估值、交割现金未定");
        assertThat(row.get("unrealizedPnlPercent").asText()).isEqualTo("100.00");
        // FEAT-063 AC 9: the pnl-summary snapshot uses the same valuation as the positions page / unrealized-summary
        JsonNode pnlUnrealized = getJson("/api/pnl-summary").get("unrealized");
        assertThat(pnlUnrealized.at("/option/unrealizedPnl").asText()).isEqualTo("13.80");
        assertThat(pnlUnrealized.get("total"))
                .isEqualTo(getJson("/api/positions/unrealized-summary").get("total"));
        assertThat(row.get("underlyingQuote").get("symbol").asText()).isEqualTo("ZEXA");
        price("45.00");
        assertThat(valuation(optionRow(NEW_5C))).isEqualTo("-40.00 -26.20 DELIVERABLE 按交割物估值、交割现金未定");
        price("40.00");

        ObjectNode cash = json.createObjectNode();
        cash.put("symbol", "ZEXA1");
        cash.put("expirationDate", EXP);
        cash.put("strike", "5");
        cash.put("optionType", "CALL");
        cash.put("deliverableCashPerContract", "22.50");
        JsonNode a = send(put("/api/adjusted-contracts/deliverable-cash"), cash, 200);
        assertThat(a.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金 22.50）");
        assertThat(a.get("hasAuditLog").asBoolean()).isTrue();
        assertThat(valuation(optionRow(NEW_5C))).isEqualTo("-2.50 11.30 DELIVERABLE 按交割物估值");
        JsonNode audit = getJson("/api/audit-log?objectType=ADJUSTED_CONTRACT&objectId=" + a.get("id").asLong());
        assertThat(audit.get("items").get(0).get("changes").get(0).get("before").asText()).isEqualTo("—");
        assertThat(audit.get("items").get(0).get("changes").get(0).get("after").asText()).isEqualTo("22.50");
        send(put("/api/adjusted-contracts/deliverable-cash"), cash, 200);
        assertThat(getJson("/api/audit-log?objectType=ADJUSTED_CONTRACT&objectId=" + a.get("id").asLong())
                .get("items")).hasSize(1);
        cash.remove("deliverableCashPerContract");
        assertThat(send(put("/api/adjusted-contracts/deliverable-cash"), cash, 400).get("details").get(0)
                .get("message").asText()).isEqualTo("请填写每张交割现金");
        cash.put("symbol", "ZEXA");
        cash.put("deliverableCashPerContract", "1.00");
        rejected(send(put("/api/adjusted-contracts/deliverable-cash"), cash, 422), "ADJUSTED_CONTRACT_NOT_FOUND",
                "该账户没有调整后合约 ZEXA 2027-01-15 5C");

        ObjectNode mark = json.createObjectNode();
        mark.put("symbol", "ZEXA1");
        mark.put("expirationDate", EXP);
        mark.put("strike", "5");
        mark.put("optionType", "CALL");
        mark.put("mark", "0.10");
        send(put("/api/market-data/overrides/options"), mark, 200);
        assertThat(valuation(optionRow(NEW_5C))).isEqualTo("-10.00 3.80 MANUAL_MARK 手动 mark");
        JsonNode greeks = getJson("/api/positions/greeks-summary");
        assertThat(greeks.get("portfolio").get("excludedLabel").asText()).isEqualTo("1 个调整后合约不算 Greeks，未计入");
        assertThat(greeks.get("groups").get(0).get("adjustedCount").asInt()).isEqualTo(1);
    }

    @Test
    void ac6_closeAndExpireUseTheCarriedNet_assignmentRejected() throws Exception {
        scenarioP();
        recordSplit();
        ObjectNode assign = json.createObjectNode();
        assign.put("symbol", "ZEXA1");
        assign.put("expirationDate", EXP);
        assign.put("strike", "5");
        assign.put("optionType", "CALL");
        assign.put("contracts", 1);
        assign.put("assignmentDate", "2026-12-08");
        assign.put("assignmentFee", "0.00");
        rejected(send(post(TRADES + "/assignments"), assign, 422), "OPTION_ADJUSTED_NOT_DELIVERABLE",
                "ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权");
        rejected(send(post(TRADES), option("ZEXA1", "STO", "5", "CALL", 1, "1.00", "2026-12-08T09:45"), 422),
                "OPTION_ADJUSTED_CONTRACT_OPEN", "ZEXA1 2027-01-15 5C 是拆股 / 合股调整后的合约，不能新开仓");

        JsonNode btc = send(post(TRADES + "/closes"),
                option("ZEXA1", "BTC", "5", "CALL", 1, "5.00", "2026-12-08T09:45"), 201);
        assertThat(btc.get("realizedPnl").asText()).isEqualTo("8.80");
        assertThat(btc.get("coveredLots").get(0).get("action").asText()).isEqualTo("SPLIT_OPEN");
        assertThat(stockRow().get("availableShares").asLong()).isEqualTo(12);
        JsonNode pnl = getJson("/api/pnl-summary");
        assertThat(pnl.get("bySymbol").get(0).get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(getJson("/api/closed-trades?symbol=ZEXA").get("items").get(0).get("deliverableSymbol").asText())
                .isEqualTo("ZEXA");
        call(delete(TRADES + "/" + btc.get("id").asLong()), 204);

        clock.set(Instant.parse("2027-01-15T22:30:00Z"));
        ObjectNode exp = json.createObjectNode();
        exp.put("symbol", "ZEXA1");
        exp.put("expirationDate", EXP);
        exp.put("strike", "5");
        exp.put("optionType", "CALL");
        exp.put("contracts", 1);
        assertThat(send(post(TRADES + "/expirations"), exp, 201).get("realizedPnl").asText()).isEqualTo("13.80");
    }

    @Test
    void ac7_putsCarryFrozenCash() throws Exception {
        deposit("1000.00");
        transferIn(16, "160.00");
        send(post(TRADES), option("STO", "5", "PUT", 1, "20.00", "2026-11-25T10:00"), 201);
        send(post(TRADES), option("BTO", "3", "PUT", 1, "8.00", "2026-11-25T10:05"), 201);
        assertThat(cash()).isEqualTo("1012.00 / 500.00 / 512.00");
        JsonNode s = send(post(SPLITS), split(8, 1, adj("3", "PUT", "ZEXA1"), adj("5", "PUT", "ZEXA1")), 201);
        JsonNode opts = s.get("split").get("options");
        assertThat(opts.get(1).get("frozenCash").asText()).isEqualTo("500.00");
        assertThat(opts.get(0).get("direction").asText()).isEqualTo("LONG");
        assertThat(stockRow().get("shares").asLong()).isEqualTo(2);
        assertThat(cash()).isEqualTo("1012.00 / 500.00 / 512.00");
        price("40.00");
        JsonNode p5 = optionRow("ZEXA1 2027-01-15 5 P");
        assertThat(valuation(p5)).isEqualTo("-20.00 0.00 DELIVERABLE 按交割物估值、交割现金未定");
        assertThat(p5.get("frozenCash").asText()).isEqualTo("500.00");
        assertThat(valuation(optionRow("ZEXA1 2027-01-15 3 P"))).isEqualTo("0.00 -8.00 DELIVERABLE 按交割物估值、交割现金未定");
        // closing the carried short put releases its collateral
        send(post(TRADES + "/closes"), option("ZEXA1", "BTC", "5", "PUT", 1, "1.00", "2026-12-08T09:45"), 201);
        assertThat(cash()).isEqualTo("1011.00 / 0.00 / 1011.00");
    }

    @Test
    void ac8_forwardSplitDoublesTheDeliverable() throws Exception {
        scenarioP();
        JsonNode s = send(post(SPLITS), split(1, 2, adj("5", "CALL", "ZEXA1")), 201);
        assertThat(s.get("split").get("options").get(0).get("deliverableSharesPerContract").asInt()).isEqualTo(200);
        JsonNode row = optionRow(NEW_5C);
        assertThat(row.get("lots").get(0).get("requiredShares").asLong()).isEqualTo(200);
        assertThat(stockRow().get("coveredShares").asLong()).isEqualTo(200);
        assertThat(send(post(SPLITS), split(1, 2, adj("5", "CALL", "ZEXA")), 400).get("details").get(0)
                .get("message").asText()).isEqualTo("调整后代码不能与标的相同");
        // a blank newSymbol is a 400 in preview and save alike (omit the item to get the default in preview)
        JsonNode blank = send(post(SPLITS + "/preview"), split(1, 2, adj("5", "CALL", "  ")), 400).get("details").get(0);
        assertThat(blank.get("field").asText()).isEqualTo("optionAdjustments[0].newSymbol");
        assertThat(blank.get("message").asText()).isEqualTo("请填写 ZEXA 2027-01-15 5C 调整后的代码");
    }

    @Test
    void ac9_lockedRecordsAndDelete() throws Exception {
        scenarioP();
        JsonNode s = recordSplit();
        long splitId = s.get("id").asLong();
        JsonNode o = s.get("split").get("options").get(0);
        long openId = o.get("lots").get(0).get("adjustedTradeId").asLong();
        rejected(send(post(TRADES), option("STO", "7", "PUT", 1, "1.00", "2026-12-07T09:00"), 422),
                "STOCK_SPLIT_LOCKED", "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 "
                        + "ZEXA 期权记录；如需更正，请先删除该记录");
        rejected(call(delete(TRADES + "/" + c5), 422), "STOCK_SPLIT_LOCKED",
                "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 "
                        + "ZEXA 期权记录；如需更正，请先删除该记录");
        rejected(call(delete(TRADES + "/" + openId), 422), "OPTION_TRADE_FROM_SPLIT",
                "该记录由拆股 / 合股生成，请删除对应的拆股 / 合股记录");

        clock.set(Instant.parse("2027-01-15T22:30:00Z"));
        ObjectNode exp = json.createObjectNode();
        exp.put("symbol", "ZEXA1");
        exp.put("expirationDate", EXP);
        exp.put("strike", "5");
        exp.put("optionType", "CALL");
        exp.put("contracts", 1);
        long expId = send(post(TRADES + "/expirations"), exp, 201).get("id").asLong();
        rejected(call(delete(SPLITS + "/" + splitId), 422), "STOCK_SPLIT_ADJUSTED_OPTION_USED",
                "请先删除 ZEXA1 2027-01-15 5C 的到期作废");
        call(delete(TRADES + "/" + expId), 204);
        clock.set(NOW);

        call(delete(SPLITS + "/" + splitId), 204);
        assertThat(stockRow().get("shares").asLong()).isEqualTo(100);
        JsonNode row = optionRow(OLD_5C);
        assertThat(row.get("lots").get(0).get("tradeId").asLong()).isEqualTo(c5);
        assertThat(row.get("lots").get(0).get("requiredShares").asLong()).isEqualTo(100);
        assertThat(optionRow(NEW_5C)).isNull();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_trade", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_contract_adjustment", Integer.class)).isZero();
        JsonNode audit = getJson("/api/audit-log?objectType=STOCK_TRADE&objectId=" + splitId);
        assertThat(audit.get("items").get(0).get("before").get("options").get(0).get("newContractLabel").asText())
                .isEqualTo(NEW_5C);
    }

    @Test
    void laterRecordsOnAnAffectedContractBlockTheSplit() throws Exception {
        scenarioP();
        send(post(TRADES + "/closes"), option("BTC", "5", "CALL", 1, "5.00", "2026-12-07T10:00"), 201);
        send(post(TRADES), option("STO", "5", "CALL", 1, "6.00", "2026-12-07T11:00"), 201);
        // the 5C position is open at the split point (09:30) and has later records
        JsonNode err = send(post(SPLITS), split(8, 1, adj("5", "CALL", "ZEXA1")), 422);
        assertThat(err.get("code").asText()).isEqualTo("STOCK_SPLIT_LATER_OPTION_RECORDS");
        assertThat(err.get("message").asText()).startsWith(
                "记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2027-01-15 5C 移到调整后合约，但该合约之后还有记录");
    }
}
