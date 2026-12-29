package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-067 账户费用计入盈亏, acceptance criteria 1–10 through the API (the pages are covered by
 * e2e/tests/feat-067-account-fees.spec.ts, boundaries by {@link Feat067AccountFeesBoundarySystemTest}, the upgrade by
 * {@link Feat067AccountFeesMigrationSystemTest}). Scenario F and the checks made on every response:
 * {@link Feat067AccountFeesSystemTestBase}. Rows read "已实现 未实现的变化 (期初 -> 期末) 合计".
 */
@DisplayName("FEAT-067 账户费用：验收标准")
class Feat067AccountFeesSystemTest extends Feat067AccountFeesSystemTestBase {

    static final String STOCK_1416 = "0.00 50.00 (50.00 -> 100.00) 50.00";
    static final String OPTION_1416 = "68.70 0.65 (-0.65 -> 0.00) 69.35";
    static final String STOCK_1516 = "0.00 200.00 (-100.00 -> 100.00) 200.00";
    static final String OPTION_1516 = "68.70 10.65 (-10.65 -> 0.00) 79.35";

    private static void assertAc2(JsonNode h) {
        assertRows(h, "94.35", STOCK_1416, OPTION_1416, "68.70 50.65 (49.35 -> 100.00) 94.35", "-25.00", null);
        assertThat(change(h)).isEqualTo("-905.65 -1000.00 94.35");
    }

    @Test
    @DisplayName("AC1 出金改为费用：三天的点从出金列变为费用列，总值、总现金不变；响应、流水行、审计 = 契约示例；出金 1,000.00 不受影响")
    void ac1_withdrawalBecomesFee() {
        jiaF("WITHDRAWAL");
        assertThat(lines(history(JIA))).containsExactly(D14, D15_OUT, D16_OUT);
        JsonNode otherBefore = transferRow(JIA, 2);
        assertThat(transferRow(JIA, 3).get("hasAuditLog").asBoolean()).isFalse();

        assertThat(convertX()).isEqualTo(parse("""
                { "id": 3, "type": "FEE", "symbol": null, "amount": "25.00", "occurredAt": "2026-12-15T16:00:00Z",
                  "occurredAtLocal": "2026-12-15T11:00:00", "remark": "合股手续费",
                  "ledgerEntryId": 5, "createdAt": "2026-12-15T16:05:00Z" }"""));
        assertThat(transferRow(JIA, 3)).isEqualTo(parse("""
                { "accountId": 1, "accountName": "测试甲", "id": 5, "occurredAt": "2026-12-15T16:00:00Z",
                  "occurredAtLocal": "2026-12-15T11:00:00", "symbol": null,
                  "sourceType": "FEE", "sourceId": 3, "amount": "-25.00", "balanceAfter": "4124.35",
                  "frozenChange": "0.00", "description": null, "remark": "合股手续费", "hasAuditLog": true }"""));
        assertThat(cashLine(JIA)).isEqualTo("4043.70 0.00 4043.70");
        assertThat(lines(history(JIA))).containsExactly(D14, D15_FEE, D16_FEE);
        assertThat(transferRow(JIA, 2)).as("the other withdrawal").isEqualTo(otherBefore);

        JsonNode audits = transferAudits(JIA, 3);
        assertThat(audits).hasSize(1);
        ObjectNode a = audits.get(0).deepCopy();
        a.remove("id"); // renaming the account is audited too
        assertThat(a).isEqualTo(parse("""
                { "operatedAt": "2026-12-16T22:00:00Z", "operation": "UPDATE", "objectType": "CASH_TRANSFER", "objectId": 3,
                  "summary": "出金 25.00",
                  "before": { "id": 3, "type": "WITHDRAWAL", "symbol": null, "amount": "25.00", "occurredAt": "2026-12-15T16:00:00Z", "occurredAtLocal": "2026-12-15T11:00:00", "remark": "合股手续费" },
                  "after": { "id": 3, "type": "FEE", "symbol": null, "amount": "25.00", "occurredAt": "2026-12-15T16:00:00Z", "occurredAtLocal": "2026-12-15T11:00:00", "remark": "合股手续费" },
                  "changes": [ { "field": "type", "label": "类型", "before": "出金", "after": "费用", "text": "类型：出金 → 费用" } ],
                  "sideEffects": [], "expirationAdjustment": null }"""));
        assertThat(transferAudits(JIA, 2)).isEmpty();
    }

    @Test
    @DisplayName("AC2 区间拆分 12-14 ~ 12-16：改之前 +119.35、没有费用；改之后 +94.35、费用 −25.00；breakdown = 契约示例")
    void ac2_breakdown() {
        jiaF("WITHDRAWAL");
        assertRows(history(JIA, R1416), "119.35", STOCK_1416, OPTION_1416, "68.70 50.65 (49.35 -> 100.00) 119.35", null,
                null);
        convertX();
        JsonNode h = history(JIA, R1416);
        assertAc2(h);
        assertThat(breakdown(h)).isEqualTo(parse("""
                { "from": { "date": "2026-12-14", "status": "OK", "totalValue": "10049.35", "netInvested": "10000.00", "cumulativePnl": "49.35" },
                  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "9143.70", "netInvested": "9000.00", "cumulativePnl": "143.70" },
                  "change": { "totalValue": "-905.65", "netInvested": "-1000.00", "cumulativePnl": "94.35" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "50.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "100.00", "pnl": "50.00" },
                  "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "0.65", "unrealizedPnlFrom": "-0.65", "unrealizedPnlTo": "0.00", "pnl": "69.35" },
                  "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "50.65", "unrealizedPnlFrom": "49.35", "unrealizedPnlTo": "100.00", "pnl": "94.35" },
                  "dividends": null, "interest": null, "accountFees": "-25.00", "pendingFraction": null, "unclassified": null }"""));
        assertAc2(history(JIA, "?range=ALL"));
    }

    @Test
    @DisplayName("AC3 费用在期初日不算（+279.35，null）；改到 12-16 12:00 → 12-15 累计 −110.65，+254.35、费用 −25.00，12-14 ~ 12-16 仍 +94.35")
    void ac3_feeOnTheFirstDay() {
        jiaConverted();
        assertRows(history(JIA, R1516), "279.35", STOCK_1516, OPTION_1516, "68.70 210.65 (-110.65 -> 100.00) 279.35", null,
                null);
        okPut(x(), "FEE", "25.00", "2026-12-16T12:00", REMARK);
        assertThat(lines(history(JIA))).containsExactly(D14,
                "2026-12-15 OK 8889.35 4149.35 4900.00 -160.00 9000.00 -110.65", D16_FEE);
        assertRows(history(JIA, R1516), "254.35", STOCK_1516, OPTION_1516, "68.70 210.65 (-110.65 -> 100.00) 254.35",
                "-25.00", null);
        assertAc2(history(JIA, R1416));
        JsonNode audit = transferAudits(JIA, x()).get(0);
        assertThat(audit.get("summary").asText()).isEqualTo("费用 25.00");
        assertThat(changeTexts(audit)).containsExactly("时间：2026-12-15 11:00 → 2026-12-16 12:00");
    }

    @Test
    @DisplayName("AC4 费用改为 30.00：12-16 累计 +138.70，净投入仍 9,000.00，费用 −30.00；审计写费用")
    void ac4_amountChanged() {
        jiaConverted();
        okPut(x(), "FEE", "30.00", X_AT, REMARK);
        assertThat(lineAt(JIA, "2026-12-16")).isEqualTo("2026-12-16 OK 9138.70 4038.70 5100.00 0.00 9000.00 138.70");
        assertRows(history(JIA, R1416), "89.35", STOCK_1416, OPTION_1416, "68.70 50.65 (49.35 -> 100.00) 89.35", "-30.00",
                null);
        assertThat(pnlLine(JIA, "")).isEqualTo("1 68.70 -30.00 168.70 138.70");
        JsonNode audit = transferAudits(JIA, x()).get(0);
        assertThat(audit.get("summary").asText()).isEqualTo("费用 25.00");
        assertThat(changeTexts(audit)).containsExactly("金额：25.00 → 30.00");
        assertThat(audit.get("before").get("type").asText()).isEqualTo("FEE");
    }

    @Test
    @DisplayName("AC4 删除费用：总现金 4,068.70；12-16 9,168.70 / 9,000.00 / +168.70；+119.35、没有费用；审计有删除记录；各接口的费用变回 null")
    void ac4_deleted() {
        jiaConverted();
        okDelete(x());
        assertThat(cashLine(JIA)).isEqualTo("4068.70 0.00 4068.70");
        assertThat(lineAt(JIA, "2026-12-16")).isEqualTo("2026-12-16 OK 9168.70 4068.70 5100.00 0.00 9000.00 168.70");
        assertRows(history(JIA, R1416), "119.35", STOCK_1416, OPTION_1416, "68.70 50.65 (49.35 -> 100.00) 119.35", null,
                null);
        assertThat(pnlLine(JIA, "")).isEqualTo("1 68.70 null 168.70 null");
        assertThat(dashLine(JIA)).isEqualTo("68.70 (1) 68.70 (1) fees: null");
        JsonNode audits = transferAudits(JIA, x());
        assertThat(audits).hasSize(2);
        JsonNode deleted = audits.get(0);
        assertThat(deleted.get("operation").asText()).isEqualTo("DELETE");
        assertThat(deleted.get("summary").asText()).isEqualTo("费用 25.00");
        assertThat(deleted.get("before").get("type").asText()).isEqualTo("FEE");
        assertThat(deleted.get("after").isNull()).isTrue();
    }

    @Test
    @DisplayName("AC5 盈亏汇总：完整响应 = 契约示例；扣除费用后合计 = 12-16 累计盈亏；12-15 只有费用；12-16 没有费用")
    void ac5_pnlSummary() {
        jiaConverted();
        assertThat(pnl(JIA, "")).isEqualTo(parse("""
                { "startDate": null, "endDate": null, "closedCount": 1, "realizedPnlTotal": "68.70",
                  "option": { "closedCount": 1, "realizedPnl": "68.70" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "byMonth": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "unrealized": {
                    "asOfDate": "2026-12-16",
                    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null, "quotesLastSuccessAt": "2026-12-16T21:20:00Z", "quotesLastSuccessAtLocal": "2026-12-16T16:20:00" },
                  "realizedPlusUnrealized": { "option": "68.70", "stock": "100.00", "total": "168.70" },
                  "dividends": null, "interest": null, "accountFees": "-25.00", "realizedPlusUnrealizedAfterFees": "143.70",
                  "period": { "asOfDate": "2026-12-16", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-16" },
                  "allTime": {
                    "option": { "realizedPnl": "68.70", "unrealizedPnl": "0.00", "pnl": "68.70" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                    "dividends": null, "interest": null, "beforeFees": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "168.70" },
                    "accountFees": "-25.00",
                    "total": { "realizedPnl": "68.70", "unrealizedPnl": "100.00", "pnl": "143.70" } },
                  "monthSeries": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolRanking": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolTable": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                      "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": null } ] }"""));
        assertPnlPageEqualsHistory(JIA);

        JsonNode day15 = pnl(JIA, days("2026-12-15", "2026-12-15"));
        assertThat(day15.get("bySymbol")).isEmpty();
        assertThat(day15.get("byMonth")).isEmpty();
        assertThat(pnlLine(JIA, days("2026-12-15", "2026-12-15"))).isEqualTo("0 0.00 -25.00 null null");
        assertThat(pnlLine(JIA, days("2026-12-16", "2026-12-16"))).isEqualTo("1 68.70 null null null");
        assertThat(pnlLine(JIA, days("2026-12-14", "2026-12-14"))).isEqualTo("0 0.00 null null null");
        // one end only (contract): a date is given, so there is no combined total
        assertThat(pnlLine(JIA, "?startDate=2026-12-15")).isEqualTo("1 68.70 -25.00 null null");
        assertThat(pnlLine(JIA, "?endDate=2026-12-15")).isEqualTo("0 0.00 -25.00 null null");
        assertThat(pnlLine(JIA, "?startDate=2026-12-16")).isEqualTo("1 68.70 null null null");
    }

    @Test
    @DisplayName("AC5 首页：完整响应 = 契约示例；已实现总计、本月仍 +68.70（1 笔），费用总计、本月都是 −25.00")
    void ac5_dashboard() {
        jiaConverted();
        assertThat(okAs(JIA, DASHBOARD)).isEqualTo(parse("""
                { "asOfDate": "2026-12-16", "currentMonth": "2026-12",
                  "cash": { "totalCash": "4043.70", "frozenCash": "0.00", "availableCash": "4043.70" },
                  "realizedPnl": { "closedCount": 1, "total": "68.70" },
                  "currentMonthRealizedPnl": { "closedCount": 1, "total": "68.70" },
                  "positions": { "positionCount": 0, "frozenTotal": "0.00", "expiringWithin7DaysCount": 0, "expiredUnprocessedCount": 0 },
                  "stockPositions": { "positionCount": 1 },
                  "dividends": null, "interest": null, "accountFees": { "total": "-25.00", "currentMonth": "-25.00" } }"""));
    }

    /** Every read that shows trades; fees must not appear in any of them (rule 5). */
    private Map<String, JsonNode> tradeReads() {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String p : List.of(CLOSED + "?size=100", STATISTICS + "?range=ALL", STATISTICS + "?range=THIS_YEAR",
                STATISTICS + "/expiration-weeks", OPTION_POSITIONS, STOCK_POSITIONS, UNREALIZED, UNDERLYING, GREEKS,
                TRADES + "?size=100", STOCK_TRADES + "?size=100", "/api/option-rolls/chains")) {
            out.put(p, okAs(JIA, p));
        }
        for (String q : List.of("", days("2026-12-15", "2026-12-16"))) {
            out.put(PNL + q, realizedPart(okAs(JIA, PNL + q)));
            out.put(PNL + q + " combined", okAs(JIA, PNL + q).get("realizedPlusUnrealized"));
        }
        JsonNode d = okAs(JIA, DASHBOARD);
        out.put("home", d.get("realizedPnl"));
        out.put("home month", d.get("currentMonthRealizedPnl"));
        return out;
    }

    @Test
    @DisplayName("AC6 已平仓、按标的、按月、统计（含胜率）、持仓、展期链：X 是出金、费用、改金额、删除后逐字相同")
    void ac6_tradeFiguresUnchanged() {
        jiaF("WITHDRAWAL");
        Map<String, JsonNode> before = tradeReads();
        assertThat(closedTotal(JIA)).contains("68.70");
        convertX();
        assertThat(tradeReads()).isEqualTo(before);
        okPut(x(), "FEE", "3000.00", X_AT, REMARK);
        assertThat(tradeReads()).isEqualTo(before);
        okDelete(x());
        assertThat(tradeReads()).isEqualTo(before);
    }

    @Test
    @DisplayName("AC7 全部账户：期末 11,133.70 / 11,000.00 / +133.70；+84.35 = +50.00 + 69.35 − 35.00；盈亏汇总 −35.00、+133.70；首页；合并流水")
    void ac7_allAccounts() {
        jiaConverted();
        yiF();
        JsonNode h = history(ALL, R1416);
        assertThat(end(h, "from")).isEqualTo("2026-12-14 OK 12049.35 12000.00 49.35");
        assertThat(end(h, "to")).isEqualTo("2026-12-16 OK 11133.70 11000.00 133.70");
        assertRows(h, "84.35", STOCK_1416, OPTION_1416, "68.70 50.65 (49.35 -> 100.00) 84.35", "-35.00", null);
        assertAc2(history(JIA, R1416));
        JsonNode yi = history(YI, R1416);
        assertRows(yi, "-10.00", ZERO_ROW, ZERO_ROW, "0.00 0.00 (0.00 -> 0.00) -10.00", "-10.00", null);
        assertThat(end(yi, "to")).isEqualTo("2026-12-16 OK 1990.00 2000.00 -10.00");
        // X is on the first day: only the fee of 测试乙
        assertThat(accountFees(history(ALL, R1516))).isEqualTo("-10.00");

        assertThat(pnlLine(ALL, "")).isEqualTo("1 68.70 -35.00 168.70 133.70");
        assertThat(pnlLine(YI, "")).isEqualTo("0 0.00 -10.00 0.00 -10.00");
        assertThat(pnlLine(ALL, days("2026-12-16", "2026-12-16"))).isEqualTo("1 68.70 -10.00 null null");
        assertThat(dashLine(ALL)).isEqualTo("68.70 (1) 68.70 (1) fees: -35.00 -35.00");
        for (String account : List.of(JIA, YI, ALL)) {
            assertPnlPageEqualsHistory(account);
        }
        JsonNode row = transferRow(ALL, x());
        assertThat(row.get("sourceType").asText()).isEqualTo("FEE");
        assertThat(row.get("accountName").asText()).isEqualTo(JIA_NAME);
        assertThat(row.get("balanceAfter").asText()).as("own account balance").isEqualTo("4124.35");
        assertThat(row.get("hasAuditLog").asBoolean()).isTrue();
    }

    @Test
    @DisplayName("AC8 与待入账零股同在：12-15 ~ 12-16 −81.00 = −26.00 − 15.00 − 40.00；12-15 ~ 12-18 −28.00 = −13.00 − 15.00，零股 null")
    void ac8_withPendingFraction() {
        bingF();
        // while 40.00 is pending the P&L page is 40.00 above 累计盈亏: 36.00 − 15.00 = 21.00, −19.00
        assertThat(pnlLine(JIA, "")).isEqualTo("0 0.00 -15.00 36.00 21.00");
        assertThat(point(history(JIA), "2026-12-18").get("cumulativePnl").asText()).isEqualTo("-19.00");
        okCash("CASH", st.get("SPLIT"), "41.00", "2026-12-18");

        JsonNode split = history(JIA, R1516);
        assertThat(breakdown(split)).isEqualTo(parse("""
                { "from": { "date": "2026-12-15", "status": "OK", "totalValue": "2050.00", "netInvested": "2000.00", "cumulativePnl": "50.00" },
                  "to": { "date": "2026-12-16", "status": "OK", "totalValue": "1969.00", "netInvested": "2000.00", "cumulativePnl": "-31.00" },
                  "change": { "totalValue": "-81.00", "netInvested": "0.00", "cumulativePnl": "-81.00" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-26.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "24.00", "pnl": "-26.00" },
                  "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "0.00", "unrealizedPnlFrom": "0.00", "unrealizedPnlTo": "0.00", "pnl": "0.00" },
                  "total": { "realizedPnl": "0.00", "unrealizedPnlChange": "-26.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "24.00", "pnl": "-81.00" },
                  "dividends": null, "interest": null, "accountFees": "-15.00", "pendingFraction": "-40.00", "unclassified": null }"""));
        JsonNode whole = history(JIA, R1518);
        assertRows(whole, "-28.00", "1.00 -14.00 (50.00 -> 36.00) -13.00", ZERO_ROW, "1.00 -14.00 (50.00 -> 36.00) -28.00",
                "-15.00", null);
        assertThat(end(whole, "to")).isEqualTo("2026-12-18 OK 2022.00 2000.00 22.00");
        // the fee is on the first day of 12-16 ~ 12-18: +13.00 + 40.00
        assertRows(history(JIA, R1618), "53.00", "1.00 12.00 (24.00 -> 36.00) 13.00", ZERO_ROW,
                "1.00 12.00 (24.00 -> 36.00) 53.00", null, "40.00");
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("AC9 现金检查：费用 1,119.36 被拒（需要 1,119.36，可用 1,119.35），什么都没保存；1,119.35 成功，可用 0.00、冻结不变")
    void ac9_cashCheck() {
        ding();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(postTransfer("FEE", "1119.36", "2026-12-14T11:00", REMARK), before, "CASH_INSUFFICIENT",
                TRANSFERS)).isEqualTo("可用现金不足：需要 1,119.36，可用 1,119.35");
        long id = okTransfer("FEE", "1119.35", "2026-12-14T11:00", REMARK);
        assertThat(cashLine(JIA)).isEqualTo("4000.00 4000.00 0.00");
        JsonNode row = transferRow(JIA, id);
        assertThat(row.get("sourceType").asText()).isEqualTo("FEE");
        assertThat(row.get("amount").asText()).isEqualTo("-1119.35");
        assertThat(row.get("frozenChange").asText()).isEqualTo("0.00");
        assertThat(row.get("hasAuditLog").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("AC10 X 仍是出金：账户表现同出金列；三个接口的费用字段都是 null，其它数字不变；单账户和全部账户")
    void ac10_noFees() {
        jiaF("WITHDRAWAL");
        for (String account : List.of(JIA, ALL)) {
            JsonNode h = history(account);
            assertThat(lines(h)).containsExactly(D14, D15_OUT, D16_OUT);
            assertThat(breakdown(h).has("accountFees")).isTrue();
            assertThat(accountFees(h)).isNull();
            assertThat(pnlLine(account, "")).isEqualTo("1 68.70 null 168.70 null");
            assertThat(pnlLine(account, days("2026-12-15", "2026-12-15"))).isEqualTo("0 0.00 null null null");
            assertThat(dashLine(account)).isEqualTo("68.70 (1) 68.70 (1) fees: null");
            assertPnlPageEqualsHistory(account);
        }
        assertThat(transferRow(JIA, x()).get("sourceType").asText()).isEqualTo("WITHDRAWAL");
        assertThat(transferAudits(JIA, x())).isEmpty();
    }
}
