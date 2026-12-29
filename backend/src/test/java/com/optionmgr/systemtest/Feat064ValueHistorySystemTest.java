package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-064 账户总值历史曲线, acceptance criteria 1–8 and 10 (AC 9 = {@link
 * Feat064ValueHistoryMigrationSystemTest}, boundaries = {@link Feat064ValueHistoryBoundarySystemTest}). Scenario V and
 * helpers: {@link Feat064ValueHistorySystemTestBase}.
 */
@DisplayName("FEAT-064 账户总值历史曲线：验收标准")
class Feat064ValueHistorySystemTest extends Feat064ValueHistorySystemTestBase {

    // ============================================================================================== AC 1, 2

    @Test
    @DisplayName("AC1 场景 V 12-16 16:20 后：三个点同需求表，12-16 现金 25,149.35 / 股票 4,900.00 / 期权 −100.00；累计 +149.35 = 盈亏汇总页合计；完整响应 = 契约示例")
    void ac1_dailyPoints() {
        scenarioV();
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly(V14, V15, V16);
        assertThat(h).isEqualTo(parse("""
                {
                  "asOfDate": "2026-12-16", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-16",
                  "period": { "asOfDate": "2026-12-16", "range": "ALL", "startDate": "2026-12-14", "endDate": "2026-12-16" },
                  "firstValuedDate": "2026-12-14", "lastValuedDate": "2026-12-16",
                  "summary": {
                    "valuedCount": 3, "estimatedCount": 0, "gapCount": 0,
                    "latest": { "date": "2026-12-16", "status": "OK", "totalValue": "29949.35", "netInvested": "29800.00", "cumulativePnl": "149.35" },
                    "rangePnl": "-50.00", "rangePnlFromDate": "2026-12-14", "rangePnlToDate": "2026-12-16",
                    "breakdown": {
                      "from": { "date": "2026-12-14", "status": "OK", "totalValue": "24999.35", "netInvested": "24800.00", "cumulativePnl": "199.35" },
                      "to": { "date": "2026-12-16", "status": "OK", "totalValue": "29949.35", "netInvested": "29800.00", "cumulativePnl": "149.35" },
                      "change": { "totalValue": "4950.00", "netInvested": "5000.00", "cumulativePnl": "-50.00" },
                      "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-100.00", "unrealizedPnlFrom": "200.00", "unrealizedPnlTo": "100.00", "pnl": "-100.00" },
                      "option": { "realizedPnl": "0.00", "unrealizedPnlChange": "50.00", "unrealizedPnlFrom": "-0.65", "unrealizedPnlTo": "49.35", "pnl": "50.00" },
                      "total": { "realizedPnl": "0.00", "unrealizedPnlChange": "-50.00", "unrealizedPnlFrom": "199.35", "unrealizedPnlTo": "149.35", "pnl": "-50.00" },
                      "dividends": null, "interest": null, "accountFees": null, "pendingFraction": null, "unclassified": null
                    }
                  },
                  "points": [
                    { "date": "2026-12-14", "status": "OK", "totalValue": "24999.35", "cash": "20149.35", "stockMarketValue": "5000.00",
                      "optionMarketValue": "-150.00", "netInvested": "24800.00", "cumulativePnl": "199.35", "reasons": [] },
                    { "date": "2026-12-15", "status": "OK", "totalValue": "25069.35", "cash": "20149.35", "stockMarketValue": "5100.00",
                      "optionMarketValue": "-180.00", "netInvested": "24800.00", "cumulativePnl": "269.35", "reasons": [] },
                    { "date": "2026-12-16", "status": "OK", "totalValue": "29949.35", "cash": "25149.35", "stockMarketValue": "4900.00",
                      "optionMarketValue": "-100.00", "netInvested": "29800.00", "cumulativePnl": "149.35", "reasons": [] }
                  ]
                }"""));
        assertThat(pnlTotal(JIA)).isEqualTo("149.35");
        assertMatchesPnlPage(JIA);
    }

    @Test
    @DisplayName("AC1 今天的点在 16:20 记录后才出现：12-16 16:19 只有 12-14、12-15；16:20 未记录仍没有（不是缺口）")
    void ac1_todayAppearsAfterRecord() {
        scenarioDay1();
        zexaClose("2026-12-15", "51.00", "1.80");
        setNow("2026-12-16T16:19");
        assertThat(lines(history(JIA))).containsExactly(V14, V15);
        setNow("2026-12-16T16:20");
        JsonNode h = history(JIA);
        assertThat(lines(h)).as("not recorded yet: no point, not a gap").containsExactly(V14, V15);
        assertThat(h.get("asOfDate").asText()).isEqualTo("2026-12-16");
        assertThat(h.get("endDate").asText()).isEqualTo("2026-12-16");
    }

    @Test
    @DisplayName("AC2 入金 5,000.00：总值多 4,880.00、净投入多 5,000.00，累计 +269.35 → +149.35，区间盈亏 −50.00")
    void ac2_depositIsNotProfit() {
        scenarioV();
        JsonNode h = history(JIA);
        JsonNode p15 = point(h, "2026-12-15");
        JsonNode p16 = point(h, "2026-12-16");
        assertThat(amount(p16.get("totalValue")).subtract(amount(p15.get("totalValue")))).isEqualByComparingTo("4880.00");
        assertThat(amount(p16.get("netInvested")).subtract(amount(p15.get("netInvested")))).isEqualByComparingTo("5000.00");
        assertThat(p15.get("cumulativePnl").asText()).isEqualTo("269.35");
        assertThat(p16.get("cumulativePnl").asText()).isEqualTo("149.35");
        assertThat(summary(h)).isEqualTo("3/0/0 -50.00 2026-12-14 2026-12-16");
    }

    // ============================================================================================== AC 3, 4

    @Test
    @DisplayName("AC3 12-17 16:20 没运行，20:00 启动自动补记（报价时间 12-17）→ 正常点 30,029.35 / +229.35；再触发无缺项、不再请求")
    void ac3_sameEveningCatchUp() {
        scenarioV();
        zexaSource("50.00", "1.20", "2026-12-17T16:00");
        setNow("2026-12-17T19:59");
        assertThat(dates(history(JIA))).doesNotContain("2026-12-17");
        clearRequests();
        assertThat(catchUpAt("2026-12-17T20:00")).isEqualTo(ran("2026-12-17"));
        assertThat(requests()).containsExactly("CBOE ZEXA");
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly(V14, V15, V16,
                "2026-12-17 OK 30029.35 25149.35 5000.00 -120.00 29800.00 229.35");
        assertMatchesPnlPage(JIA);

        clearRequests();
        assertThat(catchUpAt("2026-12-17T20:35")).isEqualTo(nothingMissing("2026-12-17"));
        assertThat(requests()).isEmpty();
    }

    @Test
    @DisplayName("AC4 12-17 15:00 关到 12-18 10:00：补记已过窗口；12-18 16:20 后 12-17 是缺口「当天没有收盘记录」，12-18 的报价没有用于 12-17")
    void ac4_missedDay() {
        scenarioV();
        // the app also ran on 12-17 until 15:00; intraday quotes are no close record (contract 已知限制)
        zexaSource("50.50", "1.10", "2026-12-17T13:45");
        tickAt("2026-12-17T14:00", "SCHEDULED");
        zexaSource("58.00", "4.00", "2026-12-18T09:45");
        assertThat(catchUpAt("2026-12-18T10:00")).isEqualTo(OUTSIDE);
        tickAt("2026-12-18T10:00", "SCHEDULED");
        zexaClose("2026-12-18", "60.00", "5.00");
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly(V14, V15, V16,
                "2026-12-17 GAP null 25149.35 null null 29800.00 null",
                "2026-12-18 OK 30649.35 25149.35 6000.00 -500.00 29800.00 849.35");
        assertThat(reasons(point(h, "2026-12-17"))).containsExactly("NO_CLOSE_RECORD 1 测试甲 null: " + NO_RECORD);
        assertThat(point(h, "2026-12-17").get("reasons").get(0).get("holding").isNull()).isTrue();
        assertThat(summary(h)).as("range P&L skips the gap").isEqualTo("4/0/1 650.00 2026-12-14 2026-12-18");
    }

    @Test
    @DisplayName("AC3 手动值更正（Q349）：12-17 16:20 记录了填错的手动 mark 12.00（28,949.35）→ 12-18 09:00 改 1.10 → 30,039.35 / +239.35；09:30 后改 1.30 不变")
    void ac3_manualValueCorrected() {
        scenarioV();
        setNow("2026-12-17T15:00");
        overrideMark("ZEXA", EXP, "55", "CALL", "12.00");
        zexaClose("2026-12-17", "50.00", null);
        assertThat(lineAt(JIA, "2026-12-17"))
                .isEqualTo("2026-12-17 OK 28949.35 25149.35 5000.00 -1200.00 29800.00 -850.65");
        setNow("2026-12-18T09:00");
        overrideMark("ZEXA", EXP, "55", "CALL", "1.10");
        String corrected = "2026-12-17 OK 30039.35 25149.35 5000.00 -110.00 29800.00 239.35";
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(corrected);
        setNow("2026-12-18T09:31");
        overrideMark("ZEXA", EXP, "55", "CALL", "1.30");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(corrected);
    }

    // ============================================================================================== AC 5

    @Test
    @DisplayName("AC5 12-17 只得到 ZEXA 50.00：估算点 30,049.35，原因「ZEXA 2027-01-15 55C，用 2026-12-16 报价」；当天又买入从未有报价的 QRTV 40P → 缺口，只列该合约")
    void ac5_missingHoldingPrice() {
        scenarioV();
        zexaClose("2026-12-17", "50.00", null);
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo("2026-12-17 ESTIMATED 30049.35 25149.35 5000.00 -100.00 29800.00 249.35");
        assertThat(p.get("reasons")).isEqualTo(parse("""
                [ { "code": "ESTIMATED_PRICE", "accountId": 1, "accountName": "测试甲",
                    "holding": { "type": "OPTION", "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "55", "optionType": "CALL", "label": "ZEXA 2027-01-15 55C" },
                    "priceDate": "2026-12-16", "message": "ZEXA 2027-01-15 55C，用 2026-12-16 报价" } ]"""));
        assertThat(summary(history(JIA))).isEqualTo("4/1/0 50.00 2026-12-14 2026-12-17");

        setNow("2026-12-17T16:30");
        open("BTO", "QRTV", EXP, "40", "PUT", "80.00", "2026-12-17T11:00");
        p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).as("never valued as 0").isEqualTo("2026-12-17 GAP null 25069.35 null null 29800.00 null");
        assertThat(p.get("reasons")).as("the estimate of the 55C is not listed on a gap").isEqualTo(parse("""
                [ { "code": "NO_PRICE", "accountId": 1, "accountName": "测试甲",
                    "holding": { "type": "OPTION", "symbol": "QRTV", "expirationDate": "2027-01-15", "strike": "40", "optionType": "PUT", "label": "QRTV 2027-01-15 40P" },
                    "priceDate": null, "message": "QRTV 2027-01-15 40P，没有可用价格" } ]"""));
    }

    // ============================================================================================== AC 6

    @Test
    @DisplayName("AC6 补录 12-15 14:00 BTC 170.65：12-14 不变，12-15 25,078.70 / +278.70，12-16 29,878.70 / +78.70；删除后恢复")
    void ac6_backfilledTrade() {
        scenarioV();
        setNow("2026-12-16T18:00");
        JsonNode before = history(JIA);
        long btc = closeId("BTC", "ZEXA", EXP, "55", "CALL", "170.65", "2026-12-15T14:00");
        assertThat(lines(history(JIA))).containsExactly(V14,
                "2026-12-15 OK 25078.70 19978.70 5100.00 0.00 24800.00 278.70",
                "2026-12-16 OK 29878.70 24978.70 4900.00 0.00 29800.00 78.70");
        assertMatchesPnlPage(JIA);
        deleteOption(btc);
        assertThat(history(JIA)).isEqualTo(before);
        assertThat(lines(before)).containsExactly(V14, V15, V16);
    }

    // ============================================================================================== AC 7

    @Test
    @DisplayName("AC7 全部账户：12-14 27,999.35 / 27,800.00 / +199.35，12-16 32,949.35；12-17 缺口时测试乙 3,000.00、全部账户缺口并指明测试甲")
    void ac7_allAccounts() {
        scenarioV();
        JsonNode all = history(ALL);
        assertThat(lines(all)).containsExactly(
                "2026-12-14 OK 27999.35 23149.35 5000.00 -150.00 27800.00 199.35",
                "2026-12-15 OK 28069.35 23149.35 5100.00 -180.00 27800.00 269.35",
                "2026-12-16 OK 32949.35 28149.35 4900.00 -100.00 32800.00 149.35");
        assertMatchesPnlPage(ALL);

        setNow("2026-12-18T10:00"); // 12-17 missed as in AC 4
        zexaClose("2026-12-18", "50.00", "1.20");
        assertThat(lines(history(YI))).contains("2026-12-17 OK 3000.00 3000.00 0.00 0.00 3000.00 0.00");
        JsonNode p = point(history(ALL), "2026-12-17");
        assertThat(line(p)).isEqualTo("2026-12-17 GAP null 28149.35 null null 32800.00 null");
        assertThat(reasons(p)).containsExactly("NO_CLOSE_RECORD 1 测试甲 null: " + NO_RECORD);
        assertThat(lineAt(ALL, "2026-12-18"))
                .isEqualTo("2026-12-18 OK 33029.35 28149.35 5000.00 -120.00 32800.00 229.35");
    }

    // ============================================================================================== AC 8

    @Test
    @DisplayName("AC8 提前收盘日 12-24 在 16:20 记录、有一个点；12-25 ~ 12-27 没有点也不算缺口；12-28 是相邻的下一个点")
    void ac8_holidayAndEarlyClose() {
        setNow("2026-12-24T10:00");
        depositId("1000.00", "2026-12-24T09:35");
        transferInId("ZEXA", 100, "4800.00", "2026-12-24");
        zexaClose("2026-12-24", "50.00", null);
        tickSkipped("2026-12-25T16:20", "NON_TRADING_DAY");
        assertThat(dates(history(JIA))).containsExactly("2026-12-24");
        setNow("2026-12-27T12:00");
        assertThat(dates(history(JIA))).containsExactly("2026-12-24");
        zexaClose("2026-12-28", "50.50", null);
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly(
                "2026-12-24 OK 6000.00 1000.00 5000.00 0.00 5800.00 200.00",
                "2026-12-28 OK 6050.00 1000.00 5050.00 0.00 5800.00 250.00");
        assertThat(summary(h)).isEqualTo("2/0/0 50.00 2026-12-24 2026-12-28");
        JsonNode closed = history(JIA, custom("2026-12-25", "2026-12-27"));
        assertThat(closed.get("points")).isEmpty();
        assertThat(summary(closed)).isEqualTo("0/0/0 null null null");
        assertThat(closed.get("firstValuedDate").asText()).as("not affected by the range").isEqualTo("2026-12-24");
    }

    // ============================================================================================== AC 10

    @Test
    @DisplayName("AC10 没有记录的账户：points []、日期 / latest / rangePnl 为 null；全部账户都没有记录时相同")
    void ac10_empty() {
        setNow("2026-12-16T17:00");
        for (String scope : List.of(JIA, ALL)) {
            assertThat(history(scope)).as(scope).isEqualTo(parse("""
                    { "asOfDate": "2026-12-16", "range": "ALL", "startDate": null, "endDate": "2026-12-16",
                      "period": { "asOfDate": "2026-12-16", "range": "ALL", "startDate": null, "endDate": "2026-12-16" },
                      "firstValuedDate": null, "lastValuedDate": null,
                      "summary": { "valuedCount": 0, "estimatedCount": 0, "gapCount": 0, "latest": null,
                        "rangePnl": null, "rangePnlFromDate": null, "rangePnlToDate": null, "breakdown": null },
                      "points": [] }"""));
        }
    }

    @Test
    @DisplayName("AC10 只有 12-14 一个点：24,999.35，区间盈亏 null；自定义 12-15 ~ 12-16：两个点、−120.00、累计仍 +149.35；止于 12-15 时三张卡片变为 12-15")
    void ac10_onePointAndCustomRange() {
        scenarioDay1();
        JsonNode one = history(JIA);
        assertThat(lines(one)).containsExactly(V14);
        assertThat(one.get("summary").get("latest").get("totalValue").asText()).isEqualTo("24999.35");
        assertThat(summary(one)).isEqualTo("1/0/0 null null null");

        zexaClose("2026-12-15", "51.00", "1.80");
        setNow("2026-12-16T11:05");
        depositId("5000.00", "2026-12-16T11:00");
        zexaClose("2026-12-16", "49.00", "1.00");
        JsonNode h = history(JIA, custom("2026-12-15", "2026-12-16"));
        assertThat(lines(h)).containsExactly(V15, V16);
        assertThat(summary(h)).isEqualTo("2/0/0 -120.00 2026-12-15 2026-12-16");
        assertThat(h.get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("149.35");
        assertThat(h.get("range").asText()).isEqualTo("CUSTOM");
        assertThat(h.get("startDate").asText()).isEqualTo("2026-12-15");
        assertThat(h.get("endDate").asText()).isEqualTo("2026-12-16");
        assertThat(h.get("firstValuedDate").asText()).isEqualTo("2026-12-14");

        JsonNode early = history(JIA, custom("2026-12-01", "2026-12-15"));
        assertThat(lines(early)).containsExactly(V14, V15);
        assertThat(early.get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("269.35");
        assertThat(early.get("lastValuedDate").asText()).isEqualTo("2026-12-16");
    }
}
