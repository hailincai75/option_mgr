package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-054 股票按批次选择: boundary cases of the requirement ("边界情况") and the contract
 * (field validation, lot-choices errors, PUT lot modes, replay rules, same-time ordering, partial deductions, deletes).
 * Scenarios Q0 / Q: see {@link Feat054StockLotsSystemTestBase}.
 */
@DisplayName("FEAT-054 股票按批次选择（边界）")
class Feat054StockLotsBoundarySystemTest extends Feat054StockLotsSystemTestBase {

    // ============================================================================================== field validation

    @Test
    @DisplayName("字段校验 400：[null]、tradeId 缺失 / 0、shares 缺失 / 0 / −1 / 1.5 / 过大、超过 1000 项、BUY / TRANSFER_IN 带 selectedLots；非数字 → BAD_REQUEST")
    void fieldValidation() {
        scenarioQ0();
        Map<String, Object> before = snapshot();

        ObjectNode b = sellBody(100, "700.00", "2026-11-24T10:00", null);
        b.putArray("selectedLots").addNull();
        rejected400(post(STOCK_TRADES, b.toString()), before, STOCK_TRADES, "selectedLots[0]=批次不能为空");

        b = sellBody(100, "700.00", "2026-11-24T10:00", null);
        b.putArray("selectedLots").addObject().put("shares", 100);
        rejected400(post(STOCK_TRADES, b.toString()), before, STOCK_TRADES,
                "selectedLots[0].tradeId=批次必须是股票记录 id");
        rejected400(sellResp(100, "700.00", "2026-11-24T10:00", 0, 100), before, STOCK_TRADES,
                "selectedLots[0].tradeId=批次必须是股票记录 id");

        b = sellBody(100, "700.00", "2026-11-24T10:00", null);
        b.putArray("selectedLots").addObject().put("tradeId", 2);
        rejected400(post(STOCK_TRADES, b.toString()), before, STOCK_TRADES, "selectedLots[0].shares=扣除股数不能为空");
        rejected400(sellResp(100, "700.00", "2026-11-24T10:00", 2, 0), before, STOCK_TRADES,
                "selectedLots[0].shares=扣除股数必须是正整数");
        rejected400(sellResp(100, "700.00", "2026-11-24T10:00", 2, -1), before, STOCK_TRADES,
                "selectedLots[0].shares=扣除股数必须是正整数");
        b = sellBody(100, "700.00", "2026-11-24T10:00", null);
        ObjectNode half = b.putArray("selectedLots").addObject();
        half.put("tradeId", 2);
        half.put("shares", 1.5);
        rejected400(post(STOCK_TRADES, b.toString()), before, STOCK_TRADES,
                "selectedLots[0].shares=扣除股数必须是正整数");
        rejected400(sellResp(100, "700.00", "2026-11-24T10:00", 2, 10_000_001), before, STOCK_TRADES,
                "selectedLots[0].shares=扣除股数过大");

        b = sellBody(100, "700.00", "2026-11-24T10:00", null);
        ArrayNode many = b.putArray("selectedLots");
        for (int i = 1; i <= 1001; i++) {
            ObjectNode o = many.addObject();
            o.put("tradeId", i);
            o.put("shares", 1);
        }
        rejected400(post(STOCK_TRADES, b.toString()), before, STOCK_TRADES, "selectedLots=最多选择 1000 个批次");

        ObjectNode buy = json.createObjectNode();
        buy.put("type", "BUY");
        buy.put("symbol", SYM);
        buy.put("shares", 10);
        buy.put("amount", "70.00");
        buy.put("tradedAtLocal", "2026-11-24T10:00");
        lotsArr(buy, 1, 10);
        buy.putNull("note");
        rejected400(post(STOCK_TRADES, buy.toString()), before, STOCK_TRADES, "selectedLots=只有卖出可以选择批次");
        ObjectNode tin = json.createObjectNode();
        tin.put("type", "TRANSFER_IN");
        tin.put("symbol", SYM);
        tin.put("shares", 10);
        tin.put("amount", "70.00");
        tin.put("tradeDate", "2026-11-24");
        lotsArr(tin, 1, 10);
        tin.putNull("note");
        rejected400(post(STOCK_TRADES, tin.toString()), before, STOCK_TRADES, "selectedLots=只有卖出可以选择批次");

        Resp bad = post(STOCK_TRADES, "{\"type\":\"SELL\",\"symbol\":\"QRTV\",\"selectedLots\":[{\"tradeId\":2,"
                + "\"shares\":\"abc\"}],\"amount\":\"700.00\",\"tradedAtLocal\":\"2026-11-24T10:00\",\"note\":null}");
        assertErrorShape(bad, 400, "BAD_REQUEST", STOCK_TRADES);
        Resp badId = post(STOCK_TRADES, "{\"type\":\"SELL\",\"symbol\":\"QRTV\",\"selectedLots\":[{\"tradeId\":\"abc\","
                + "\"shares\":100}],\"amount\":\"700.00\",\"tradedAtLocal\":\"2026-11-24T10:00\",\"note\":null}");
        assertErrorShape(badId, 400, "BAD_REQUEST", STOCK_TRADES);
        assertThat(snapshot()).isEqualTo(before);
    }

    @Test
    @DisplayName("put 被指派 / call 行权带 selectedLots → 400（买入股票，不能选择批次）；不带则照常")
    void buyingOutflowsRejectSelectedLots() {
        setNow(NOW);
        renameAccount(A, JIA);
        ids.put("DEP", depositId("10000.00", "2026-11-01T10:00"));
        ids.put("T1", transferInId(SYM, 300, "4314.00", "2026-11-05"));
        openOpt("STO", 3, "2026-11-20", "6", "PUT", "36.00", "2026-11-10T10:00");
        openOpt("BTO", 1, "2026-12-18", "5", "CALL", "100.00", "2026-11-10T11:00");
        Map<String, Object> before = snapshot();
        rejected400(post(ASSIGNMENTS, assignBody("2026-11-20", "6", "PUT", 3, "2026-11-20", l(1, 300)).toString()),
                before, ASSIGNMENTS, "selectedLots=被指派 put 是买入股票，不能选择批次");
        rejected400(post(EXERCISES, exerciseBody("2026-12-18", "5", "CALL", 1, "2026-11-25", l(1, 100)).toString()),
                before, EXERCISES, "selectedLots=行权 call 是买入股票，不能选择批次");
        JsonNode asg = okPost(ASSIGNMENTS, assignBody("2026-11-20", "6", "PUT", 3, "2026-11-20", null).toString());
        assertThat(asg.get("assignment").get("lotMode").isNull()).as("put assignment: lotMode null").isTrue();
        JsonNode exr = okPost(EXERCISES, exerciseBody("2026-12-18", "5", "CALL", 1, "2026-11-25", null).toString());
        assertThat(exr.get("exercise").get("lotMode").isNull()).as("call exercise: lotMode null").isTrue();
    }

    // ============================================================================================== lot-choices

    @Test
    @DisplayName("可选批次：标的规范化；之前已有的出库按保存值扣减（同一时间已有记录排在前）；不扣之后出库的股数；尚无批次 → []；错误码")
    void lotChoicesComputationAndErrors() {
        scenarioQ0();
        okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100);

        JsonNode same = okChoices("qrtv", "2026-11-24T10:00");
        assertThat(same.get("symbol").asText()).isEqualTo(SYM);
        assertThat(choices(same)).as("the existing 10:00 sale is before a new 10:00 outflow").containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null",
                "A1 ASSIGN_BUY 2026-11-20T16:00:00 null 200 1200.00 6.0000 false null");
        assertThat(choices(okChoices(SYM, "2026-11-24T09:59"))).as("later sale's shares are not deducted")
                .containsExactly(
                        "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null",
                        "A1 ASSIGN_BUY 2026-11-20T16:00:00 null 300 1800.00 6.0000 false null");
        assertThat(choices(okChoices(SYM, "2026-11-20T15:59"))).as("A1 (16:00) does not exist yet").containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null");
        assertThat(choices(okChoices(SYM, "2026-11-20T16:00"))).as("new outflow after the 16:00 ASSIGN_BUY")
                .hasSize(2);
        assertThat(choices(okChoices(SYM, "2026-11-05T00:00"))).as("a transfer counts from 00:00 (Q86)").hasSize(1);
        assertThat(okChoices(SYM, "2026-11-04T23:59").get("lots")).isEmpty();
        assertThat(okChoices("QFZ", "2026-11-24T10:00").get("lots")).isEmpty();
        assertThat(okChoices(SYM, "2026-11-24T10:00:00").get("tradedAt").asText()).isEqualTo("2026-11-24T15:00:00Z");
        assertThat(okChoices(SYM, "2027-01-04T10:00").get("lots")).as("no check against now").hasSize(2);

        Resp noSym = choicesResp(null, "2026-11-24T10:00");
        assertErrorShape(noSym, 400, "VALIDATION_ERROR", LOT_CHOICES);
        assertThat(details(noSym)).containsExactly("symbol=标的不能为空");
        Resp badSym = choicesResp("QR$TV", "2026-11-24T10:00");
        assertErrorShape(badSym, 400, "VALIDATION_ERROR", LOT_CHOICES);
        assertThat(details(badSym)).containsExactly("symbol=标的只能包含字母、数字和点");
        Resp longSym = choicesResp("ABCDEFGHIJK", "2026-11-24T10:00");
        assertErrorShape(longSym, 400, "VALIDATION_ERROR", LOT_CHOICES);
        assertThat(details(longSym)).containsExactly("symbol=标的最多 10 个字符");
        Resp noTime = choicesResp(SYM, null);
        assertErrorShape(noTime, 400, "VALIDATION_ERROR", LOT_CHOICES);
        assertThat(details(noTime)).containsExactly("tradedAtLocal=成交时间不能为空");
        Resp badTime = choicesResp(SYM, "2026-11-24X10:00");
        assertErrorShape(badTime, 400, "BAD_REQUEST", LOT_CHOICES);
    }

    @Test
    @DisplayName("修改用可选批次 /{id}/lot-choices：排除本卖出自身；?tradedAtLocal 改时间后不存在的批次不列出；BUY → 422；不存在 / 别的账户 → 404；非整数 → 400")
    void sellLotChoices() {
        scenarioQ0();
        long s = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100).get("id").asLong();
        JsonNode ch = okSellChoices(s, null);
        assertThat(ch.get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(ch.get("sellTradeId").asLong()).isEqualTo(s);
        assertThat(choices(ch)).containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null",
                "A1 ASSIGN_BUY 2026-11-20T16:00:00 null 300 1800.00 6.0000 false 100");
        JsonNode moved = okSellChoices(s, "2026-11-20T10:00");
        assertThat(moved.get("tradedAtLocal").asText()).isEqualTo("2026-11-20T10:00:00");
        assertThat(choices(moved)).containsExactly(
                "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05 300 4314.00 14.3800 true null");

        Map<String, Object> before = snapshot();
        assertThat(rejected422(sellChoicesResp(ids.get("T1"), null), before, "BUSINESS_RULE_VIOLATION",
                STOCK_TRADES + "/" + ids.get("T1") + "/lot-choices")).isEqualTo("只有股票卖出可以修改所选批次");
        Resp missing = sellChoicesResp(999, null);
        assertErrorShape(missing, 404, "NOT_FOUND", STOCK_TRADES + "/999/lot-choices");
        assertThat(missing.body().get("message").asText()).isEqualTo("Stock trade 999 not found");
        assertErrorShape(get(STOCK_TRADES + "/abc/lot-choices"), 400, "BAD_REQUEST", STOCK_TRADES + "/abc/lot-choices");
        assertErrorShape(sellChoicesResp(s, "bad"), 400, "BAD_REQUEST", STOCK_TRADES + "/" + s + "/lot-choices");
        accountYiWithLot();
        accountId = B;
        Resp other = sellChoicesResp(s, null);
        accountId = A;
        assertErrorShape(other, 404, "NOT_FOUND", STOCK_TRADES + "/" + s + "/lot-choices");
    }

    // ============================================================================================== same time / 00:00

    @Test
    @DisplayName("同一时间：16:00 的指派买入可被之后录入的 16:00 卖出选中；15:59 不行；转入记 00:00，当天 00:00 的卖出可选")
    void sameTimeOrdering() {
        scenarioQ0();
        Map<String, Object> before = snapshot();
        assertThat(rejectedLots(sellResp(null, "600.00", "2026-11-20T15:59", 2, 100), before, STOCK_TRADES))
                .isEqualTo("所选批次（" + A1_DESC + "）在成交时间 2026-11-20 15:59 还不存在");
        JsonNode s = okSellLots("S", "600.00", "2026-11-20T16:00", 2, 100);
        assertThat(s.get("realizedPnl").asText()).isEqualTo("0.00");
        JsonNode s2 = okSellLots("S2", "1500.00", "2026-11-05T00:00", 1, 100);
        assertThat(sold(s2.get("soldLots"))).containsExactly(T1_SOLD + " 100 1438.00");
        assertThat(s2.get("realizedPnl").asText()).isEqualTo("62.00");
    }

    // ============================================================================================== partial deductions

    @Test
    @DisplayName("一个批次被多次部分扣（Q87）：3 股 10.00 → 1 股 3.33、1 股 3.34（6.67 × 1 ÷ 2 = 3.335 → 3.34）、最后 1 股取剩余 3.33")
    void partialDeductionsRounding() {
        scenarioQ0();
        long x = transferInId(SYM, 3, "10.00", "2026-11-06");
        ids.put("X", x);
        JsonNode a = okSellLots("S", "5.00", "2026-11-24T10:00", x, 1);
        JsonNode b = okSellLots("S2", "5.00", "2026-11-24T11:00", x, 1);
        JsonNode c = okSellLots("S3", "5.00", "2026-11-24T12:00", x, 1);
        assertThat(a.get("soldCost").asText()).isEqualTo("3.33");
        assertThat(b.get("soldCost").asText()).isEqualTo("3.34");
        assertThat(c.get("soldCost").asText()).isEqualTo("3.33");
        assertThat(c.get("realizedPnl").asText()).isEqualTo("1.67");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 300 1800.00");
        // a sale across two lots, partially: T1 50 (14.38 × 50 = 719.00) + A1 150 (900.00)
        JsonNode m = okSellLots(null, "1700.00", "2026-11-24T13:00", 2, 150, 1, 50);
        assertThat(m.get("shares").asInt()).isEqualTo(200);
        assertThat(sold(m.get("soldLots"))).as("soldLots in lot (tradedAt, id) order").containsExactly(
                T1_SOLD + " 50 719.00", A1_SOLD + " 150 900.00");
        assertThat(m.get("soldCost").asText()).isEqualTo("1619.00");
        assertThat(m.get("realizedPnl").asText()).isEqualTo("81.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 250 3595.00", "A1 ASSIGN_BUY 150 900.00");
    }

    // ============================================================================================== replay rules

    @Test
    @DisplayName("新 FIFO 出库扣到之后出库已选的股数 → 拒绝指出之后那笔；call 被指派 FIFO 同理；改为指定批次后成功")
    void newFifoOutflowHitsLaterSelection() {
        scenarioQ();
        okSellLots("S", "700.00", "2026-11-25T17:00", 1, 100);
        assertThat(stock(A, SYM)).isEqualTo("500/300/200");
        Map<String, Object> before = snapshot();
        // FIFO assignment at 16:00 takes T1 300 → the 17:00 sale's T1 100 is gone
        assertThat(rejectedLots(assignC7(3), before, ASSIGNMENTS))
                .isEqualTo("补录后，2026-11-25 17:00 卖出 QRTV 100 股 选中的批次 " + T1_DESC + " 当时只剩 0 股");
        // a FIFO sale back-filled before it does the same
        assertThat(rejectedLots(sellResp(250, "2000.00", "2026-11-24T10:00"), before, STOCK_TRADES))
                .isEqualTo("补录后，2026-11-25 17:00 卖出 QRTV 100 股 选中的批次 " + T1_DESC + " 当时只剩 50 股");

        Resp ok = assignC7(3, 1, 200, 2, 100);
        assertThat(ok.status()).as("assign -> %s", ok.body()).isEqualTo(201);
        JsonNode a = ok.body().get("assignment");
        assertThat(sold(a.get("soldLots"))).containsExactly(T1_SOLD + " 200 2876.00", A1_SOLD + " 100 600.00");
        assertThat(a.get("soldCost").asText()).isEqualTo("3476.00");
        assertThat(a.get("stockRealizedPnl").asText()).isEqualTo("-1376.00");
        assertThat(sold(stockById(ids.get("S")).get("soldLots"))).containsExactly(T1_SOLD + " 100 1438.00");
        assertThat(lots(A)).containsExactly("A1 ASSIGN_BUY 200 1200.00");
    }

    @Test
    @DisplayName("修改批次来源：日期改到出库之后 → 「当时还不存在」；股数改小 → 「当时只剩 50 股」；删除 → 「已被删除」；只改金额 → 允许，成本按比例变")
    void editingLotSources() {
        scenarioQ0();
        long s = okSellFifo("S", 100, "700.00", "2026-11-24T10:00").get("id").asLong();
        long t1 = ids.get("T1");
        Map<String, Object> before = snapshot();
        String path = STOCK_TRADES + "/" + t1;
        assertThat(rejectedLots(putStock(t1, transferEdit(300, "4314.00", "2026-11-25")), before, path))
                .isEqualTo("修改后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 转入 2026-11-25 当时还不存在");
        assertThat(rejectedLots(putStock(t1, transferEdit(50, "4314.00", "2026-11-05")), before, path))
                .isEqualTo("修改后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 " + T1_DESC + " 当时只剩 50 股");
        assertThat(rejectedLots(deleteStock(t1), before, path))
                .isEqualTo("删除后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 " + T1_DESC + " 已被删除");

        Resp amount = putStock(t1, transferEdit(300, "4500.00", "2026-11-05"));
        assertThat(amount.status()).as("only the amount -> %s", amount.body()).isEqualTo(200);
        JsonNode sale = stockById(s);
        assertThat(sold(sale.get("soldLots"))).containsExactly(T1_SOLD + " 100 1500.00");
        assertThat(sale.get("realizedPnl").asText()).isEqualTo("-800.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 200 3000.00", "A1 ASSIGN_BUY 300 1800.00");
        // moving T1 earlier (still before the sale) keeps the stored lot
        Resp earlier = putStock(t1, transferEdit(300, "4500.00", "2026-11-04"));
        assertThat(earlier.status()).as("earlier date -> %s", earlier.body()).isEqualTo(200);
        assertThat(stored(s)).containsExactly("T1 100 FIFO 1");
    }

    @Test
    @DisplayName("删除卖出：所扣股数恢复，之后的出库仍扣保存的批次（成本按新剩余重新分摊）")
    void deleteSaleRestoresShares() {
        scenarioQ0();
        long s1 = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100).get("id").asLong();
        long s2 = okSellLots("S2", "1400.00", "2026-11-24T11:00", 2, 200).get("id").asLong();
        assertThat(stockById(s2).get("soldCost").asText()).isEqualTo("1200.00");
        Resp d = deleteStock(s1);
        assertThat(d.status()).as("delete -> %s", d.body()).isEqualTo(204);
        assertThat(stored(s1)).isEmpty();
        JsonNode later = stockById(s2);
        assertThat(sold(later.get("soldLots"))).containsExactly(A1_SOLD + " 200 1200.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 100 600.00");
        JsonNode audit = auditItems("STOCK_TRADE").get(0);
        assertThat(audit.get("operation").asText()).isEqualTo("DELETE");
        assertThat(audit.get("before").get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(auditLots(audit.get("before"))).containsExactly("A1 ASSIGN_BUY 2026-11-20T16:00:00 null 100");
    }

    @Test
    @DisplayName("删除 call 被指派：交出的批次恢复；审计 before 带 lotMode / selectedLots；重记可另选批次（Q299）")
    void deleteCallAssignmentAndReassign() {
        scenarioQ();
        Resp r = assignC7(3, 2, 300);
        assertThat(r.status()).isEqualTo(201);
        long asg = r.body().get("id").asLong();
        long sellId = r.body().get("assignment").get("stockTradeId").asLong();
        Resp d = deleteOption(asg);
        assertThat(d.status()).as("delete ASG -> %s", d.body()).isEqualTo(204);
        assertThat(stored(sellId)).isEmpty();
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 300 1800.00");
        assertThat(cash(A)).isEqualTo("8281.00 / 0.00 / 8281.00");
        JsonNode audit = auditItems("OPTION_TRADE").get(0);
        assertThat(audit.get("operation").asText()).isEqualTo("DELETE");
        assertThat(audit.get("before").get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(auditLots(audit.get("before"))).containsExactly("A1 ASSIGN_BUY 2026-11-20T16:00:00 null 300");

        Resp again = assignC7(3, 1, 300);
        assertThat(again.status()).isEqualTo(201);
        assertThat(again.body().get("assignment").get("stockRealizedPnl").asText()).isEqualTo("-2214.00");
    }

    // ============================================================================================== PUT modes

    @Test
    @DisplayName("PUT lotMode：非法值 → BAD_REQUEST；SPECIFIED 无批次 / FIFO 带批次 → 400；BUY 带 lotMode → 400；FIFO 重新扣相同 → 没有修改；指定相同集合 → 没有修改")
    void putLotModeValidation() {
        scenarioQ0();
        long s = okSellFifo("S", 100, "700.00", "2026-11-24T10:00").get("id").asLong();
        String path = STOCK_TRADES + "/" + s;
        Map<String, Object> before = snapshot();

        assertErrorShape(putStock(s, sellEdit("FOO", 100, "700.00", "2026-11-24T10:00", null)), 400, "BAD_REQUEST",
                path);
        rejected400(putStock(s, sellEdit("SPECIFIED", null, "700.00", "2026-11-24T10:00", null)), before, path,
                "selectedLots=请至少选择一个批次");
        rejected400(putStock(s, sellEdit("FIFO", 100, "700.00", "2026-11-24T10:00", l(1, 100))), before, path,
                "selectedLots=按 FIFO 时不能指定批次");
        ObjectNode t1Edit = transferEdit(300, "4314.00", "2026-11-05");
        t1Edit.put("lotMode", "FIFO");
        rejected400(putStock(ids.get("T1"), t1Edit), before, STOCK_TRADES + "/" + ids.get("T1"),
                "lotMode=只有卖出可以选择批次");
        assertThat(rejected422(putStock(s, sellEdit("FIFO", 100, "700.00", "2026-11-24T10:00", null)), before,
                "NO_CHANGES", path)).isEqualTo("没有修改");
        assertThat(rejected422(putStock(s, sellEdit(null, 100, "700.00", "2026-11-24T10:00", null)), before,
                "NO_CHANGES", path)).isEqualTo("没有修改");
        // same lot and shares, but mode changes FIFO → SPECIFIED: lotMode is compared too → a change
        Resp mode = putStock(s, sellEdit("SPECIFIED", null, "700.00", "2026-11-24T10:00", l(1, 100)));
        assertThat(mode.status()).as("FIFO → SPECIFIED same lot -> %s", mode.body()).isEqualTo(200);
        assertThat(mode.body().get("lotMode").asText()).isEqualTo("SPECIFIED");
        Map<String, Object> after = snapshot();
        assertThat(rejected422(putStock(s, sellEdit("SPECIFIED", null, "700.00", "2026-11-24T10:00", l(1, 100))),
                after, "NO_CHANGES", path)).isEqualTo("没有修改");
        assertThat(rejectedLots(putStock(s, sellEdit("SPECIFIED", 300, "700.00", "2026-11-24T10:00", l(2, 100))),
                after, path)).isEqualTo("所选批次合计 100 股，需要 300 股");
        assertThat(rejectedLots(putStock(s, sellEdit("SPECIFIED", null, "700.00", "2026-11-20T10:00", l(2, 100))),
                after, path)).as("<时间名> = 修改后的成交时间")
                .isEqualTo("所选批次（" + A1_DESC + "）在成交时间 2026-11-20 10:00 还不存在");
    }

    @Test
    @DisplayName("PUT 不带 lotMode（旧客户端）：股数不变改时间 → 保留所扣批次；FIFO 原记录改股数 → 按新股数重新 FIFO；SPECIFIED 原记录改股数 → 「所选批次合计 100 股，需要 150 股」；只带 selectedLots → 替换")
    void putWithoutLotMode() {
        scenarioQ0();
        long spec = okSellLots("S", "700.00", "2026-11-24T10:00", 2, 100).get("id").asLong();
        long fifo = okSellFifo("S2", 100, "1500.00", "2026-11-24T11:00").get("id").asLong();

        Resp moved = putStock(spec, sellEdit(null, 100, "700.00", "2026-11-24T09:00", null));
        assertThat(moved.status()).as("move time -> %s", moved.body()).isEqualTo(200);
        assertThat(moved.body().get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(moved.body().get("soldLots"))).containsExactly(A1_SOLD + " 100 600.00");

        Map<String, Object> before = snapshot();
        assertThat(rejectedLots(putStock(spec, sellEdit(null, 150, "700.00", "2026-11-24T09:00", null)), before,
                STOCK_TRADES + "/" + spec)).isEqualTo("所选批次合计 100 股，需要 150 股");

        Resp more = putStock(fifo, sellEdit(null, 150, "1500.00", "2026-11-24T11:00", null));
        assertThat(more.status()).as("FIFO 100 → 150 -> %s", more.body()).isEqualTo(200);
        assertThat(more.body().get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(sold(more.body().get("soldLots"))).containsExactly(T1_SOLD + " 150 2157.00");

        Resp replace = putStock(spec, sellEdit(null, null, "700.00", "2026-11-24T09:00", l(1, 100)));
        assertThat(replace.status()).as("selectedLots without lotMode -> %s", replace.body()).isEqualTo(200);
        assertThat(replace.body().get("lotMode").asText()).isEqualTo("SPECIFIED");
        assertThat(sold(replace.body().get("soldLots"))).containsExactly(T1_SOLD + " 100 1438.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 50 719.00", "A1 ASSIGN_BUY 300 1800.00");
    }

    @Test
    @DisplayName("PUT 改批次后违反之后出库：卖出改指定 A1 150 → 「修改后，… 选中的批次 指派买入 … 当时只剩 50 股」")
    void putBreaksLaterSale() {
        scenarioQ0();
        long first = okSellLots("S", "700.00", "2026-11-21T10:00", 1, 100).get("id").asLong();
        okSellLots("S2", "1400.00", "2026-11-24T10:00", 2, 200);
        Map<String, Object> before = snapshot();
        assertThat(rejectedLots(putStock(first, sellEdit("SPECIFIED", null, "1750.00", "2026-11-21T10:00", l(2, 150))),
                before, STOCK_TRADES + "/" + first))
                .contains("2026-11-24 10:00 卖出 QRTV 200 股 选中的批次 " + A1_DESC)
                .isEqualTo("修改后，2026-11-24 10:00 卖出 QRTV 200 股 选中的批次 " + A1_DESC + " 当时只剩 150 股");
    }

    // ============================================================================================== exercise FIFO

    @Test
    @DisplayName("put 行权不选批次 = FIFO：交出 T1 100 股 1,438.00、800.00 − 1,438.00 = −638.00（FEAT-061 实收不扣 BTO 权利金）；exercise.lotMode FIFO；EXERCISE_SELL 也保存")
    void putExerciseFifo() {
        scenarioQ();
        openOpt("BTO", 1, "2026-12-18", "8", "PUT", "60.00", "2026-11-24T10:00");
        JsonNode t = okPost(EXERCISES, exerciseBody("2026-12-18", "8", "PUT", 1, "2026-11-25", null).toString());
        JsonNode e = t.get("exercise");
        assertThat(e.get("lotMode").asText()).isEqualTo("FIFO");
        assertThat(sold(e.get("soldLots"))).containsExactly(T1_SOLD + " 100 1438.00");
        assertThat(e.get("stockRealizedPnl").asText()).isEqualTo("-638.00");
        assertThat(stored(e.get("stockTradeId").asLong())).containsExactly("T1 100 FIFO 1");
        // a specified exercise must take exactly contracts × multiplier shares
        openOpt("BTO", 1, "2026-12-18", "9", "PUT", "70.00", "2026-11-24T11:00");
        Map<String, Object> b2 = snapshot();
        assertThat(rejectedLots(post(EXERCISES, exerciseBody("2026-12-18", "9", "PUT", 1, "2026-11-25", l(2, 50))
                .toString()), b2, EXERCISES)).isEqualTo("所选批次合计 50 股，需要 100 股");
    }
}
