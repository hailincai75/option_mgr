package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-028 股票拆股 / 合股: acceptance criteria 1–10 of docs/requirements/FEAT-028-stock-split.md
 * over HTTP, checked against docs/api/FEAT-028.md. Edge cases and the other rejection reasons are in
 * {@link Feat028StockSplitBoundarySystemTest}. Scenario S: see {@link Feat028StockSplitSystemTestBase}.
 *
 * <p>Hand calculation for "记 8 : 1" (H = 124, T1 90 shares 900.00, T2 34 shares 272.00): N = ⌊124 / 8⌋ = 15,
 * f = 15.5 − 15 = 0.5; T2 → ⌊34 / 8⌋ = 4 shares (272.00, 68.0000); T1 → 15 − 4 = 11 shares; fraction cost =
 * 900.00 × 0.5 / 11.5 = 39.1304… → 39.13; T1 900.00 − 39.13 = 860.87 (78.2609); total 1,132.87 = 1,172.00 − 39.13,
 * average 1,132.87 / 15 = 75.5247.
 */
@DisplayName("FEAT-028 股票拆股 / 合股（验收标准）")
class Feat028StockSplitSystemTest extends Feat028StockSplitSystemTestBase {

    static final List<String> AC1_LOTS = List.of("T1 TRANSFER_IN 90 900.00 → 11 860.87 78.2609 true",
            "T2 BUY 34 272.00 → 4 272.00 68.0000 false");
    static final String AC1_HEAD = "REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
            + "124→15 1172.00→1132.87 75.5247";
    static final List<String> AC2_POS_LOTS = List.of("T1 TRANSFER_IN 100 11 860.87 78.2609",
            "T2 BUY 34 4 272.00 68.0000");

    // ============================================================================================== AC 1

    @Test
    @DisplayName("AC1 试算 8 : 1 → 124 → 15 股，零股 0.5000、成本 39.13；T1 90 → 11 股 860.87 每股 78.2609；T2 34 → 4 股 272.00 68.0000；不产生记录")
    void ac1_preview() {
        scenarioS();
        Map<String, Object> before = snapshot();
        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo(AC1_HEAD);
        assertThat(p.get("ratioOld").asInt()).isEqualTo(8);
        assertThat(p.get("ratioNew").asInt()).isEqualTo(1);
        assertThat(fraction(p)).isEqualTo("0.5000 39.13 T1 null null null null null");
        assertThat(p.get("fraction").get("sourceLot")).isEqualTo(parse("""
                { "tradeId": 1, "type": "TRANSFER_IN", "tradedAt": "2026-10-01T04:00:00Z",
                  "tradedAtLocal": "2026-10-01T00:00:00", "tradeDate": "2026-10-01" }"""));
        assertThat(detailLots(p)).containsExactlyElementsOf(AC1_LOTS);
        JsonNode t2 = p.get("lots").get(1);
        assertThat(t2.get("tradedAt").asText()).isEqualTo("2026-11-10T15:00:00Z");
        assertThat(t2.get("tradedAtLocal").asText()).isEqualTo("2026-11-10T10:00:00");
        assertThat(t2.get("tradeDate").isNull()).isTrue();
        assertThat(snapshot()).as("preview writes nothing").isEqualTo(before);
    }

    // ============================================================================================== AC 2

    @Test
    @DisplayName("AC2 记 8 : 1 → ZEXA 15 股、总成本 1,132.87、平均 75.5247、零股 0.5000 待入账；批次同验收 1，零股 0.5000 / 39.13 来自 T1；现金 4,848.00；交易列表有合股 8 : 1；已平仓与汇总不变；T1、T2、S1 不变")
    void ac2_reverseSplitPendingFraction() {
        scenarioS();
        JsonNode t1 = stockById(1);
        JsonNode t2 = stockById(2);
        JsonNode s1 = stockById(3);
        JsonNode closedBefore = okAs(ACC2, CLOSED + "?size=100");
        JsonNode pnlBefore = okAs(ACC2, PNL);
        long audits = count("audit_record");
        long ledger = count("cash_ledger_entry");

        JsonNode r = okSplit("SPLIT", EFF, 8, 1);
        assertThat(r.get("id").asLong()).as("new record = stock #4").isEqualTo(4);
        assertThat(r.get("accountId").asLong()).isEqualTo(2);
        assertThat(r.get("accountName").asText()).isEqualTo("账户2");
        assertThat(r.get("tradedAt").asText()).isEqualTo("2026-12-07T14:30:00Z");
        assertThat(r.get("tradedAtLocal").asText()).isEqualTo("2026-12-07T09:30:00");
        assertThat(r.get("tradeDate").asText()).isEqualTo("2026-12-07");
        assertThat(r.get("note").isNull()).isTrue();
        assertThat(r.get("hasAuditLog").asBoolean()).isFalse();
        assertThat(r.get("createdAt").asText()).isEqualTo("2026-12-08T15:00:00Z");
        JsonNode d = r.get("split");
        assertThat(head(d)).isEqualTo(AC1_HEAD);
        assertThat(fraction(d)).isEqualTo("0.5000 39.13 T1 PENDING null null null null");
        assertThat(detailLots(d)).containsExactlyElementsOf(AC1_LOTS);
        assertThat(okGetSplit(4)).as("GET /api/stock-splits/4 = POST response").isEqualTo(r);
        assertThat(stockById(4)).as("GET /api/stock-trades/4 = same representation").isEqualTo(r);

        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("15 1132.87 75.5247 0.5000");
        assertThat(row.get("coveredShares").asInt()).isZero();
        assertThat(row.get("availableShares").asInt()).isEqualTo(15);
        assertThat(row.get("lotCount").asInt()).isEqualTo(2);
        assertThat(lots(row)).containsExactlyElementsOf(AC2_POS_LOTS);
        assertThat(adjustments(row)).containsExactly(
                "T1 [SPLIT 2026-12-07 8:1 合股 8 : 1 90→11 900.00→860.87]",
                "T2 [SPLIT 2026-12-07 8:1 合股 8 : 1 34→4 272.00→272.00]");
        assertThat(pending(row)).containsExactly("SPLIT 2026-12-07 8:1 合股 8 : 1 0.5000 39.13 T1");
        assertThat(okAs(ACC2, STOCK_POSITIONS).get("positionCount").asInt()).isEqualTo(1);

        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
        assertThat(count("cash_ledger_entry")).as("a split writes no ledger row").isEqualTo(ledger);
        assertThat(count("audit_record")).as("saving a split writes no audit").isEqualTo(audits);

        JsonNode listed = stockItems(ACC2, "").get(0);
        assertThat(listed).as("newest list item is the split, same representation").isEqualTo(r);
        assertThat(stockList(ACC2, "")).containsExactly("SPLIT SPLIT", "S1 SELL", "T2 BUY", "T1 TRANSFER_IN");

        assertThat(okAs(ACC2, CLOSED + "?size=100")).as("已平仓 unchanged").isEqualTo(closedBefore);
        assertThat(okAs(ACC2, PNL)).as("盈亏汇总 unchanged").isEqualTo(pnlBefore);
        assertThat(stockById(1)).as("T1 unchanged").isEqualTo(t1);
        assertThat(stockById(2)).as("T2 unchanged").isEqualTo(t2);
        assertThat(stockById(3)).as("S1 unchanged").isEqualTo(s1);
    }

    // ============================================================================================== AC 3

    @Test
    @DisplayName("AC3 时钟 12-11 入账 46.00（12-10）→ +6.87、零股现金流水 +46.00、现金 4,894.00、零股行消失、合股已入账 46.00；改 40.00 → +0.87、4,888.00、审计 46.00 → 40.00；删除 → 4,848.00、零股回到待入账")
    void ac3_fractionCashSettleEditDelete() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        setNow("2026-12-11T10:00");
        assertThat(closedTotal(ACC2)).isEqualTo("1 20.00");
        assertThat(pnlMonth(ACC2, "2026-12")).isNull();

        JsonNode c = okCash("CASH", split, "46.00", "2026-12-10");
        assertThat(c.get("id").asLong()).as("new record = stock #5").isEqualTo(5);
        assertThat(c.get("type").asText()).isEqualTo("FRACTION_CASH");
        assertThat(c.get("symbol").asText()).isEqualTo(SYM);
        assertThat(c.get("shares").isNull()).isTrue();
        assertThat(c.get("fractionalShares").asText()).isEqualTo("0.5000");
        assertThat(c.get("amount").asText()).isEqualTo("46.00");
        assertThat(c.get("cashChange").asText()).isEqualTo("46.00");
        assertThat(c.get("pricePerShare").asText()).isEqualTo("92.0000");
        assertThat(c.get("tradedAt").asText()).isEqualTo("2026-12-10T21:00:00Z");
        assertThat(c.get("tradedAtLocal").asText()).isEqualTo("2026-12-10T16:00:00");
        assertThat(c.get("tradeDate").asText()).isEqualTo("2026-12-10");
        assertThat(c.get("soldCost").asText()).isEqualTo("39.13");
        assertThat(c.get("realizedPnl").asText()).isEqualTo("6.87");
        assertThat(c.get("splitTradeId").asLong()).isEqualTo(split);
        assertThat(c.get("ledgerEntryId").isIntegralNumber()).isTrue();
        assertThat(c.get("hasAuditLog").asBoolean()).isFalse();
        assertThat(c.get("editable").asBoolean()).isFalse();
        assertThat(c.get("deletable").asBoolean()).isFalse();
        for (String f : List.of("split", "soldLots", "lotMode", "assignmentTradeId", "exerciseTradeId")) {
            assertThat(c.get(f).isNull()).as("FRACTION_CASH %s null", f).isTrue();
        }
        long ledgerId = c.get("ledgerEntryId").asLong();

        // 已平仓 / 盈亏汇总 / 首页 / 资金流水 / 现金
        JsonNode closed = closedStock(ACC2, 5);
        assertThat(closed).as("closed row of the fraction cash").isNotNull();
        assertThat(closed.get("action").asText()).isEqualTo("FRACTION_CASH");
        assertThat(closed.get("shares").isNull()).isTrue();
        assertThat(closed.get("fractionalShares").asText()).isEqualTo("0.5000");
        assertThat(closed.get("openingNetTotal").asText()).isEqualTo("-39.13");
        assertThat(closed.get("costPerShare").asText()).isEqualTo("78.2600");
        assertThat(closed.get("closeNetAmount").asText()).isEqualTo("46.00");
        assertThat(closed.get("pricePerShare").asText()).isEqualTo("92.0000");
        assertThat(closed.get("realizedPnl").asText()).isEqualTo("6.87");
        assertThat(closed.get("soldLots").isNull()).isTrue();
        assertThat(closed.get("splitTradeId").asLong()).isEqualTo(split);
        assertThat(closed.get("tradedAtLocal").asText()).isEqualTo("2026-12-10T16:00:00");
        assertThat(closedTotal(ACC2)).isEqualTo("2 26.87");
        assertThat(pnlMonth(ACC2, "2026-12")).isEqualTo("2026-12 1 6.87 | 0 0.00 | 1 6.87");
        assertThat(pnlMonth(ACC2, "2026-11")).as("S1 month unchanged").isEqualTo("2026-11 1 20.00 | 0 0.00 | 1 20.00");
        JsonNode dash = okAs(ACC2, DASHBOARD);
        assertThat(dashPnl(dash.get("realizedPnl"))).isEqualTo("26.87 (2)");
        assertThat(dashPnl(dash.get("currentMonthRealizedPnl"))).isEqualTo("6.87 (1)");
        JsonNode lr = ledgerRow(ACC2, "STOCK_FRACTION_CASH", 5);
        assertThat(lr).as("ledger row STOCK_FRACTION_CASH").isNotNull();
        assertThat(lr.get("id").asLong()).isEqualTo(ledgerId);
        assertThat(lr.get("amount").asText()).isEqualTo("46.00");
        assertThat(lr.get("occurredAt").asText()).isEqualTo("2026-12-10T21:00:00Z");
        assertThat(lr.get("description").asText()).isEqualTo("零股现金 0.5000 股 ZEXA（合股 8 : 1）");
        assertThat(lr.get("frozenChange").asText()).isEqualTo("0.00");
        assertThat(lr.get("hasAuditLog").asBoolean()).isFalse();
        assertThat(cash(ACC2)).isEqualTo("4894.00 / 0.00 / 4894.00");

        // 零股行消失；合股 "已入账 46.00"；持股和批次不变
        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("15 1132.87 75.5247 null");
        assertThat(row.get("pendingFractions")).isEmpty();
        assertThat(lots(row)).containsExactlyElementsOf(AC2_POS_LOTS);
        assertThat(fraction(okGetSplit(split).get("split"))).isEqualTo("0.5000 39.13 T1 SETTLED CASH 46.00 2026-12-10 6.87");
        assertThat(audits(ACC2, 5)).as("settling writes no audit").isEmpty();

        // 改为 40.00
        Resp put = putCash(split, "40.00", "2026-12-10");
        assertThat(put.status()).as("PUT fraction-cash -> %s", put.body()).isEqualTo(200);
        assertThat(put.body().get("id").asLong()).isEqualTo(5);
        assertThat(put.body().get("ledgerEntryId").asLong()).isEqualTo(ledgerId);
        assertThat(put.body().get("amount").asText()).isEqualTo("40.00");
        assertThat(put.body().get("realizedPnl").asText()).isEqualTo("0.87");
        assertThat(put.body().get("hasAuditLog").asBoolean()).isTrue();
        assertThat(cash(ACC2)).isEqualTo("4888.00 / 0.00 / 4888.00");
        assertThat(closedStock(ACC2, 5).get("realizedPnl").asText()).isEqualTo("0.87");
        assertThat(ledgerRow(ACC2, "STOCK_FRACTION_CASH", 5).get("amount").asText()).isEqualTo("40.00");
        assertThat(fraction(okGetSplit(split).get("split"))).isEqualTo("0.5000 39.13 T1 SETTLED CASH 40.00 2026-12-10 0.87");
        List<JsonNode> a = audits(ACC2, 5);
        assertThat(a).hasSize(1);
        assertThat(a.get(0).get("operation").asText()).isEqualTo("UPDATE");
        assertThat(a.get(0).get("objectType").asText()).isEqualTo("STOCK_TRADE");
        assertThat(a.get(0).get("summary").asText()).isEqualTo("零股现金 ZEXA 0.5000 股（合股 8 : 1）");
        assertThat(changeTexts(a.get(0))).containsExactly("金额：46.00 → 40.00");
        assertThat(a.get(0).get("before").get("amount").asText()).isEqualTo("46.00");
        assertThat(a.get(0).get("after").get("amount").asText()).isEqualTo("40.00");
        assertThat(a.get(0).get("sideEffects")).isEmpty();

        // 删除入账
        Resp del = deleteCash(split);
        assertThat(del.status()).as("DELETE fraction-cash -> %s", del.body()).isEqualTo(204);
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
        row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("15 1132.87 75.5247 0.5000");
        assertThat(pending(row)).containsExactly("SPLIT 2026-12-07 8:1 合股 8 : 1 0.5000 39.13 T1");
        assertThat(fraction(okGetSplit(split).get("split"))).isEqualTo("0.5000 39.13 T1 PENDING null null null null");
        assertThat(closedStock(ACC2, 5)).isNull();
        assertThat(ledgerRow(ACC2, "STOCK_FRACTION_CASH", 5)).isNull();
        assertThat(closedTotal(ACC2)).isEqualTo("1 20.00");
        assertThat(get(STOCK_TRADES + "/5").status()).isEqualTo(404);
        a = audits(ACC2, 5);
        assertThat(a).hasSize(2);
        assertThat(a.get(0).get("operation").asText()).isEqualTo("DELETE");
    }

    // ============================================================================================== AC 4

    @Test
    @DisplayName("AC4 记 1 : 2 → 248 股、1,172.00、平均 4.7258；T1 180 股 900.00、T2 68 股 272.00；没有零股，现金不变")
    void ac4_forwardSplit() {
        scenarioS();
        JsonNode p = okPreview(EFF, 1, 2);
        assertThat(head(p)).isEqualTo("SPLIT 拆股 1 : 2 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
                + "124→248 1172.00→1172.00 4.7258");
        assertThat(p.get("fraction").isNull()).isTrue();
        assertThat(detailLots(p)).containsExactly("T1 TRANSFER_IN 90 900.00 → 180 900.00 5.0000 false",
                "T2 BUY 34 272.00 → 68 272.00 4.0000 false");

        JsonNode r = okSplit("SPLIT", EFF, 1, 2);
        assertThat(r.get("split").get("fraction").isNull()).isTrue();
        assertThat(head(r.get("split"))).isEqualTo(head(p));
        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("248 1172.00 4.7258 null");
        assertThat(row.get("pendingFractions")).isEmpty();
        assertThat(lots(row)).containsExactly("T1 TRANSFER_IN 100 180 900.00 5.0000", "T2 BUY 34 68 272.00 4.0000");
        assertThat(adjustments(row)).containsExactly(
                "T1 [SPLIT 2026-12-07 1:2 拆股 1 : 2 90→180 900.00→900.00]",
                "T2 [SPLIT 2026-12-07 1:2 拆股 1 : 2 34→68 272.00→272.00]");
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
    }

    // ============================================================================================== AC 5

    @Test
    @DisplayName("AC5 账户 3 只有转入 ZEXA 5 股 50.00，记 8 : 1 → 0 股、零股 0.6250 待入账、成本 50.00；入账 4.00（12-08）→ 已实现 −46.00、现金 +4.00、ZEXA 不再显示")
    void ac5_allSharesBecomeFraction() {
        scenarioS();
        createAccount3();
        accountId = ACC3;
        st.put("L3", transferInId(SYM, 5, "50.00", "2026-11-01"));
        JsonNode acc2Before = zexaRow(ACC2);

        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
                + "5→0 50.00→0.00 null");
        assertThat(fraction(p)).isEqualTo("0.6250 50.00 L3 null null null null null");
        assertThat(detailLots(p)).containsExactly("L3 TRANSFER_IN 5 50.00 → 0 0.00 null true");

        okSplit("SPLIT3", EFF, 8, 1);
        JsonNode row = zexaRow(ACC3);
        assertThat(row).as("持股 0 但有待入账零股的标的也有一行").isNotNull();
        assertThat(pos(row)).isEqualTo("0 0.00 null 0.6250");
        assertThat(row.get("lots")).isEmpty();
        assertThat(row.get("lotCount").asInt()).isZero();
        assertThat(row.get("coveredShares").asInt()).isZero();
        assertThat(row.get("availableShares").asInt()).isZero();
        assertThat(pending(row)).containsExactly("SPLIT3 2026-12-07 8:1 合股 8 : 1 0.6250 50.00 L3");
        assertThat(okAs(ACC3, STOCK_POSITIONS).get("positionCount").asInt()).as("只数持股 > 0 的标的").isZero();
        assertThat(okAs(ACC3, DASHBOARD).get("stockPositions").get("positionCount").asInt()).isZero();
        for (JsonNode g : okAs(ACC3, UNDERLYING).get("groups")) {
            assertThat(g.get("symbol").asText()).as("0-share row forms no underlying group").isNotEqualTo(SYM);
        }
        assertThat(zexaRow(ACC2)).as("账户 2 不受影响（各账户各记各的）").isEqualTo(acc2Before);
        assertThat(cash(ACC3)).isEqualTo("0.00 / 0.00 / 0.00");

        JsonNode c = okCash("CASH3", st.get("SPLIT3"), "4.00", "2026-12-08");
        assertThat(c.get("realizedPnl").asText()).isEqualTo("-46.00");
        assertThat(c.get("soldCost").asText()).isEqualTo("50.00");
        assertThat(c.get("tradedAtLocal").asText()).as("today 16:00, after now (allowed)").isEqualTo("2026-12-08T16:00:00");
        assertThat(cash(ACC3)).isEqualTo("4.00 / 0.00 / 4.00");
        assertThat(closedStock(ACC3, st.get("CASH3")).get("realizedPnl").asText()).isEqualTo("-46.00");
        assertThat(closedTotal(ACC3)).isEqualTo("1 -46.00");
        assertThat(pnlMonth(ACC3, "2026-12")).isEqualTo("2026-12 1 -46.00 | 0 0.00 | 1 -46.00");
        assertThat(zexaRow(ACC3)).as("ZEXA 不再显示").isNull();
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
    }

    // ============================================================================================== AC 6

    @Test
    @DisplayName("AC6（FEAT-062 起 R6 取消）S 加 11-25 STO ZEXA 2026-12-18 10C 1 张：试算列出该 call（预填 ZEXA1）；不填新代码保存 → 请填写调整后的代码；填 ZEXA1 → 成功，旧合约移到 ZEXA1")
    void ac6_openOptionAdjusted() {
        scenarioS();
        ids.put("C10", open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-11-25T10:00"));
        Map<String, Object> before = snapshot();
        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo(AC1_HEAD);
        assertThat(p.get("options")).hasSize(1);
        assertThat(p.get("options").get(0).get("contractLabel").asText()).isEqualTo("ZEXA 2026-12-18 10 C");
        assertThat(p.get("options").get(0).get("newSymbolDefault").asText()).isEqualTo("ZEXA1");
        assertThat(snapshot()).as("preview writes nothing").isEqualTo(before);
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED", SPLITS))
                .isEqualTo("请填写 ZEXA 2026-12-18 10C 调整后的代码");

        ObjectNode body = splitBody(EFF, 8, 1);
        body.putArray("optionAdjustments").addObject().put("expirationDate", "2026-12-18").put("strike", "10")
                .put("optionType", "CALL").put("newSymbol", "ZEXA1");
        Resp r = post(SPLITS, body.toString());
        assertThat(r.status()).as("split with option adjustment -> %s", r.body()).isEqualTo(201);
        assertThat(head(r.body().get("split"))).isEqualTo(AC1_HEAD);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("15 1132.87 75.5247 0.5000");
        assertThat(zexaRow(ACC2).get("coveredShares").asInt()).as("ZEXA1 10C covers 12 shares").isEqualTo(12);
    }

    @Test
    @DisplayName("AC6 该 call 在 12-07 09:30 BTC 后再记 → 成功（09:30 整的记录在拆股之前，没有受影响的期权）")
    void ac6_closedAt0930Allowed() {
        scenarioS();
        open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-11-25T10:00");
        closeId("BTC", SYM, "2026-12-18", "10", "CALL", "20.00", "2026-12-07T09:30");
        JsonNode r = okSplit("SPLIT", EFF, 8, 1);
        assertThat(head(r.get("split"))).isEqualTo(AC1_HEAD);
        assertThat(r.get("split").get("options")).isEmpty();
        assertThat(pos(zexaRow(ACC2))).isEqualTo("15 1132.87 75.5247 0.5000");
    }

    @Test
    @DisplayName("AC6（FEAT-062）BTC 在 12-07 09:31 → 该合约在拆股时点之后还有记录，拒绝（试算同样）")
    void ac6_closedAt0931Rejected() {
        scenarioS();
        open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-11-25T10:00");
        closeId("BTC", SYM, "2026-12-18", "10", "CALL", "20.00", "2026-12-07T09:31");
        Map<String, Object> before = snapshot();
        String msg = "记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2026-12-18 10C 移到调整后合约，"
                + "但该合约之后还有记录（2026-12-07 09:31 BTC 1 张），请先删除这些记录";
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_LATER_OPTION_RECORDS", SPLITS)).isEqualTo(msg);
        assertThat(rejected422(previewResp(EFF, 8, 1), before, "STOCK_SPLIT_LATER_OPTION_RECORDS", PREVIEW))
                .isEqualTo(msg);
    }

    // ============================================================================================== AC 7

    @Test
    @DisplayName("AC7 拒绝：生效日 12-09 → R1；12-08 09:29 记 12-08 → R2；8 : 8 → R5；已记 8 : 1 后再记 12-07 2 : 1 → R4；入账日期 12-06 → R10；都不产生记录")
    void ac7_rejections() {
        scenarioS();
        Map<String, Object> before = snapshot();
        rejected400(splitResp("2026-12-09", 8, 1), before, SPLITS, R1);
        rejected400(previewResp("2026-12-09", 8, 1), before, PREVIEW, R1);
        rejected400(splitResp(EFF, 8, 8), before, SPLITS, R5_NEW);
        rejected400(previewResp(EFF, 8, 8), before, PREVIEW, R5_NEW);

        setNow("2026-12-08T09:29");
        before = snapshot();
        rejected400(splitResp("2026-12-08", 8, 1), before, SPLITS, R2);
        rejected400(previewResp("2026-12-08", 8, 1), before, PREVIEW, R2);

        setNow(NOW);
        okSplit("SPLIT", EFF, 8, 1);
        before = snapshot();
        assertThat(rejected422(splitResp(EFF, 2, 1), before, "STOCK_SPLIT_DUPLICATE", SPLITS)).isEqualTo(R4);
        assertThat(rejected422(previewResp(EFF, 2, 1), before, "STOCK_SPLIT_DUPLICATE", PREVIEW)).isEqualTo(R4);

        long split = st.get("SPLIT");
        rejected400(postCash(split, "46.00", "2026-12-06"), before, cashPath(split), R10);
    }

    // ============================================================================================== AC 8

    @Test
    @DisplayName("AC8 已记 8 : 1：补录 12-01 买入 8 股、补录 12-07 09:30 卖出 1 股、改 S1 股数、删 T2 → R7；录 12-07 10:00 卖出 15 股 → 扣 T1 11、T2 4，零股不变；改为 16 股 → 持股不足（Q15）")
    void ac8_lockAndAfter() {
        scenarioSWithSplit();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(post(STOCK_TRADES, stockBody("BUY", 8, "640.00", "2026-12-01T10:00").toString()),
                before, "STOCK_SPLIT_LOCKED", STOCK_TRADES)).isEqualTo(R7);
        assertThat(rejected422(post(STOCK_TRADES, stockBody("SELL", 1, "80.00", "2026-12-07T09:30").toString()),
                before, "STOCK_SPLIT_LOCKED", STOCK_TRADES)).isEqualTo(R7);
        assertThat(rejected422(putStock(3, sellEdit(9, "120.00", "2026-11-20T10:00")), before, "STOCK_SPLIT_LOCKED",
                STOCK_TRADES + "/3")).isEqualTo(R7);
        assertThat(rejected422(deleteStock(2), before, "STOCK_SPLIT_LOCKED", STOCK_TRADES + "/2")).isEqualTo(R7);

        Resp sell = post(STOCK_TRADES, stockBody("SELL", 15, "1350.00", "2026-12-07T10:00").toString());
        assertThat(sell.status()).as("SELL 15 after the split -> %s", sell.body()).isEqualTo(201);
        long s2 = sell.body().get("id").asLong();
        st.put("S2", s2);
        JsonNode sold = sell.body().get("soldLots");
        assertThat(sold).hasSize(2);
        assertThat(label(sold.get(0).get("tradeId").asLong()) + " " + sold.get(0).get("shares").asInt() + " "
                + sold.get(0).get("cost").asText()).isEqualTo("T1 11 860.87");
        assertThat(label(sold.get(1).get("tradeId").asLong()) + " " + sold.get(1).get("shares").asInt() + " "
                + sold.get(1).get("cost").asText()).isEqualTo("T2 4 272.00");
        assertThat(sell.body().get("soldCost").asText()).isEqualTo("1132.87");
        assertThat(sell.body().get("realizedPnl").asText()).isEqualTo("217.13");
        JsonNode row = zexaRow(ACC2);
        assertThat(row).as("持股 0 但仍有待入账零股：行保留").isNotNull();
        assertThat(pos(row)).isEqualTo("0 0.00 null 0.5000");
        assertThat(pending(row)).containsExactly("SPLIT 2026-12-07 8:1 合股 8 : 1 0.5000 39.13 T1");
        assertThat(cash(ACC2)).isEqualTo("6198.00 / 0.00 / 6198.00");

        before = snapshot();
        String msg = rejected422(putStock(s2, sellEdit(16, "1440.00", "2026-12-07T10:00")), before,
                "SHARES_INSUFFICIENT", STOCK_TRADES + "/" + s2);
        assertThat(msg).isEqualTo("持股不足：2026-12-07 10:00 卖出 ZEXA 16 股，当时持有 15 股");
    }

    // ============================================================================================== AC 9

    @Test
    @DisplayName("AC9 已记 8 : 1 又录 12-08 10:00 卖出 5 股 → 删合股 R8；删卖出、零股入账 46.00（12-08）后删合股 → R9；删入账后再删合股 → 恢复 124 股、1,172.00、现金 4,848.00，零股消失，审计有删除")
    void ac9_deleteSplit() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        st.put("S5", sellSharesId(SYM, 5, "450.00", "2026-12-08T10:00"));
        Map<String, Object> before = snapshot();
        assertThat(rejected422(deleteSplit(split), before, "STOCK_SPLIT_NOT_DELETABLE", SPLITS + "/" + split))
                .isEqualTo("只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-08 10:00 卖出 5 股）");

        assertThat(deleteStock(st.get("S5")).status()).isEqualTo(204);
        okCash("CASH", split, "46.00", "2026-12-08");
        before = snapshot();
        assertThat(rejected422(deleteSplit(split), before, "STOCK_SPLIT_FRACTION_SETTLED", SPLITS + "/" + split))
                .isEqualTo("请先删除 ZEXA 的零股入账（2026-12-08 46.00）");

        assertThat(deleteCash(split).status()).isEqualTo(204);
        Resp del = deleteSplit(split);
        assertThat(del.status()).as("DELETE split -> %s", del.body()).isEqualTo(204);
        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("124 1172.00 9.4516 null");
        assertThat(row.get("pendingFractions")).isEmpty();
        assertThat(lots(row)).containsExactly("T1 TRANSFER_IN 100 90 900.00 10.0000", "T2 BUY 34 34 272.00 8.0000");
        assertThat(adjustments(row)).containsExactly("T1 []", "T2 []");
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
        assertThat(getSplit(split).status()).isEqualTo(404);
        assertThat(stockList(ACC2, "")).containsExactly("S1 SELL", "T2 BUY", "T1 TRANSFER_IN");

        List<JsonNode> a = audits(ACC2, split);
        assertThat(a).as("审计有删除").hasSize(1);
        assertThat(a.get(0).get("operation").asText()).isEqualTo("DELETE");
        assertThat(a.get(0).get("summary").asText()).isEqualTo("合股 ZEXA 8 : 1（生效日 2026-12-07）");
        JsonNode b = a.get(0).get("before");
        assertThat(b.get("type").asText()).isEqualTo("SPLIT");
        assertThat(b.get("ratioOld").asInt() + ":" + b.get("ratioNew").asInt()).isEqualTo("8:1");
        assertThat(b.get("sharesBefore").asInt() + "→" + b.get("sharesAfter").asInt()).isEqualTo("124→15");
        assertThat(b.get("fractionalShares").asText()).isEqualTo("0.5000");
        assertThat(b.get("fractionCost").asText()).isEqualTo("39.13");
        assertThat(a.get(0).get("sideEffects")).isEmpty();

        // the R7 lock is gone with the split: back-filling 12-01 10:00 works again
        Resp buy = post(STOCK_TRADES, stockBody("BUY", 8, "640.00", "2026-12-01T10:00").toString());
        assertThat(buy.status()).as("BUY 12-01 after the split was deleted -> %s", buy.body()).isEqualTo(201);
    }

    // ============================================================================================== AC 10

    @Test
    @DisplayName("AC10 已记 8 : 1，现价 90.00 → 市值 1,350.00、未实现 +217.13（不含零股）；T1 11 股 78.2609 +129.13 标签合股 8 : 1（90 → 11）；T2 4 股 +88.00；全部账户数字相同、只读")
    void ac10_unrealizedAndAllAccounts() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        overrideUnderlying(SYM, "90.00");
        JsonNode row = zexaRow(ACC2);
        assertThat(row.get("quote").get("price").asText()).isEqualTo("90.00");
        assertThat(val(row)).isEqualTo("1350.00 217.13 19.17 OK null");
        assertThat(lots(row)).containsExactlyElementsOf(AC2_POS_LOTS);
        assertThat(val(row.get("lots").get(0))).isEqualTo("990.00 129.13 15.00 OK null");
        assertThat(val(row.get("lots").get(1))).isEqualTo("360.00 88.00 32.35 OK null");
        assertThat(adjustments(row)).containsExactly(
                "T1 [SPLIT 2026-12-07 8:1 合股 8 : 1 90→11 900.00→860.87]",
                "T2 [SPLIT 2026-12-07 8:1 合股 8 : 1 34→4 272.00→272.00]");
        assertThat(pos(row)).isEqualTo("15 1132.87 75.5247 0.5000");

        // 全部账户：同一行逐字相同；只读
        JsonNode all = okAs(ALL, STOCK_POSITIONS);
        assertThat(stockRowOf(all, 2, SYM)).as("ALL row = single-account row").isEqualTo(row);
        JsonNode allSplit = null;
        for (JsonNode i : okAs(ALL, STOCK_TRADES + "?size=100").get("items")) {
            if (i.get("id").asLong() == split) {
                allSplit = i;
            }
        }
        assertThat(allSplit).as("ALL stock-trade list shows the split").isNotNull();
        assertThat(allSplit).isEqualTo(stockById(split));

        Map<String, Object> before = snapshot();
        String saved = accountId;
        accountId = ALL;
        try {
            assertGuardError(previewResp(EFF, 8, 1), READ_ONLY_CODE, PREVIEW);
            assertGuardError(splitResp("2026-12-08", 1, 2), READ_ONLY_CODE, SPLITS);
            assertGuardError(putSplit(split, json.createObjectNode().put("note", "x")), READ_ONLY_CODE,
                    SPLITS + "/" + split);
            assertGuardError(deleteSplit(split), READ_ONLY_CODE, SPLITS + "/" + split);
            assertGuardError(postCash(split, "46.00", "2026-12-08"), READ_ONLY_CODE, cashPath(split));
            assertGuardError(putCash(split, "46.00", "2026-12-08"), READ_ONLY_CODE, cashPath(split));
            assertGuardError(deleteCash(split), READ_ONLY_CODE, cashPath(split));
            assertGuardError(getSplit(split), NOT_SUPPORTED_CODE, SPLITS + "/" + split);
        } finally {
            accountId = saved;
        }
        assertThat(snapshot()).isEqualTo(before);
        assertThat(exchange(HttpMethod.GET, SPLITS + "/" + split, null).status()).isEqualTo(200);
    }
}
