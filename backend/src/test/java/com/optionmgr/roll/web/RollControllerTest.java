package com.optionmgr.roll.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.common.time.MarketTime;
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

/** FEAT-024 acceptance criteria (backend) through the HTTP API: scenario R. Fictional tickers, manual marks only. */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
class RollControllerTest {

    static final String ROLLS = "/api/option-rolls";

    static final class MovableClock extends Clock {
        volatile Instant now;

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
        MovableClock rollTestClock() {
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

    /** Trade ids by the scenario's names. */
    final Map<String, Long> id = new HashMap<>();
    long b;

    @BeforeEach
    void setUp() {
        clean();
        at("2026-12-28T10:00:00");
    }

    @AfterEach
    void clean() {
        for (String sql : List.of("option_roll_link", "audit_record_object", "audit_record", "stock_sell_lot",
                "option_contract_adjustment", "expiration_adjustment", "option_close_lot",
                "stock_trade WHERE split_trade_id IS NOT NULL",
                "stock_trade", "option_trade WHERE carried_from_trade_id IS NOT NULL", "option_trade",
                "cash_ledger_entry", "cash_transfer", "cash_account WHERE id <> 1", "account WHERE id <> 1",
                "underlying_quote", "option_quote", "underlying_quote_close", "option_quote_close")) {
            jdbc.update("DELETE FROM " + sql);
        }
    }

    // ---------------------------------------------------------------- scenario R

    void accountA() throws Exception {
        send(1, post("/api/cash/transfers"), body("type", "DEPOSIT", "amount", "50000.00", "occurredAtLocal",
                "2026-10-01T09:00"), 201);
        stock(1, "ZEXA", 300, "15000.00");
        stock(1, "IXQZ", 300, "9000.00");
        open(1, "Z1", "STO 1 ZEXA 2026-11-20 50C", "85.35", "10-20 10:00");
        open(1, "Z0", "STO 1 ZEXA 2027-02-19 60C", "70.35", "11-02 10:00");
        close(1, "Z2", "BTC 1 ZEXA 2026-11-20 50C", "120.65", "11-18 10:00", "Z1");
        open(1, "Z3", "STO 1 ZEXA 2026-12-18 52C", "150.35", "11-18 10:05");
        open(1, "Z4", "STO 1 ZEXA 2027-01-15 52C", "190.35", "12-16 10:00");
        close(1, "Z5", "BTC 1 ZEXA 2026-12-18 52C", "60.65", "12-16 10:08", "Z3");
        open(1, "B1", "STO 1 QRTV 2026-11-20 45P", "60.35", "11-02 10:05");
        close(1, "B2", "BTC 1 QRTV 2026-11-20 45P", "90.65", "11-16 10:00", "B1");
        open(1, "B3", "STO 1 QRTV 2026-12-18 44P", "110.35", "11-24 10:00");
        id.put("B4", send(1, post("/api/option-trades/assignments"), body("symbol", "QRTV", "expirationDate",
                "2026-12-18", "strike", "44", "optionType", "PUT", "contracts", 1, "assignmentDate", "2026-12-18"),
                201).get("id").asLong());
        open(1, "B5", "STO 1 QRTV 2027-01-15 46C", "95.35", "12-21 10:00");
        open(1, "C1", "STO 3 IXQZ 2026-11-20 30C", "180.00", "11-03 10:00");
        close(1, "C2", "BTC 3 IXQZ 2026-11-20 30C", "240.00", "11-17 10:00", "C1");
        open(1, "C3", "STO 1 IXQZ 2026-12-18 31C", "76.00", "11-25 10:00");
        open(1, "C3b", "STO 1 IXQZ 2026-12-18 31C", "74.00", "11-25 10:01");
        close(1, "C4", "BTC 1 IXQZ 2026-12-18 31C", "40.00", "12-14 10:00", "C3");
        close(1, "C5", "BTC 1 IXQZ 2026-12-18 31C", "30.00", "12-16 10:00", "C3b");
        open(1, "C6", "STO 3 IXQZ 2027-01-15 32C", "210.00", "12-16 10:10");
        send(1, put("/api/market-data/overrides/underlyings/ZEXA"), body("price", "50.00"), 200);
        mark("ZEXA", "2027-01-15", "52", "1.20");
        mark("ZEXA", "2027-02-19", "60", "0.50");
        mark("IXQZ", "2027-01-15", "32", "0.50");
    }

    void accountB() throws Exception {
        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        send(b, post("/api/cash/transfers"), body("type", "DEPOSIT", "amount", "10000.00", "occurredAtLocal",
                "2026-10-01T09:00"), 201);
        stock(b, "QFZ", 800, "8000.00");
        open(b, "Y1", "STO 1 QFZ 2026-12-18 5C", "30.35", "11-04 10:00");
        close(b, "Y2", "BTC 1 QFZ 2026-12-18 5C", "20.65", "11-25 10:00", "Y1");
        open(b, "Y3", "STO 1 QFZ 2027-01-15 5C", "45.35", "11-25 10:05");
        Map<String, Object> split = body("symbol", "QFZ", "effectiveDate", "2026-12-07", "ratioOld", 8, "ratioNew", 1);
        split.put("optionAdjustments", List.of(body("expirationDate", "2027-01-15", "strike", "5", "optionType",
                "CALL", "newSymbol", "QFZ1")));
        id.put("split", send(b, post("/api/stock-splits"), split, 201).get("id").asLong());
        open(b, "X1", "STO 1 ZWLK 2026-11-20 20P", "55.35", "11-02 10:00");
        close(b, "X2", "BTC 1 ZWLK 2026-11-20 20P", "30.65", "11-16 10:00", "X1");
        open(b, "X3", "STO 1 ZWLK 2026-12-18 20P", "60.35", "11-16 10:05");
        open(b, "X4", "STO 1 ZWLK 2026-12-18 20P", "40.35", "11-30 10:00");
        send(b, post("/api/option-trades/expirations"), body("symbol", "ZWLK", "expirationDate", "2026-12-18",
                "strike", "20", "optionType", "PUT", "contracts", 2), 201);
    }

    void acceptance3Links() throws Exception {
        link("C2", "C3", "C3b");
        link("C4", "C6");
        link("C5", "C6");
    }

    // ---------------------------------------------------------------- acceptance

    @Test
    void ac1_autoChain() throws Exception {
        accountA();
        JsonNode list = send(1, get(ROLLS + "/chains"), null, 200);
        assertThat(list.get("asOfDate").asText()).isEqualTo("2026-12-28");
        assertThat(list.get("chains")).hasSize(1);
        JsonNode c = list.at("/chains/0");
        assertThat(summary(c)).isEqualTo("ZEXA 进行中 2 244.75 54.40 124.75 null");
        assertThat(c.get("chainId").asText()).isEqualTo("R" + id.get("Z1"));
        assertThat(c.get("status").asText()).isEqualTo("IN_PROGRESS");
        assertThat(c.get("endReason").isNull()).isTrue();
        assertThat(c.get("currentPnlStatus").asText()).isEqualTo("OK");
        assertThat(c.get("startDate").asText()).isEqualTo("2026-10-20");
        assertThat(c.get("endDate").isNull()).isTrue();
        assertThat(c.get("openContracts")).hasSize(1);
        assertThat(c.at("/openContracts/0/contractLabel").asText()).isEqualTo("ZEXA 2027-01-15 52 C");
        assertThat(c.at("/openContracts/0/direction").asText()).isEqualTo("SHORT");
        assertThat(c.at("/openContracts/0/contracts").asInt()).isEqualTo(1);
        assertThat(c.at("/openContracts/0/unrealizedPnl").asText()).isEqualTo("70.35");
        assertThat(rows(c)).containsExactly(
                "Z1 OPEN 1 85.35 null null null []",
                "Z2 CLOSE 1 -120.65 -35.30 1 29.70 [Z3 AUTO]",
                "Z3 OPEN 1 150.35 null 1 29.70 [Z2 AUTO]",
                "Z4 OPEN 1 190.35 null 2 129.70 [Z5 AUTO]",
                "Z5 CLOSE 1 -60.65 89.70 2 129.70 [Z4 AUTO]");
        assertThat(c.at("/rows/1/tradedAtLocal").asText()).isEqualTo("2026-11-18T10:00:00");
        // field-by-field correspondence with the trade
        JsonNode z2 = send(1, get("/api/option-trades/" + id.get("Z2")), null, 200);
        assertThat(c.at("/rows/1/cashChange")).isEqualTo(z2.get("cashChange"));
        assertThat(c.at("/rows/1/realizedPnl")).isEqualTo(z2.get("realizedPnl"));

        assertThat(send(1, get(ROLLS + "/chains?status=ENDED"), null, 200).get("chains")).isEmpty();
        assertThat(send(1, get(ROLLS + "/chains?status=IN_PROGRESS"), null, 200).get("chains")).hasSize(1);
        JsonNode e = send(1, get(ROLLS + "/chains?status=open"), null, 400);
        assertThat(e.get("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(e.at("/details/0/message").asText()).isEqualTo("状态只能是 ALL、IN_PROGRESS、ENDED");
    }

    @Test
    void ac2_suggestionConfirmed_assigned() throws Exception {
        accountA();
        assertThat(suggestions(1)).containsExactly("B2 [B3]", "C2 [C3, C3b]", "C4 [C6]", "C5 [C6]");
        link("B2", "B3");
        JsonNode c = chain(1, "QRTV");
        assertThat(summary(c)).isEqualTo("QRTV 已结束 · 被指派 1 80.05 80.05 null 80.05");
        assertThat(c.get("endReason").asText()).isEqualTo("ASSIGNED");
        assertThat(c.get("endDate").asText()).isEqualTo("2026-12-18");
        assertThat(c.get("currentPnlStatus").isNull()).isTrue();
        assertThat(c.get("openContracts")).isEmpty();
        assertThat(rows(c)).containsExactly(
                "B1 OPEN 1 60.35 null null null []",
                "B2 CLOSE 1 -90.65 -30.30 1 19.70 [B3 MANUAL]",
                "B3 OPEN 1 110.35 null 1 19.70 [B2 MANUAL]",
                "B4 ASSIGNED 1 0.00 110.35 null null []");
        send(1, get("/api/stock-positions"), null, 200).get("positions").forEach(p -> {
            if (p.get("symbol").asText().equals("QRTV")) {
                assertThat(p.get("totalCost").asText()).isEqualTo("4400.00");
            }
        });
        assertThat(suggestions(1)).containsExactly("C2 [C3, C3b]", "C4 [C6]", "C5 [C6]");
        // in progress first, then ended
        assertThat(symbols(1)).containsExactly("ZEXA", "QRTV");
    }

    @Test
    void ac3_differentSizes() throws Exception {
        accountA();
        JsonNode r = link("C2", "C3", "C3b");
        assertThat(r.get("closeTradeId").asLong()).isEqualTo(id.get("C2"));
        assertThat(r.get("links")).hasSize(2);
        link("C4", "C6");
        assertThat(suggestions(1)).containsExactly("B2 [B3]", "C5 [C6]");
        link("C5", "C6");
        JsonNode c = chain(1, "IXQZ");
        assertThat(summary(c)).isEqualTo("IXQZ 进行中 2 230.00 20.00 80.00 null");
        assertThat(rows(c)).containsExactly(
                "C1 OPEN 3 180.00 null null null []",
                "C2 CLOSE 3 -240.00 -60.00 1 -90.00 [C3 MANUAL, C3b MANUAL]",
                "C3 OPEN 1 76.00 null 1 -90.00 [C2 MANUAL]",
                "C3b OPEN 1 74.00 null 1 -90.00 [C2 MANUAL]",
                "C4 CLOSE 1 -40.00 36.00 2 140.00 [C6 MANUAL]",
                "C5 CLOSE 1 -30.00 44.00 2 140.00 [C6 MANUAL]",
                "C6 OPEN 3 210.00 null 2 140.00 [C4 MANUAL, C5 MANUAL]");
    }

    @Test
    void ac4_throughAReverseSplit_andDeletingIt() throws Exception {
        accountB();
        JsonNode c = chain(b, "QFZ");
        assertThat(summary(c)).isEqualTo("QFZ 进行中 1 55.05 9.70 null null");
        assertThat(c.get("currentPnlStatus").asText()).isEqualTo("NO_QUOTE");
        assertThat(c.get("currentPnlLabel").asText()).isEqualTo("无报价");
        assertThat(c.at("/openContracts/0/contractLabel").asText()).isEqualTo("QFZ1 2027-01-15 5 C");
        assertThat(c.at("/openContracts/0/adjustmentLabel").asText()).startsWith("调整后（每张 12 股");
        assertThat(c.at("/openContracts/0/unrealizedPnl").isNull()).isTrue();
        JsonNode s = c.at("/rows/3");
        assertThat(s.get("type").asText()).isEqualTo("SPLIT_ADJUSTMENT");
        assertThat(s.get("typeLabel").asText()).isEqualTo("拆股调整");
        assertThat(s.get("action").asText()).isEqualTo("SPLIT_REMOVE");
        assertThat(s.get("contractLabel").asText()).isEqualTo("QFZ 2027-01-15 5 C");
        assertThat(s.get("adjustedContractLabel").asText()).isEqualTo("QFZ1 2027-01-15 5 C");
        assertThat(s.get("splitRatio").asText()).isEqualTo("合股 8 : 1");
        assertThat(s.get("cashChange").asText()).isEqualTo("0.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("0.00");
        assertThat(c.get("rows")).hasSize(4);
        // a split record is no end of a link
        long carried = jdbc.queryForObject("SELECT id FROM option_trade WHERE action = 'SPLIT_OPEN'", Long.class);
        JsonNode e = send(b, post(ROLLS + "/links"), pairs(id.get("Y2"), carried), 422);
        assertThat(e.get("message").asText()).isEqualTo("拆股 / 合股生成的记录不能关联");

        // links survive deleting the split (and entering it again); locked trades can still be linked
        send(b, delete(ROLLS + "/links/" + id.get("Y2") + "/" + id.get("Y3")), null, 204);
        link(b, "Y2", "Y3");
        send(b, delete("/api/stock-splits/" + id.get("split")), null, 204);
        c = chain(b, "QFZ");
        assertThat(summary(c)).isEqualTo("QFZ 进行中 1 55.05 9.70 null null");
        assertThat(c.at("/openContracts/0/contractLabel").asText()).isEqualTo("QFZ 2027-01-15 5 C");
        assertThat(c.get("rows")).hasSize(3);
    }

    @Test
    void ac4_rollOfTheAdjustedContract() throws Exception {
        accountB();
        long lot = jdbc.queryForObject("SELECT id FROM option_trade WHERE action = 'SPLIT_OPEN'", Long.class);
        id.put("lot", lot);
        close(b, "Y4", "BTC 1 QFZ1 2027-01-15 5C", "10.65", "12-21 10:00", "lot");
        open(b, "Y5", "STO 1 QFZ 2027-02-19 50C", "40.35", "12-21 10:05");
        JsonNode c = chain(b, "QFZ");
        assertThat(summary(c)).isEqualTo("QFZ 进行中 2 84.75 44.40 null null");
        assertThat(rows(c)).endsWith("Y4 CLOSE 1 -10.65 34.70 2 29.70 [Y5 AUTO]",
                "Y5 OPEN 1 40.35 null 2 29.70 [Y4 AUTO]");
        assertThat(c.get("chainId").asText()).isEqualTo("R" + id.get("Y1"));
    }

    @Test
    void ac5_otherLotOfTheSameContract() throws Exception {
        accountB();
        JsonNode c = chain(b, "ZWLK");
        assertThat(summary(c)).isEqualTo("ZWLK 已结束 · 作废 1 85.05 85.05 null 85.05");
        JsonNode exp = c.at("/rows/3");
        assertThat(exp.get("type").asText()).isEqualTo("EXPIRED");
        assertThat(exp.get("contracts").asInt()).isEqualTo(1);
        assertThat(exp.get("realizedPnl").asText()).isEqualTo("60.35");
        assertThat(c.get("rows")).hasSize(4);
    }

    @Test
    void ac6_ambiguousIsNotGuessed_dismissalsRememberOnlyWhatWasShown() throws Exception {
        accountA();
        send(1, post("/api/cash/transfers"), body("type", "DEPOSIT", "amount", "20000.00", "occurredAtLocal",
                "2026-10-01T09:30"), 201);
        open(1, "P1", "STO 1 TRNQ 2026-12-18 20P", "50.00", "12-01 10:00");
        open(1, "P2", "STO 1 TRNQ 2026-12-18 19P", "40.00", "12-01 10:01");
        close(1, "P3", "BTC 1 TRNQ 2026-12-18 20P", "10.00", "12-15 10:00", "P1");
        close(1, "P4", "BTC 1 TRNQ 2026-12-18 19P", "9.00", "12-15 10:01", "P2");
        open(1, "P5", "STO 1 TRNQ 2027-01-15 20P", "60.00", "12-15 10:02");
        open(1, "P6", "STO 1 TRNQ 2027-01-15 19P", "55.00", "12-15 10:03");
        assertThat(symbols(1)).containsExactly("ZEXA");
        assertThat(suggestions(1)).contains("P3 [P5, P6]", "P4 [P5, P6]");

        send(1, post(ROLLS + "/dismissals"), pairs(id.get("P3"), id.get("P5"), id.get("P6")), 204);
        send(1, post(ROLLS + "/dismissals"), pairs(id.get("P3"), id.get("P5")), 204);
        assertThat(suggestions(1)).contains("P4 [P5, P6]").noneMatch(s -> s.startsWith("P3"));
        assertThat(symbols(1)).containsExactly("ZEXA");
        // P4 -> Z4 was never suggested: nothing saved, P5 included
        JsonNode e = send(1, post(ROLLS + "/dismissals"), pairs(id.get("P4"), id.get("P5"), id.get("Z4")), 422);
        assertThat(e.get("code").asText()).isEqualTo("ROLL_SUGGESTION_CHANGED");
        assertThat(e.get("message").asText()).isEqualTo("可能的展期已变化，请刷新后重试");
        assertThat(suggestions(1)).contains("P4 [P5, P6]");
        open(1, "P7", "STO 1 TRNQ 2027-01-15 18P", "30.00", "12-17 10:00");
        assertThat(suggestions(1)).contains("P3 [P7]");
    }

    @Test
    void ac7_cancelledLinkStaysCancelled_untilLinkedAgain() throws Exception {
        accountA();
        String url = ROLLS + "/links/" + id.get("Z2") + "/" + id.get("Z3");
        send(1, delete(url), null, 204);
        assertThat(summary(chain(1, "ZEXA"))).isEqualTo("ZEXA 进行中 1 280.05 89.70 160.05 null");
        assertThat(chain(1, "ZEXA").get("chainId").asText()).isEqualTo("R" + id.get("Z3"));
        JsonNode e = send(1, delete(url), null, 422);
        assertThat(e.get("code").asText()).isEqualTo("ROLL_LINK_NOT_FOUND");

        edit("Z3", "150.35", "2026-11-18T10:05", "备注");
        assertThat(summary(chain(1, "ZEXA"))).isEqualTo("ZEXA 进行中 1 280.05 89.70 160.05 null");
        assertThat(suggestions(1)).noneMatch(s -> s.startsWith("Z2"));
        JsonNode opens = send(1, get(ROLLS + "/closes/" + id.get("Z2") + "/opens"), null, 200).get("opens");
        assertThat(opens).extracting(o -> name(o.get("tradeId").asLong()) + " " + o.get("link").asText() + " "
                + o.get("dismissed").asBoolean()).containsExactly("Z3 null true", "Z4 null false");

        link("Z2", "Z3");
        assertThat(summary(chain(1, "ZEXA"))).isEqualTo("ZEXA 进行中 2 244.75 54.40 124.75 null");
    }

    @Test
    void ac8_deleteReenterEdit() throws Exception {
        accountA();
        acceptance3Links();
        long c6 = id.get("C6");
        send(1, delete("/api/option-trades/" + c6), null, 204);
        assertThat(summary(chain(1, "IXQZ"))).isEqualTo("IXQZ 已结束 · 平仓 1 20.00 20.00 null 20.00");
        JsonNode effects = audit(c6).get("sideEffects");
        assertThat(effects).hasSize(2);
        assertThat(effects.get(0).get("field").asText()).isEqualTo("rollLink");
        assertThat(effects.get(0).get("tradeId").asLong()).isEqualTo(id.get("C4"));
        assertThat(effects.get(0).get("before").asText()).isEqualTo("STO #" + c6 + " IXQZ 2027-01-15 32 C");
        assertThat(effects.get(0).get("after").asText()).isEqualTo("—");
        assertThat(effects.get(1).get("text").asText()).isEqualTo("移除展期关联 BTC #" + id.get("C5") + " → STO #" + c6
                + " IXQZ 2027-01-15 32 C");

        open(1, "C6", "STO 3 IXQZ 2027-01-15 32C", "210.00", "12-16 10:10");
        assertThat(suggestions(1)).contains("C4 [C6]", "C5 [C6]");
        link("C4", "C6");
        link("C5", "C6");
        assertThat(chain(1, "IXQZ").get("cumulativeNet").asText()).isEqualTo("230.00");

        send(1, delete("/api/option-trades/" + id.get("Z4")), null, 204);
        assertThat(summary(chain(1, "ZEXA"))).isEqualTo("ZEXA 已结束 · 平仓 1 54.40 54.40 null 54.40");
        assertThat(audit(id.get("Z4")).get("sideEffects")).as("automatic links are not listed").isEmpty();
        open(1, "Z4", "STO 1 ZEXA 2027-01-15 52C", "190.35", "12-16 10:00");
        assertThat(chain(1, "ZEXA").get("cumulativeNet").asText()).isEqualTo("244.75");

        edit("Z3", "150.35", "2026-11-19T10:05", null);
        assertThat(suggestions(1)).contains("Z2 [Z3]");
        assertThat(chain(1, "ZEXA").get("cumulativeNet").asText()).isEqualTo("280.05");
        assertThat(audit(id.get("Z3")).get("sideEffects")).isEmpty();
    }

    @Test
    void rule10_editRemovesAnInvalidManualLink_withoutRememberingIt_dismissalsGoWithTheTrade() throws Exception {
        accountA();
        link("B2", "B3");
        // the open moves to before the close
        edit("B3", "110.35", "2026-11-13T10:00", null);
        JsonNode effects = audit(id.get("B3")).get("sideEffects");
        assertThat(effects).hasSize(1);
        assertThat(effects.get(0).get("text").asText()).isEqualTo("移除展期关联 BTC #" + id.get("B2") + " → STO #"
                + id.get("B3") + " QRTV 2026-12-18 44 P");
        assertThat(symbols(1)).containsExactly("ZEXA");
        edit("B3", "110.35", "2026-11-24T10:00", null);
        assertThat(suggestions(1)).as("removed by the edit, not cancelled").contains("B2 [B3]");

        send(1, post(ROLLS + "/dismissals"), pairs(id.get("C5"), id.get("C6")), 204);
        send(1, delete("/api/option-trades/" + id.get("C6")), null, 204);
        assertThat(audit(id.get("C6")).get("sideEffects")).isEmpty();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_roll_link", Integer.class)).isZero();
    }

    @Test
    void linkingMore_keepsTheAutomaticLink_isAtomicAndRepeatable() throws Exception {
        accountA();
        // Z2 is linked to Z3 automatically; one bad id saves nothing
        JsonNode e = send(1, post(ROLLS + "/links"), pairs(id.get("Z2"), id.get("Z4"), id.get("B5"), id.get("Z0")),
                422);
        assertThat(e.get("details")).extracting(d -> d.get("field").asText())
                .containsExactly("openTradeIds[1]", "openTradeIds[2]");
        assertThat(e.get("message")).isEqualTo(e.at("/details/0/message"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_roll_link", Integer.class)).isZero();
        JsonNode r = link("Z2", "Z4");
        assertThat(r.get("links")).extracting(l -> name(l.get("tradeId").asLong()) + " " + l.get("source").asText())
                .containsExactly("Z3 MANUAL", "Z4 MANUAL");
        assertThat(link("Z2", "Z4", "Z4")).isEqualTo(r);
        assertThat(chain(1, "ZEXA").get("rollCount").asInt()).as("Z2, Z5, Z3, Z4 are one group").isEqualTo(1);
        assertThat(chain(1, "ZEXA").get("cumulativeNet").asText()).isEqualTo("244.75");
        assertThat(send(1, post(ROLLS + "/links"), pairs(id.get("Z5"), id.get("Z3")), 422).get("message").asText())
                .startsWith("开仓须是不同的合约");
    }

    @Test
    void closesForManualLinking() throws Exception {
        accountA();
        JsonNode closes = send(1, get(ROLLS + "/closes"), null, 200).get("closes");
        assertThat(closes).extracting(c -> name(c.get("tradeId").asLong())).containsExactly("C5", "C4", "Z2", "C2",
                "B2");
        assertThat(closes.get(2).at("/links/0/source").asText()).isEqualTo("AUTO");
        assertThat(closes.get(2).get("cashChange").asText()).isEqualTo("-120.65");
        assertThat(send(1, get(ROLLS + "/closes/999999/opens"), null, 404).get("message").asText())
                .isEqualTo("Option trade 999999 not found");
        JsonNode e = send(1, get(ROLLS + "/closes/" + id.get("Z1") + "/opens"), null, 422);
        assertThat(e.get("code").asText()).isEqualTo("ROLL_LINK_INVALID");
        assertThat(e.at("/details/0/field").asText()).isEqualTo("closeTradeId");
    }

    @Test
    void ac9_nothingElseChanges() throws Exception {
        accountA();
        List<String> urls = List.of("/api/option-positions", "/api/stock-positions", "/api/option-trades?size=100",
                "/api/closed-trades?size=100", "/api/pnl-summary", "/api/cash/summary", "/api/cash/ledger?size=100",
                "/api/statistics?range=ALL", "/api/positions/underlying-summary", "/api/audit-log",
                "/api/account-value-history");
        Map<String, JsonNode> before = new LinkedHashMap<>();
        for (String u : urls) {
            before.put(u, send(1, get(u), null, 200));
        }
        link("B2", "B3");
        acceptance3Links();
        for (String u : urls) {
            assertThat(send(1, get(u), null, 200)).as(u).isEqualTo(before.get(u));
        }
        assertThat(before.get("/api/pnl-summary").at("/unrealized").isMissingNode()).isFalse();
        before.get("/api/positions/underlying-summary").get("groups").forEach(g -> {
            if (g.get("symbol").asText().equals("ZEXA")) {
                assertThat(g.toString()).contains("\"54.40\"", "\"90.70\"", "\"145.10\"");
            }
        });
        // option realized total 154.45
        assertThat(before.get("/api/pnl-summary").toString()).contains("\"154.45\"");
    }

    @Test
    void ac10_rejections_allAccounts_otherAccount() throws Exception {
        accountA();
        accountB();
        assertRejected("B2", "B5", "须同为 call / put：平仓是 put，开仓是 call");
        assertRejected("C2", "Z4", "须同一标的：平仓是 IXQZ，开仓是 ZEXA");
        assertRejected("Z5", "Z0", "开仓不能早于平仓日期：平仓 2026-12-16，开仓 2026-11-02");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM option_roll_link", Integer.class)).isZero();

        JsonNode all = send("ALL", get(ROLLS + "/chains"), null, 200).get("chains");
        assertThat(all).extracting(c -> c.get("symbol").asText()).containsExactly("QFZ", "ZEXA", "ZWLK");
        assertThat(all.get(0)).isEqualTo(chain(b, "QFZ"));
        assertThat(all.get(1)).isEqualTo(chain(1, "ZEXA"));
        assertThat(all.get(0).get("accountName").asText()).isEqualTo("测试乙");

        for (String u : List.of("/suggestions", "/closes", "/closes/1/opens")) {
            assertThat(send("ALL", get(ROLLS + u), null, 400).get("code").asText())
                    .isEqualTo("ALL_ACCOUNTS_NOT_SUPPORTED");
        }
        Map<String, Object> p = pairs(id.get("B2"), id.get("B3"));
        for (MockHttpServletRequestBuilder w : List.of(post(ROLLS + "/links"), post(ROLLS + "/dismissals"),
                delete(ROLLS + "/links/1/2"))) {
            assertThat(send("ALL", w, p, 400).get("code").asText()).isEqualTo("ALL_ACCOUNTS_READ_ONLY");
        }
        for (MockHttpServletRequestBuilder w : List.of(post(ROLLS + "/links"), post(ROLLS + "/dismissals"),
                delete(ROLLS + "/links/" + id.get("B2") + "/" + id.get("B3")))) {
            assertThat(send(b, w, p, 404).get("message").asText())
                    .isEqualTo("Option trade " + id.get("B2") + " not found");
        }
    }

    @Test
    void requestValidation() throws Exception {
        assertInvalid(body("openTradeIds", List.of(1)), "VALIDATION_ERROR", "closeTradeId", "请选择平仓");
        assertInvalid(body("closeTradeId", 1), "VALIDATION_ERROR", "openTradeIds", "请至少选择一笔开仓");
        assertInvalid(body("closeTradeId", 1, "openTradeIds", List.of()), "VALIDATION_ERROR", "openTradeIds",
                "请至少选择一笔开仓");
        assertInvalid(body("closeTradeId", 1, "openTradeIds", List.of(2, 0)), "VALIDATION_ERROR", "openTradeIds[1]",
                "开仓 id 必须是正整数");
        assertThat(send(1, post(ROLLS + "/links"), body("closeTradeId", 1, "openTradeIds", List.of("x")), 400)
                .get("code").asText()).isEqualTo("BAD_REQUEST");
    }

    @Test
    void expiredUnprocessed_isStillInProgress() throws Exception {
        accountA();
        at("2027-01-19T10:00:00");
        JsonNode c = chain(1, "ZEXA");
        assertThat(summary(c)).isEqualTo("ZEXA 进行中 2 244.75 54.40 null null");
        assertThat(c.get("currentPnlStatus").asText()).isEqualTo("EXPIRED_PENDING");
        assertThat(c.get("currentPnlLabel").asText()).isEqualTo("已到期，待处理");
    }

    // ---------------------------------------------------------------- helpers

    void assertRejected(String close, String open, String message) throws Exception {
        JsonNode e = send(1, post(ROLLS + "/links"), pairs(id.get(close), id.get(open)), 422);
        assertThat(e.get("code").asText()).isEqualTo("ROLL_LINK_INVALID");
        assertThat(e.get("message").asText()).isEqualTo(message);
        assertThat(e.at("/details/0/field").asText()).isEqualTo("openTradeIds[0]");
        assertThat(e.at("/details/0/message").asText()).isEqualTo(message);
    }

    void assertInvalid(Map<String, Object> request, String code, String field, String message) throws Exception {
        for (String u : List.of("/links", "/dismissals")) {
            JsonNode e = send(1, post(ROLLS + u), request, 400);
            assertThat(e.get("code").asText()).isEqualTo(code);
            assertThat(e.at("/details/0/field").asText()).isEqualTo(field);
            assertThat(e.at("/details/0/message").asText()).isEqualTo(message);
        }
    }

    JsonNode chain(long account, String symbol) throws Exception {
        for (JsonNode c : send(account, get(ROLLS + "/chains"), null, 200).get("chains")) {
            if (c.get("symbol").asText().equals(symbol)) {
                return c;
            }
        }
        throw new AssertionError("no chain of " + symbol);
    }

    List<String> symbols(long account) throws Exception {
        List<String> out = new ArrayList<>();
        send(account, get(ROLLS + "/chains"), null, 200).get("chains").forEach(c -> out.add(c.get("symbol").asText()));
        return out;
    }

    /** symbol, status label, rolls, cumulative net, realized, current, final. */
    static String summary(JsonNode c) {
        return String.join(" ", c.get("symbol").asText(), c.get("statusLabel").asText(), c.get("rollCount").asText(),
                c.get("cumulativeNet").asText(), c.get("realizedPnl").asText(), c.get("currentPnl").asText(),
                c.get("finalPnl").asText());
    }

    List<String> rows(JsonNode c) {
        List<String> out = new ArrayList<>();
        for (JsonNode r : c.get("rows")) {
            List<String> links = new ArrayList<>();
            r.get("links").forEach(l -> links.add(name(l.get("tradeId").asLong()) + " " + l.get("source").asText()));
            out.add(String.join(" ", name(r.get("tradeId").asLong()), r.get("type").asText(),
                    r.get("contracts").asText(), r.get("cashChange").asText(), r.get("realizedPnl").asText(),
                    r.get("rollNumber").asText(), r.get("rollNetAmount").asText(), links.toString()));
        }
        return out;
    }

    List<String> suggestions(long account) throws Exception {
        JsonNode s = send(account, get(ROLLS + "/suggestions"), null, 200);
        List<String> out = new ArrayList<>();
        for (JsonNode i : s.get("items")) {
            List<String> opens = new ArrayList<>();
            i.get("candidates").forEach(o -> opens.add(name(o.get("tradeId").asLong())));
            out.add(name(i.at("/close/tradeId").asLong()) + " " + opens);
        }
        assertThat(s.get("count").asInt()).isEqualTo(out.size());
        return out;
    }

    String name(long tradeId) {
        return id.entrySet().stream().filter(e -> e.getValue() == tradeId && !e.getKey().equals("split"))
                .map(Map.Entry::getKey).findFirst().orElse("#" + tradeId);
    }

    JsonNode audit(long tradeId) throws Exception {
        return send(1, get("/api/audit-log?objectType=OPTION_TRADE&objectId=" + tradeId), null, 200).at("/items/0");
    }

    JsonNode link(String close, String... opens) throws Exception {
        return link(1, close, opens);
    }

    JsonNode link(long account, String close, String... opens) throws Exception {
        Long[] ids = java.util.Arrays.stream(opens).map(id::get).toArray(Long[]::new);
        return send(account, post(ROLLS + "/links"), pairs(id.get(close), ids), 200);
    }

    static Map<String, Object> pairs(long close, Long... opens) {
        return body("closeTradeId", close, "openTradeIds", List.of(opens));
    }

    void edit(String name, String net, String at, String note) throws Exception {
        send(1, put("/api/option-trades/" + id.get(name)), body("contracts", 1, "netAmount", net, "tradedAtLocal", at,
                "note", note), 200);
    }

    void open(long account, String name, String trade, String net, String time) throws Exception {
        id.put(name, send(account, post("/api/option-trades"), trade(trade, net, time), 201).get("id").asLong());
    }

    void close(long account, String name, String trade, String net, String time, String lot) throws Exception {
        Map<String, Object> m = trade(trade, net, time);
        m.put("lotTradeIds", List.of(id.get(lot)));
        id.put(name, send(account, post("/api/option-trades/closes"), m, 201).get("id").asLong());
    }

    /** "STO 1 ZEXA 2026-11-20 50C", "10-20 10:00". */
    static Map<String, Object> trade(String trade, String net, String time) {
        String[] t = trade.split(" ");
        return body("action", t[0], "contracts", Integer.parseInt(t[1]), "symbol", t[2], "expirationDate", t[3],
                "strike", t[4].substring(0, t[4].length() - 1), "optionType", t[4].endsWith("C") ? "CALL" : "PUT",
                "netAmount", net, "tradedAtLocal", "2026-" + time.replace(' ', 'T'));
    }

    void stock(long account, String symbol, int shares, String cost) throws Exception {
        send(account, post("/api/stock-trades"), body("type", "TRANSFER_IN", "symbol", symbol, "shares", shares,
                "amount", cost, "tradeDate", "2026-10-01"), 201);
    }

    void mark(String symbol, String expiration, String strike, String mark) throws Exception {
        send(1, put("/api/market-data/overrides/options"), body("symbol", symbol, "expirationDate", expiration,
                "strike", strike, "optionType", "CALL", "mark", mark), 200);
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
