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
 * QA system tests for FEAT-068, acceptance criteria 1–10 through the API (pages: e2e/tests/feat-068-dividends-interest.spec.ts;
 * boundaries: {@link Feat068DividendsInterestBoundarySystemTest}; upgrade: {@link Feat068DividendsInterestMigrationSystemTest}).
 * Scenario H and the checks made on every response: {@link Feat068DividendsInterestSystemTestBase}.
 */
@DisplayName("FEAT-068 股息、利息计入盈利：验收标准")
class Feat068DividendsInterestSystemTest extends Feat068DividendsInterestSystemTestBase {

    static final String STOCK_H = "0.00 100.00 (0.00 -> 100.00) 100.00";
    static final String OPTION_H = "68.70 -9.35 (9.35 -> 0.00) 59.35";
    static final String TOTAL_H = "68.70 90.65 (9.35 -> 100.00) ";

    @Test
    @DisplayName("AC1 入金改为股息 ZEXA：三天净投入和累计盈亏从入金列变为股息列，总值不变；总现金仍 5,091.90；响应、流水行、审计 = 契约示例")
    void ac1_depositBecomesDividend() {
        scenarioHAsDeposit();
        assertThat(netAndPnl(history(JIA), "2026-12-18", "2026-12-21", LAST)).containsExactly(
                "2026-12-18 10009.35 10000.00 9.35", "2026-12-21 10024.35 10045.00 -20.65",
                "2026-12-28 10191.90 10045.00 146.90");
        assertThat(cumulative(JIA)).isEqualTo("146.90");

        assertThat(convertXToDividend()).isEqualTo(parse("""
                { "id": 2, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z",
                  "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红", "ledgerEntryId": 4,
                  "createdAt": "2026-12-21T16:05:00Z" }"""));
        assertThat(transferRow(JIA, 2)).isEqualTo(parse("""
                { "accountId": 1, "accountName": "测试甲", "id": 4, "occurredAt": "2026-12-21T16:00:00Z",
                  "occurredAtLocal": "2026-12-21T11:00:00", "sourceType": "DIVIDEND", "sourceId": 2, "symbol": "ZEXA",
                  "amount": "45.00", "balanceAfter": "5194.35", "frozenChange": "0.00", "description": null,
                  "remark": "分红", "hasAuditLog": true }"""));
        assertThat(cashLine(JIA)).isEqualTo("5091.90 0.00 5091.90");
        JsonNode h = history(JIA);
        assertThat(lineAt(JIA, "2026-12-18")).isEqualTo("2026-12-18 OK 10009.35 5149.35 5000.00 -140.00 10000.00 9.35");
        assertThat(lineAt(JIA, "2026-12-21")).isEqualTo("2026-12-21 OK 10024.35 5194.35 4950.00 -120.00 10000.00 24.35");
        assertThat(line(point(h, LAST))).isEqualTo("2026-12-28 OK 10191.90 5091.90 5100.00 0.00 10000.00 191.90");

        JsonNode audits = transferAudits(JIA, 2);
        assertThat(audits).hasSize(1);
        ObjectNode a = audits.get(0).deepCopy();
        a.remove("id"); // renaming the account is audited too
        assertThat(a).isEqualTo(parse("""
                { "operatedAt": "2026-12-29T15:05:00Z", "operation": "UPDATE", "objectType": "CASH_TRANSFER", "objectId": 2,
                  "summary": "入金 45.00",
                  "before": { "id": 2, "type": "DEPOSIT", "symbol": null, "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
                  "after": { "id": 2, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "45.00", "occurredAt": "2026-12-21T16:00:00Z", "occurredAtLocal": "2026-12-21T11:00:00", "remark": "分红" },
                  "changes": [
                    { "field": "type", "label": "类型", "before": "入金", "after": "股息", "text": "类型：入金 → 股息" },
                    { "field": "symbol", "label": "标的", "before": "—", "after": "ZEXA", "text": "标的：— → ZEXA" } ],
                  "sideEffects": [], "expirationAdjustment": null }"""));
    }

    @Test
    @DisplayName("AC2 直接录入：\" zexa \" → ZEXA，总现金 5,097.90、12-28 累计 +197.90、净投入不变；ZE-XA 报在 symbol 且不保存；留空能保存")
    void ac2_directEntryAndSymbol() {
        scenarioH();
        JsonNode saved = okPost(withSymbol(transferJson("DIVIDEND", "6.00", "2026-12-28T12:00", null), " zexa "));
        assertThat(saved.get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(transferRow(JIA, saved.get("id").asLong()).get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(cashLine(JIA)).isEqualTo("5097.90 0.00 5097.90");
        assertThat(netAndPnl(history(JIA), LAST)).containsExactly("2026-12-28 10197.90 10000.00 197.90");
        assertThat(cumulative(JIA)).isEqualTo("197.90");

        Map<String, Object> before = snapshot();
        rejected400(post(TRANSFERS, withSymbol(transferJson("DIVIDEND", "6.00", "2026-12-28T12:00", null), "ZE-XA").toString()),
                before, TRANSFERS, "symbol=标的只能包含字母、数字和点");
        JsonNode blank = okPost(withSymbol(transferJson("DIVIDEND", "1.00", "2026-12-28T12:00", null), ""));
        assertThat(blank.get("symbol").isNull()).isTrue();
        assertThat(cashLine(JIA)).isEqualTo("5098.90 0.00 5098.90");
    }

    @Test
    @DisplayName("AC3 总览：累计盈亏 +191.90，组成 = 契约示例的完整响应；带不带 range、任何范围下 allTime 都相同")
    void ac3_composition() {
        scenarioH();
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(p).isEqualTo(parse("""
                {
                  "startDate": null, "endDate": null, "closedCount": 1, "realizedPnlTotal": "68.70",
                  "option": { "closedCount": 1, "realizedPnl": "68.70" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "byMonth": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "unrealized": {
                    "asOfDate": "2026-12-29",
                    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null, "quotesLastSuccessAt": "2026-12-29T15:05:00Z", "quotesLastSuccessAtLocal": "2026-12-29T10:05:00" },
                  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
                  "dividends": "45.00", "interest": "3.20", "accountFees": "-25.00", "realizedPlusUnrealizedAfterFees": "191.90",
                  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-29" },
                  "allTime": {
                    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                    "dividends": "45.00", "interest": "3.20",
                    "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "216.90" },
                    "accountFees": "-25.00",
                    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "191.90" } },
                  "monthSeries": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolRanking": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolTable": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" } ]
                }"""));
        assertThat(summary(JIA, "")).isEqualTo(p);
        for (String range : List.of("?range=LAST_1_MONTH", "?range=THIS_YEAR", R2128, to("2026-12-20"), from("2027-01-01"))) {
            assertThat(summary(JIA, range).get("allTime")).as(range).isEqualTo(p.get("allTime"));
        }
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("AC4 12-18 ~ 12-28：X 为入金 +137.55；为股息 +182.55 = 股票 +100.00、期权 +59.35、股息 +45.00、利息 +3.20、费用 −25.00；完整 breakdown = 契约示例")
    void ac4_breakdown() {
        scenarioHAsDeposit();
        JsonNode old = history(JIA, R1828);
        assertRows(old, "137.55", STOCK_H, OPTION_H, TOTAL_H + "137.55", "-25.00", null);
        assertThat(income3(breakdown(old))).isEqualTo("null 3.20 -25.00");
        convertXToDividend();
        JsonNode h = history(JIA, R1828);
        assertRows(h, "182.55", STOCK_H, OPTION_H, TOTAL_H + "182.55", "-25.00", null);
        assertThat(breakdown(h)).isEqualTo(parse("""
                { "from": { "date": "2026-12-18", "status": "OK", "totalValue": "10009.35", "netInvested": "10000.00", "cumulativePnl": "9.35" },
                  "to": { "date": "2026-12-28", "status": "OK", "totalValue": "10191.90", "netInvested": "10000.00", "cumulativePnl": "191.90" },
                  "change": { "totalValue": "182.55", "netInvested": "0.00", "cumulativePnl": "182.55" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "100.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "100.00", "pnl": "100.00" },
                  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-9.35", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "0.00", "pnl": "59.35" },
                  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "90.65", "unrealizedPnlFrom": "9.35", "unrealizedPnlTo": "100.00", "pnl": "182.55" },
                  "dividends": "45.00", "interest": "3.20", "accountFees": "-25.00", "pendingFraction": null, "unclassified": null }"""));
    }

    @Test
    @DisplayName("AC5 12-21 ~ 12-28：+167.55，拆分没有股息、利息 +3.20，范围内股息 +45.00；X 改到 12-22 12:00 → 12-21 累计 −20.65、+212.55、股息行 +45.00")
    void ac5_rangeEnds() {
        scenarioH();
        JsonNode h = history(JIA, R2128);
        assertThat(rangePnl(h)).isEqualTo("167.55");
        assertThat(income3(breakdown(h))).isEqualTo("null 3.20 -25.00");
        JsonNode p = summary(JIA, R2128);
        assertThat(income3(p)).isEqualTo("45.00 3.20 -25.00");
        assertThat(p.get("realizedPlusUnrealized").isNull()).isTrue();
        assertThat(p.get("realizedPlusUnrealizedAfterFees").isNull()).isTrue();

        okPutBody(x(), transferJson("DIVIDEND", "45.00", "2026-12-22T12:00", X_REMARK));
        assertThat(transferRow(JIA, x()).get("symbol").asText()).as("not sent = kept").isEqualTo("ZEXA");
        JsonNode moved = history(JIA, R2128);
        assertThat(point(moved, "2026-12-21").get("cumulativePnl").asText()).isEqualTo("-20.65");
        assertThat(rangePnl(moved)).isEqualTo("212.55");
        assertThat(income3(breakdown(moved))).isEqualTo("45.00 3.20 -25.00");
    }

    @Test
    @DisplayName("AC6 持仓、已平仓、已实现、统计、展期链、策略卡片：X 是入金、股息、利息时逐字相同；ZEXA 成本 5,000.00、+100.00；已实现 1 笔 +68.70")
    void ac6_tradeFiguresUnchanged() {
        scenarioHAsDeposit();
        Map<String, JsonNode> before = tradeFigures(JIA);
        convertXToDividend();
        assertThat(tradeFigures(JIA)).isEqualTo(before);
        JsonNode zexa = okAs(JIA, STOCK_POSITIONS).get("positions").get(0);
        assertThat(zexa.get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(zexa.get("totalCost").asText()).isEqualTo("5000.00");
        assertThat(zexa.get("unrealizedPnl").asText()).isEqualTo("100.00");
        assertThat(closedTotal(JIA)).contains("68.70");
        okPutBody(x(), transferJson("INTEREST", "45.00", X_AT_H, X_REMARK));
        assertThat(tradeFigures(JIA)).isEqualTo(before);
    }

    @Test
    @DisplayName("AC7 首页 = 契约示例；全部账户 12-28 12,193.70 / 12,000.00、累计 +193.70 = 股息 45.00 + 利息 5.00 − 费用 25.00 + 168.70")
    void ac7_dashboardAndAllAccounts() {
        scenarioH();
        assertThat(okAs(JIA, DASHBOARD)).isEqualTo(parse("""
                { "asOfDate": "2026-12-29", "currentMonth": "2026-12",
                  "cash": { "totalCash": "5091.90", "frozenCash": "0.00", "availableCash": "5091.90" },
                  "realizedPnl": { "closedCount": 1, "total": "68.70" },
                  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
                  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
                  "stockPositions": { "positionCount": 1 },
                  "dividends": { "total": "45.00", "currentMonth": "45.00" },
                  "interest": { "total": "3.20", "currentMonth": "3.20" },
                  "accountFees": { "total": "-25.00", "currentMonth": "-25.00" } }"""));
        yi(false);
        assertThat(netAndPnl(history(ALL), LAST)).containsExactly("2026-12-28 12193.70 12000.00 193.70");
        JsonNode a = summary(ALL, "?range=ALL").get("allTime");
        assertThat(income3(a)).isEqualTo("45.00 5.00 -25.00");
        assertThat(a.get("beforeFees").get("pnl").asText()).isEqualTo("218.70");
        assertThat(a.get("total").get("pnl").asText()).isEqualTo("193.70");
        assertThat(cumulative(YI)).isEqualTo("1.80");
        JsonNode d = okAs(ALL, DASHBOARD);
        assertThat(d.get("dividends").get("total").asText()).isEqualTo("45.00");
        assertThat(d.get("interest").get("total").asText()).isEqualTo("5.00");
        assertThat(d.get("interest").get("currentMonth").asText()).isEqualTo("5.00");
        JsonNode row = transferRow(ALL, x());
        assertThat(row.get("sourceType").asText() + " " + row.get("symbol").asText()).isEqualTo("DIVIDEND ZEXA");
        assertThat(row.get("accountName").asText()).isEqualTo(JIA_NAME);
        assertThat(income3(breakdown(history(ALL, R1828)))).isEqualTo("45.00 5.00 -25.00");
        assertPnlPageEqualsHistory(ALL);
    }

    @Test
    @DisplayName("AC8 改为 40.00 → +186.90；改回入金 → 标的清空（审计可见）、10,045.00 / +146.90；删除 → 现金 5,046.90、10,146.90 / 10,000.00 / +146.90、股息变回 null")
    void ac8_editAndDelete() {
        scenarioH();
        okPutBody(x(), withSymbol(transferJson("DIVIDEND", "40.00", X_AT_H, X_REMARK), "ZEXA"));
        assertThat(netAndPnl(history(JIA), LAST)).containsExactly("2026-12-28 10186.90 10000.00 186.90");
        JsonNode audit = transferAudits(JIA, x()).get(0);
        assertThat(audit.get("summary").asText()).isEqualTo("股息 ZEXA 45.00");
        assertThat(changeTexts(audit)).containsExactly("金额：45.00 → 40.00");
        okPutBody(x(), withSymbol(transferJson("DIVIDEND", "45.00", X_AT_H, X_REMARK), "ZEXA"));

        JsonNode back = okPutBody(x(), transferJson("DEPOSIT", "45.00", X_AT_H, X_REMARK));
        assertThat(back.get("symbol").isNull()).isTrue();
        assertThat(netAndPnl(history(JIA), LAST)).containsExactly("2026-12-28 10191.90 10045.00 146.90");
        assertThat(changeTexts(transferAudits(JIA, x()).get(0))).containsExactly("类型：股息 → 入金", "标的：ZEXA → —");
        assertThat(cumulative(JIA)).isEqualTo("146.90");

        convertXToDividend();
        okDelete(x());
        assertThat(cashLine(JIA)).isEqualTo("5046.90 0.00 5046.90");
        assertThat(netAndPnl(history(JIA), LAST)).containsExactly("2026-12-28 10146.90 10000.00 146.90");
        assertThat(income3(summary(JIA, "?range=ALL").get("allTime"))).isEqualTo("null 3.20 -25.00");
        assertThat(okAs(JIA, DASHBOARD).get("dividends").isNull()).isTrue();
        JsonNode deleted = transferAudits(JIA, x()).get(0);
        assertThat(deleted.get("operation").asText()).isEqualTo("DELETE");
        assertThat(deleted.get("summary").asText()).isEqualTo("股息 ZEXA 45.00");
        assertThat(deleted.get("before").get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(deleted.get("after").isNull()).isTrue();
    }

    @Test
    @DisplayName("AC9 现金检查：删除股息、改为 29.99 都被拒（−30.00、−0.01），什么都不变；改为 30.00 成功，总现金 0.00")
    void ac9_cashCheck() {
        setNow(NOW_G);
        depositId("1000.00", "2026-12-14T10:00");
        long id = dividend(null, "50.00", "2026-12-21T10:00");
        okTransfer("WITHDRAWAL", "1030.00", "2026-12-22T10:00", null);
        String path = TRANSFERS + "/" + id;
        Map<String, Object> before = snapshot();
        assertThat(rejected422(exchange(HttpMethod.DELETE, path, null), before, "CASH_INSUFFICIENT", path))
                .isEqualTo("可用现金不足：删除后 2026-12-22 10:00 时可用现金将变为 −30.00");
        assertThat(rejected422(putTransfer(id, "DIVIDEND", "29.99", "2026-12-21T10:00", null), before,
                "CASH_INSUFFICIENT", path)).isEqualTo("可用现金不足：修改后 2026-12-22 10:00 时可用现金将变为 −0.01");
        okPut(id, "DIVIDEND", "30.00", "2026-12-21T10:00", null);
        assertThat(cashLine(JIA)).isEqualTo("0.00 0.00 0.00");
    }

    @Test
    @DisplayName("AC10 没有股息和利息的账户：各处合计都是 null，累计盈亏 = 期权 + 股票 − 费用；入金仍是入金")
    void ac10_noIncome() {
        scenarioHAsDeposit();
        okDelete(ids.get("INT"));
        for (String account : List.of(JIA, ALL)) {
            JsonNode p = summary(account, "?range=ALL");
            assertThat(income3(p)).isEqualTo("null null -25.00");
            assertThat(composition(p)).isEqualTo("68.70 0.00 68.70 | 0.00 100.00 100.00 | 68.70 100.00 168.70 | -25.00 | "
                    + "68.70 100.00 143.70");
            assertThat(income3(breakdown(history(account, R1828)))).isEqualTo("null null -25.00");
            JsonNode d = okAs(account, DASHBOARD);
            assertThat(d.get("dividends").isNull()).isTrue();
            assertThat(d.get("interest").isNull()).isTrue();
            assertPnlPageEqualsHistory(account);
        }
        assertThat(transferRow(JIA, x()).get("sourceType").asText()).isEqualTo("DEPOSIT");
        assertThat(transferAudits(JIA, x())).isEmpty();
    }
}
