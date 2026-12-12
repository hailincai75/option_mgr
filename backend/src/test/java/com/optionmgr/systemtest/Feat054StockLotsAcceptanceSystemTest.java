package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-054 股票按批次选择: acceptance criteria 1–8 and 10 of
 * docs/requirements/FEAT-054-choose-stock-lots.md over HTTP, checked against docs/api/FEAT-054.md. AC 9 (data entered
 * before the upgrade) is in {@link Feat054StockLotsMigrationSystemTest}; edge cases in
 * {@link Feat054StockLotsBoundarySystemTest}. Scenarios Q0 / Q: see {@link Feat054StockLotsSystemTestBase}.
 */
@DisplayName("FEAT-054 股票按批次选择（验收标准）")
class Feat054StockLotsAcceptanceSystemTest extends Feat054StockLotsSystemTestBase {

    // ============================================================================================== AC 1

    @Test
    @DisplayName("AC1 可选批次（场景 Q，2026-11-24 10:00）：T1 转入 2026-11-05 300 股 4,314.00 每股 14.3800（FIFO 默认）、A1 指派买入 2026-11-20 16:00 300 股 1,800.00 每股 6.0000；与契约示例逐字段一致")
    void ac1_lotChoices() {
        scenarioQ();
        JsonNode b = okChoices(SYM, "2026-11-24T10:00");
        JsonNode expected = parse("""
                {
                  "symbol": "QRTV", "sellTradeId": null, "lotMode": null,
                  "tradedAt": "2026-11-24T15:00:00Z", "tradedAtLocal": "2026-11-24T10:00:00",
                  "lots": [
                    { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-11-05T05:00:00Z",
                      "tradedAtLocal": "2026-11-05T00:00:00", "tradeDate": "2026-11-05", "remainingShares": 300,
                      "remainingCost": "4314.00", "costPerShare": "14.3800", "fifoDefault": true, "selectedShares": null },
                    { "tradeId": 2, "type": "ASSIGN_BUY", "tradedAt": "2026-11-20T21:00:00Z",
                      "tradedAtLocal": "2026-11-20T16:00:00", "tradeDate": null, "remainingShares": 300,
                      "remainingCost": "1800.00", "costPerShare": "6.0000", "fifoDefault": false, "selectedShares": null }
                  ]
                }""");
        assertThat(b).isEqualTo(expected);
        assertThat(choices(b)).containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null",
                "A1 ASSIGN_BUY 2026-11-20T16:00:00 null 300 1800.00 6.0000 false null");
        // read-only: nothing written
        assertThat(count("audit_record")).isEqualTo(1); // the account rename only
        assertThat(sellLotRows()).isEmpty();
    }

    // ============================================================================================== AC 2

    @Test
    @DisplayName("AC2 卖出指定 A1 100 股、实收 700.00：被卖出批次 指派买入 100 股 600.00（SPECIFIED）、+100.00；现金 8,981.00；批次剩 T1 300 4,314.00、A1 200 1,200.00；保存 (S, A1, 100, SPECIFIED)")
    void ac2_sellSpecifiedLot() {
        scenarioQ();
        JsonNode s = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100);
        assertThat(s.get("id").asLong()).isEqualTo(3);
        assertThat(s.get("accountId").asLong()).isEqualTo(1);
        assertThat(s.get("accountName").asText()).isEqualTo(JIA);
        assertThat(s.get("type").asText()).isEqualTo("SELL");
        assertThat(s.get("symbol").asText()).isEqualTo(SYM);
        assertThat(s.get("shares").asInt()).as("shares = Σ selected").isEqualTo(100);
        assertThat(s.get("amount").asText()).isEqualTo("700.00");
        assertThat(s.get("cashChange").asText()).isEqualTo("700.00");
        assertThat(s.get("pricePerShare").asText()).isEqualTo("7.0000");
        assertThat(s.get("tradedAt").asText()).isEqualTo("2026-11-24T15:00:00Z");
        assertThat(s.get("tradedAtLocal").asText()).isEqualTo("2026-11-24T10:00:00");
        assertThat(s.get("soldCost").asText()).isEqualTo("600.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(s.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(s.get("soldLots"))).containsExactly(A1_SOLD + " 100 600.00");
        assertThat(s.get("soldLots").get(0).get("tradedAt").asText()).isEqualTo("2026-11-20T21:00:00Z");
        assertThat(s.get("hasAuditLog").asBoolean()).isFalse();
        assertThat(s.get("editable").asBoolean()).isTrue();
        assertThat(s.get("deletable").asBoolean()).isTrue();
        assertThat(s.get("assignmentTradeId").isNull()).isTrue();
        assertThat(s.get("exerciseTradeId").isNull()).isTrue();

        assertThat(cash(A)).isEqualTo("8981.00 / 0.00 / 8981.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 200 1200.00");
        assertThat(qrtvRow(A).get("shares").asInt()).isEqualTo(500);
        assertThat(stock(A, SYM)).isEqualTo("500/300/200");
        assertThat(stockById(3)).as("GET by id = POST response").isEqualTo(s);
        assertThat(stored(3)).containsExactly("A1 100 SPECIFIED 1");
    }

    // ============================================================================================== AC 3

    @Test
    @DisplayName("AC3 FIFO 卖出 100 股、700.00：被卖出批次 转入 100 股 1,438.00（FIFO）、−738.00；批次剩 T1 200 2,876.00、A1 300 1,800.00；FIFO 结果也保存")
    void ac3_sellFifoUnchanged() {
        scenarioQ();
        JsonNode s = okSellFifo("S", 100, "700.00", "2026-11-24T10:00");
        assertThat(s.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(sold(s.get("soldLots"))).containsExactly(T1_SOLD + " 100 1438.00");
        assertThat(s.get("soldCost").asText()).isEqualTo("1438.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("-738.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 200 2876.00", "A1 ASSIGN_BUY 300 1800.00");
        assertThat(cash(A)).isEqualTo("8981.00 / 0.00 / 8981.00");
        assertThat(stored(s.get("id").asLong())).as("Q296: FIFO outflows are stored too").containsExactly(
                "T1 100 FIFO 1");
    }

    // ============================================================================================== AC 4

    @Test
    @DisplayName("AC4 7 C 被指派 3 张（2026-11-25、费用 0.00）指定 A1 300：实收 2,100.00、交出成本 1,800.00、股票 +300.00、期权 +45.00；现金 10,381.00；剩 T1 300 4,314.00（14.3800）")
    void ac4_callAssignmentSpecified() {
        scenarioQ();
        JsonNode t = okPost(ASSIGNMENTS, assignBody("2026-12-18", "7", "CALL", 3, "2026-11-25", l(2, 300)).toString());
        assertThat(t.get("id").asLong()).isEqualTo(4);
        assertThat(t.get("action").asText()).isEqualTo("ASG");
        assertThat(t.get("cashChange").asText()).isEqualTo("2100.00");
        assertThat(t.get("realizedPnl").asText()).isEqualTo("45.00"); // FEAT-061: the 7 C premium
        assertThat(t.get("tradedAtLocal").asText()).isEqualTo("2026-11-25T16:00:00");
        JsonNode a = t.get("assignment");
        assertThat(a.get("shares").asInt()).isEqualTo(300);
        assertThat(a.get("saleAmount").asText()).isEqualTo("2100.00");
        assertThat(a.get("premium").asText()).isEqualTo("45.00");
        assertThat(a.get("proceeds").asText()).isEqualTo("2100.00");
        assertThat(a.get("soldCost").asText()).isEqualTo("1800.00");
        assertThat(a.get("stockRealizedPnl").asText()).isEqualTo("300.00");
        assertThat(a.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(a.get("soldLots"))).containsExactly(A1_SOLD + " 300 1800.00");
        long sellId = a.get("stockTradeId").asLong();
        assertThat(sellId).isEqualTo(3);
        ids.put("ASELL", sellId);

        assertThat(cash(A)).isEqualTo("10381.00 / 0.00 / 10381.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00");
        assertThat(qrtvRow(A).get("averageCost").asText()).isEqualTo("14.3800");
        assertThat(qrtvRow(A).get("totalCost").asText()).isEqualTo("4314.00");

        JsonNode generated = stockById(sellId);
        assertThat(generated.get("type").asText()).isEqualTo("ASSIGN_SELL");
        assertThat(generated.get("lotMode").asText()).as("ASSIGN_SELL lotMode = its assignment's").isEqualTo(
                "SPECIFIED");
        assertThat(generated.get("soldLots")).isEqualTo(a.get("soldLots"));
        assertThat(stored(sellId)).containsExactly("A1 300 SPECIFIED 1");
        assertThat(optionById(4)).as("GET by id = POST response").isEqualTo(t);
    }

    @Test
    @DisplayName("AC4 And（另起场景 Q）不改默认：交出 T1 300 股 4,314.00（FIFO）、股票 −2,169.00；剩 A1 300 1,800.00")
    void ac4_callAssignmentFifo() {
        scenarioQ();
        Resp r = assignC7(3);
        assertThat(r.status()).as("assign -> %s", r.body()).isEqualTo(201);
        JsonNode a = r.body().get("assignment");
        assertThat(a.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(sold(a.get("soldLots"))).containsExactly(T1_SOLD + " 300 4314.00");
        assertThat(a.get("soldCost").asText()).isEqualTo("4314.00");
        assertThat(a.get("proceeds").asText()).isEqualTo("2100.00");
        assertThat(a.get("stockRealizedPnl").asText()).isEqualTo("-2214.00");
        assertThat(lots(A)).containsExactly("A1 ASSIGN_BUY 300 1800.00");
        assertThat(cash(A)).isEqualTo("10381.00 / 0.00 / 10381.00");
        assertThat(stored(a.get("stockTradeId").asLong())).containsExactly("T1 300 FIFO 1");
    }

    // ============================================================================================== AC 5

    @Test
    @DisplayName("AC5 场景 Q + BTO 1 张 8 P 60.00；行权 1 张（2026-11-25、费用 0.00）指定 A1 100：行权金额 800.00、实收 800.00、交出 600.00、+200.00；现金 9,021.00；剩 T1 300、A1 200 1,200.00")
    void ac5_putExerciseSpecified() {
        scenarioQ();
        ids.put("P8", openOpt("BTO", 1, "2026-12-18", "8", "PUT", "60.00", "2026-11-24T10:00"));
        assertThat(ids.get("P8")).isEqualTo(4);
        assertThat(cash(A)).isEqualTo("8221.00 / 0.00 / 8221.00");
        JsonNode t = okPost(EXERCISES, exerciseBody("2026-12-18", "8", "PUT", 1, "2026-11-25", l(2, 100)).toString());
        assertThat(t.get("action").asText()).isEqualTo("EXR");
        JsonNode e = t.get("exercise");
        assertThat(e.get("saleAmount").asText()).isEqualTo("800.00");
        assertThat(e.get("proceeds").asText()).isEqualTo("800.00");
        assertThat(e.get("soldCost").asText()).isEqualTo("600.00");
        assertThat(e.get("stockRealizedPnl").asText()).isEqualTo("200.00");
        assertThat(e.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(e.get("soldLots"))).containsExactly(A1_SOLD + " 100 600.00");
        assertThat(t.get("assignment").isNull()).isTrue();

        assertThat(cash(A)).isEqualTo("9021.00 / 0.00 / 9021.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 200 1200.00");
        long sellId = e.get("stockTradeId").asLong();
        ids.put("ESELL", sellId);
        JsonNode generated = stockById(sellId);
        assertThat(generated.get("type").asText()).isEqualTo("EXERCISE_SELL");
        assertThat(generated.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(stored(sellId)).containsExactly("A1 100 SPECIFIED 1");
    }

    // ============================================================================================== AC 6

    @Test
    @DisplayName("AC6 所选批次校验：成交时 A1 不存在；只剩 300 不能扣 301；T1 300 + A1 100 → COVERAGE_INSUFFICIENT；乙的批次；重复；[]；被指派 3 张只选 A1 200 —— 每项原文、什么都不变")
    void ac6_validation() {
        scenarioQ();
        long yiLot = accountYiWithLot();
        Map<String, Object> before = snapshot();

        assertThat(rejectedLots(sellResp(100, "700.00", "2026-11-20T10:00", 2, 100), before, STOCK_TRADES))
                .isEqualTo("所选批次（" + A1_DESC + "）在成交时间 2026-11-20 10:00 还不存在");
        assertThat(rejectedLots(sellResp(null, "2107.00", "2026-11-24T10:00", 2, 301), before, STOCK_TRADES))
                .isEqualTo("所选批次（" + A1_DESC + "）只剩 300 股，不能扣 301 股");
        assertThat(rejected422(sellResp(null, "2800.00", "2026-11-24T10:00", 1, 300, 2, 100), before,
                "COVERAGE_INSUFFICIENT", STOCK_TRADES))
                .as("lots pass, then E2 (rule 5: coverage only counts shares)")
                .isEqualTo("卖出 400 股超过可用股数 300 股（持有 600 股，其中 300 股被 call 覆盖），请先平掉对应的 call");
        assertThat(rejectedLots(sellResp(null, "700.00", "2026-11-24T10:00", yiLot, 100), before, STOCK_TRADES))
                .isEqualTo("所选批次 #" + yiLot + " 不是 QRTV 在本账户的股票批次");
        assertThat(rejectedLots(sellResp(null, "700.00", "2026-11-24T10:00", 2, 50, 2, 50), before, STOCK_TRADES))
                .isEqualTo("所选批次（" + A1_DESC + "）重复选择");
        ObjectNode empty = sellBody(100, "700.00", "2026-11-24T10:00", null);
        empty.putArray("selectedLots");
        rejected400(post(STOCK_TRADES, empty.toString()), before, STOCK_TRADES, "selectedLots=请至少选择一个批次");
        assertThat(rejectedLots(sellResp(300, "2100.00", "2026-11-24T10:00", 2, 100), before, STOCK_TRADES))
                .as("shares given ≠ Σ selected").isEqualTo("所选批次合计 100 股，需要 300 股");

        assertThat(rejectedLots(assignC7(3, 2, 200), before, ASSIGNMENTS)).isEqualTo("所选批次合计 200 股，需要 300 股");

        // 乙 untouched
        assertThat(stock(B, SYM)).isEqualTo("100/0/100");
    }

    // ============================================================================================== AC 7

    /** Q0 + S = sell, A1 100, 700.00 (2026-11-24 10:00) = stock #3. */
    void q0WithS() {
        scenarioQ0();
        JsonNode s = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100);
        assertThat(s.get("id").asLong()).isEqualTo(3);
        assertThat(s.get("realizedPnl").asText()).isEqualTo("100.00");
    }

    @Test
    @DisplayName("AC7 补录卖出 250 股指定 A1 250（11-21 10:00）→ 「补录后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 当时只剩 50 股」")
    void ac7_backfillTakesSharesOfLaterSale() {
        q0WithS();
        Map<String, Object> before = snapshot();
        assertThat(rejectedLots(sellResp(null, "1500.00", "2026-11-21T10:00", 2, 250), before, STOCK_TRADES))
                .contains("2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 " + A1_DESC + " 当时只剩 50 股")
                .isEqualTo("补录后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 " + A1_DESC + " 当时只剩 50 股");
    }

    @Test
    @DisplayName("AC7 删除 2026-11-20 的被指派 → 「删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 已被删除」")
    void ac7_deleteAssignmentThatCreatedSelectedLot() {
        q0WithS();
        Map<String, Object> before = snapshot();
        long asg = ids.get("ASG6");
        assertThat(rejectedLots(deleteOption(asg), before, TRADES + "/" + asg))
                .contains("2026-11-24 10:00 卖出 QRTV 100 股", A1_DESC)
                .isEqualTo("删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 " + A1_DESC + " 已被删除");
    }

    @Test
    @DisplayName("AC7 补录转入 100 股 1,000.00（2026-11-01）→ 成功；S 仍扣 A1 100 股 600.00、+100.00、SPECIFIED（不重新匹配）")
    void ac7_backfillEarlierLotDoesNotRematch() {
        q0WithS();
        ids.put("T0", transferInId(SYM, 100, "1000.00", "2026-11-01"));
        JsonNode s = stockById(3);
        assertThat(s.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(s.get("soldLots"))).containsExactly(A1_SOLD + " 100 600.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(stored(3)).containsExactly("A1 100 SPECIFIED 1");
        assertThat(lots(A)).containsExactly("T0 TRANSFER_IN 100 1000.00", "T1 TRANSFER_IN 300 4314.00",
                "A1 ASSIGN_BUY 200 1200.00");
    }

    // ============================================================================================== AC 8

    @Test
    @DisplayName("AC8 第 3 条之后修改卖出为指定 A1 100：+100.00；批次 T1 300 4,314.00、A1 200 1,200.00；现金不变 8,981.00；审计「被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）」")
    void ac8_editSaleLots() {
        scenarioQ();
        long s = okSellFifo("S", 100, "700.00", "2026-11-24T10:00").get("id").asLong();
        assertThat(s).isEqualTo(3);

        // the edit form's choices (contract example): T1 300 with selectedShares 100, A1 300
        JsonNode ch = okSellChoices(s, null);
        assertThat(ch.get("sellTradeId").asLong()).isEqualTo(3);
        assertThat(ch.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(ch.get("tradedAtLocal").asText()).isEqualTo("2026-11-24T10:00:00");
        assertThat(choices(ch)).containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true 100",
                "A1 ASSIGN_BUY 2026-11-20T16:00:00 null 300 1800.00 6.0000 false null");

        Resp r = putStock(s, sellEdit("SPECIFIED", null, "700.00", "2026-11-24T10:00", l(2, 100)));
        assertThat(r.status()).as("PUT -> %s", r.body()).isEqualTo(200);
        JsonNode t = r.body();
        assertThat(t.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(t.get("soldLots"))).containsExactly(A1_SOLD + " 100 600.00");
        assertThat(t.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(t.get("shares").asInt()).isEqualTo(100);
        assertThat(t.get("hasAuditLog").asBoolean()).isTrue();
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 200 1200.00");
        assertThat(cash(A)).isEqualTo("8981.00 / 0.00 / 8981.00");
        assertThat(stored(s)).containsExactly("A1 100 SPECIFIED 1");

        JsonNode audits = auditItems("STOCK_TRADE");
        assertThat(audits).hasSize(1);
        JsonNode a = audits.get(0);
        assertThat(a.get("operation").asText()).isEqualTo("UPDATE");
        assertThat(a.get("objectId").asLong()).isEqualTo(s);
        assertThat(texts(a.get("changes"))).containsExactly(
                "被卖出批次：转入 2026-11-05 100 股（FIFO） → 指派买入 2026-11-20 16:00 100 股（指定）");
        JsonNode c = a.get("changes").get(0);
        assertThat(c.get("field").asText()).isEqualTo("selectedLots");
        assertThat(c.get("label").asText()).isEqualTo("被卖出批次");
        assertThat(c.get("before").asText()).isEqualTo("转入 2026-11-05 100 股（FIFO）");
        assertThat(c.get("after").asText()).isEqualTo("指派买入 2026-11-20 16:00 100 股（指定）");
        assertThat(a.get("before").get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(auditLots(a.get("before"))).containsExactly("T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 100");
        assertThat(a.get("after").get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(auditLots(a.get("after"))).containsExactly("A1 ASSIGN_BUY 2026-11-20T16:00:00 null 100");
    }

    @Test
    @DisplayName("AC8 And 修改第 4 条的被指派 → 422 ASSIGNMENT_NOT_EDITABLE「被指派不能修改，记错请删除后重新记录」（Q299）；/{id}/lot-choices 对 ASSIGN_SELL → 422")
    void ac8_assignmentNotEditable() {
        scenarioQ();
        Resp r = assignC7(3, 2, 300);
        assertThat(r.status()).isEqualTo(201);
        long asg = r.body().get("id").asLong();
        long sellId = r.body().get("assignment").get("stockTradeId").asLong();
        Map<String, Object> before = snapshot();
        ObjectNode n = json.createObjectNode();
        n.put("contracts", 3);
        n.put("netAmount", "1.00"); // FEAT-041 ac6 body: a valid net so the 422 (not field validation) answers
        n.put("tradedAtLocal", "2026-11-25T16:00");
        n.put("note", "x");
        assertThat(rejected422(exchange(HttpMethod.PUT, TRADES + "/" + asg, n.toString()), before,
                "ASSIGNMENT_NOT_EDITABLE", TRADES + "/" + asg)).isEqualTo("被指派不能修改，记错请删除后重新记录");
        assertThat(rejected422(sellChoicesResp(sellId, null), before, "BUSINESS_RULE_VIOLATION",
                STOCK_TRADES + "/" + sellId + "/lot-choices")).isEqualTo("只有股票卖出可以修改所选批次");
    }

    // ============================================================================================== AC 10

    @Test
    @DisplayName("AC10 第 2 条之后：股票交易列表、按 ID、已平仓股票行都是 指派买入 100 股 600.00（SPECIFIED / netAmount −600.00）；全部账户下相同（accountName 甲）；全部账户写接口仍只读")
    void ac10_displayAndAllAccounts() {
        scenarioQ();
        accountYiWithLot();
        JsonNode s = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100);
        long id = s.get("id").asLong();

        JsonNode item = stockListItem(A, id);
        assertThat(item).as("list item = POST response").isEqualTo(s);
        assertThat(item.get("lotMode").asText()).isEqualTo("SPECIFIED");
        // other stock records carry lotMode null
        assertThat(stockById(ids.get("T1")).get("lotMode").isNull()).isTrue();
        assertThat(stockById(ids.get("A1")).get("lotMode").isNull()).isTrue();

        JsonNode closed = closedStock(A, id);
        assertThat(closed.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(closed.get("realizedPnl").asText()).isEqualTo("100.00");
        assertThat(closed.get("soldLots")).hasSize(1);
        JsonNode cl = closed.get("soldLots").get(0);
        assertThat(cl.get("tradeId").asLong()).isEqualTo(2);
        assertThat(cl.get("shares").asInt()).isEqualTo(100);
        assertThat(cl.get("netAmount").asText()).isEqualTo("-600.00");

        JsonNode allItem = stockListItem(ALL, id);
        assertThat(allItem.get("accountName").asText()).isEqualTo(JIA);
        assertThat(allItem.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(allItem.get("soldLots")).isEqualTo(s.get("soldLots"));
        JsonNode allClosed = null;
        for (JsonNode i : okAs(ALL, CLOSED + "?type=STOCK&size=100").get("items")) {
            if (i.get("id").asLong() == id && i.get("accountId").asLong() == 1) {
                allClosed = i;
            }
        }
        assertThat(allClosed).isNotNull();
        assertThat(allClosed.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(allClosed.get("soldLots")).isEqualTo(closed.get("soldLots"));

        // ALL: writes stay read-only, the new read is not supported
        Map<String, Object> before = snapshot();
        accountId = ALL;
        Resp sell = sellResp(null, "700.00", "2026-11-24T11:00", 2, 100);
        Resp asg = assignC7(3, 2, 200);
        Resp choices = choicesResp(SYM, "2026-11-24T10:00");
        Resp sellChoices = sellChoicesResp(id, null);
        accountId = A;
        assertGuardError(sell, READ_ONLY_CODE, STOCK_TRADES);
        assertGuardError(asg, READ_ONLY_CODE, ASSIGNMENTS);
        assertGuardError(choices, NOT_SUPPORTED_CODE, LOT_CHOICES);
        assertGuardError(sellChoices, NOT_SUPPORTED_CODE, STOCK_TRADES + "/" + id + "/lot-choices");
        assertThat(snapshot()).isEqualTo(before);
    }
}
