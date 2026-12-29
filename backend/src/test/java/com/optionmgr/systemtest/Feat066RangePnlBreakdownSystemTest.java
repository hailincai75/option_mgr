package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-066 区间盈亏的说明和拆分, acceptance criteria 1–10 (the figures; the page is covered by
 * e2e/tests/feat-066-range-pnl-breakdown.spec.ts, boundaries by {@link Feat066RangePnlBreakdownBoundarySystemTest}).
 * Scenario W, helpers and the checks made on every response: {@link Feat066RangePnlBreakdownSystemTestBase}. Rows read
 * "已实现 未实现的变化 (期初 -> 期末) 合计".
 */
@DisplayName("FEAT-066 区间盈亏拆分：验收标准")
class Feat066RangePnlBreakdownSystemTest extends Feat066RangePnlBreakdownSystemTestBase {

    static final String R1415 = custom("2026-12-14", "2026-12-15");
    static final String R1518 = custom("2026-12-15", "2026-12-18");
    static final String R1516 = custom("2026-12-15", "2026-12-16");
    static final String R1618 = custom("2026-12-16", "2026-12-18");

    static final String AC1_STOCK = "0.00 -150.00 (50.00 -> -100.00) -150.00";
    static final String AC1_OPTION = "68.70 -39.35 (-1.30 -> -40.65) 29.35";

    private static void assertAc1(JsonNode h) {
        assertRows(h, "-120.65", AC1_STOCK, AC1_OPTION, "68.70 -189.35 (48.70 -> -140.65) -120.65", null);
        assertThat(change(h)).isEqualTo("-2120.65 -2000.00 -120.65");
    }

    private static void assertAc2(JsonNode h) {
        assertRows(h, "10.00", "0.00 -200.00 (100.00 -> -100.00) -200.00", "119.35 90.65 (-90.65 -> 0.00) 210.00",
                "119.35 -109.35 (9.35 -> -100.00) 10.00", null);
    }

    @Test
    @DisplayName("AC1 出金、BTC、股票下跌：−120.65；股票 −150.00、期权 +68.70 / −39.35 / +29.35；完整响应 = 契约示例；已实现 = 盈亏汇总 12-15 ~ 12-15")
    void ac1() {
        jia();
        JsonNode h = history(JIA, R1415);
        assertAc1(h);
        assertThat(h).isEqualTo(parse("""
                {
                  "asOfDate": "2026-12-18", "range": "CUSTOM", "startDate": "2026-12-14", "endDate": "2026-12-15",
                  "period": { "asOfDate": "2026-12-18", "range": "CUSTOM", "startDate": "2026-12-14", "endDate": "2026-12-15" },
                  "firstValuedDate": "2026-12-14", "lastValuedDate": "2026-12-18",
                  "summary": {
                    "valuedCount": 2, "estimatedCount": 0, "gapCount": 0,
                    "latest": { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "netInvested": "28000.00", "cumulativePnl": "-71.95" },
                    "rangePnl": "-120.65", "rangePnlFromDate": "2026-12-14", "rangePnlToDate": "2026-12-15",
                    "breakdown": {
                      "from": { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "netInvested": "30000.00", "cumulativePnl": "48.70" },
                      "to": { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "netInvested": "28000.00", "cumulativePnl": "-71.95" },
                      "change": { "totalValue": "-2120.65", "netInvested": "-2000.00", "cumulativePnl": "-120.65" },
                      "stock": { "realizedPnl": "0.00", "unrealizedPnlChange": "-150.00", "unrealizedPnlFrom": "50.00", "unrealizedPnlTo": "-100.00", "pnl": "-150.00" },
                      "option": { "realizedPnl": "68.70", "unrealizedPnlChange": "-39.35", "unrealizedPnlFrom": "-1.30", "unrealizedPnlTo": "-40.65", "pnl": "29.35" },
                      "total": { "realizedPnl": "68.70", "unrealizedPnlChange": "-189.35", "unrealizedPnlFrom": "48.70", "unrealizedPnlTo": "-140.65", "pnl": "-120.65" },
                      "dividends": null, "interest": null, "accountFees": null,
                      "pendingFraction": null,
                      "unclassified": null
                    }
                  },
                  "points": [
                    { "date": "2026-12-14", "status": "OK", "totalValue": "30048.70", "cash": "25268.70", "stockMarketValue": "5050.00",
                      "optionMarketValue": "-270.00", "netInvested": "30000.00", "cumulativePnl": "48.70", "reasons": [] },
                    { "date": "2026-12-15", "status": "OK", "totalValue": "27928.05", "cash": "23188.05", "stockMarketValue": "4900.00",
                      "optionMarketValue": "-160.00", "netInvested": "28000.00", "cumulativePnl": "-71.95", "reasons": [] }
                  ]
                }"""));
        JsonNode pnl = okAs(JIA, PNL + "?startDate=2026-12-15&endDate=2026-12-15");
        assertThat(pnl.get("option").get("realizedPnl").asText()).isEqualTo("68.70");
        assertThat(pnl.get("stock").get("realizedPnl").asText()).isEqualTo("0.00");
    }

    @Test
    @DisplayName("AC2 指派：12-16 ~ 12-18 +10.00；股票 −200.00，期权 +119.35 / +90.65 / +210.00；12-17 缺口不影响")
    void ac2() {
        jia();
        JsonNode h = history(JIA, R1618);
        assertAc2(h);
        assertThat(h.get("summary").get("gapCount").asInt()).isEqualTo(1);
        assertThat(point(h, "2026-12-17").get("status").asText()).isEqualTo("GAP");
        assertThat(end(h, "from")).isEqualTo("2026-12-16 OK 28078.05 28000.00 78.05");
        assertThat(end(h, "to")).isEqualTo("2026-12-18 OK 28088.05 28000.00 88.05");
        assertThat(change(h)).isEqualTo("10.00 0.00 10.00");
    }

    @Test
    @DisplayName("AC3 全部：+39.35，累计 +88.05，相差 48.70 = 期初累计盈亏；股票 −150.00，期权 +188.05 / +1.30 / +189.35")
    void ac3() {
        jia();
        JsonNode h = history(JIA);
        assertRows(h, "39.35", "0.00 -150.00 (50.00 -> -100.00) -150.00", "188.05 1.30 (-1.30 -> 0.00) 189.35",
                "188.05 -148.70 (48.70 -> -100.00) 39.35", null);
        assertThat(h.get("range").asText()).isEqualTo("ALL");
        assertThat(h.get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("88.05");
        assertThat(end(h, "from")).as("期初累计盈亏 48.70 = 88.05 − 39.35")
                .isEqualTo("2026-12-14 OK 30048.70 30000.00 48.70");
    }

    @Test
    @DisplayName("AC4 12-14 18:00 买入 10 股算在期初：期初 30,043.70 / +43.70，区间 −135.65，股票 −165.00，期权 +29.35")
    void ac4() {
        jiaDay14();
        close14();
        setNow("2026-12-14T18:05");
        buyId("ZEXA", 10, "510.00", "2026-12-14T18:00");
        jiaDay15();
        close15();
        JsonNode h = history(JIA, R1415);
        assertThat(end(h, "from")).isEqualTo("2026-12-14 OK 30043.70 30000.00 43.70");
        // 110 shares cost 5,510.00: 5,555.00 → +45.00; 5,390.00 → −120.00
        assertRows(h, "-135.65", "0.00 -165.00 (45.00 -> -120.00) -165.00", AC1_OPTION,
                "68.70 -204.35 (43.70 -> -160.65) -135.65", null);
    }

    @Test
    @DisplayName("AC5 BTC 净额改为 90.65：−130.65，期权 +58.70 / +19.35，股票不变；改回后恢复验收 1")
    void ac5_editedClose() {
        jia();
        assertAc1(history(JIA, R1415));
        editClose(ids.get("BTC"), "90.65", "2026-12-15T11:00");
        assertRows(history(JIA, R1415), "-130.65", AC1_STOCK, "58.70 -39.35 (-1.30 -> -40.65) 19.35",
                "58.70 -189.35 (48.70 -> -140.65) -130.65", null);
        editClose(ids.get("BTC"), "80.65", "2026-12-15T11:00");
        assertAc1(history(JIA, R1415));
    }

    @Test
    @DisplayName("AC5 指派未录入：+10.00 = 股票 +100.00、期权 −90.00；录入后变为验收 2，区间盈亏仍 +10.00；删除指派恢复")
    void ac5_assignmentEnteredLate() {
        jiaUnassigned();
        setNow("2026-12-18T16:25");
        String[] before = {"10.00", "0.00 100.00 (100.00 -> 200.00) 100.00", "0.00 -90.00 (-90.65 -> -180.65) -90.00",
            "0.00 10.00 (9.35 -> 19.35) 10.00"};
        assertRows(history(JIA, R1618), before[0], before[1], before[2], before[3], null);
        assign40P();
        assertAc2(history(JIA, R1618));
        deleteOption(ids.get("ASG"));
        assertRows(history(JIA, R1618), before[0], before[1], before[2], before[3], null);
    }

    @Test
    @DisplayName("AC6 全部账户 12-14 ~ 12-15：乙期初按 0，净投入变化 −620.00，区间 −105.65；股票 −135.00，期权 +29.35；没有分账户字段")
    void ac6() {
        jiaDay14();
        close14();
        jiaDay15();
        yiDay15();
        close15();
        JsonNode h = history(ALL, R1415);
        assertRows(h, "-105.65", "0.00 -135.00 (50.00 -> -85.00) -135.00", AC1_OPTION,
                "68.70 -174.35 (48.70 -> -125.65) -105.65", null);
        assertThat(end(h, "from")).isEqualTo("2026-12-14 OK 30048.70 30000.00 48.70");
        assertThat(end(h, "to")).isEqualTo("2026-12-15 OK 29323.05 29380.00 -56.95");
        assertThat(change(h)).isEqualTo("-725.65 -620.00 -105.65");
        // 测试甲 alone is acceptance 1; 测试乙 alone has one point
        assertAc1(history(JIA, R1415));
        assertThat(rangePnl(history(YI, R1415))).isNull();
    }

    @Test
    @DisplayName("AC7 拆股当天 12-15 ~ 12-16：−36.00 = 股票 −26.00 + 期权 +30.00 + 待入账零股 −40.00")
    void ac7_splitDay() {
        bingUnsettled();
        bingCash();
        JsonNode h = history(JIA, R1516);
        assertRows(h, "-36.00", "0.00 -26.00 (50.00 -> 24.00) -26.00", "0.00 30.00 (19.35 -> 49.35) 30.00",
                "0.00 4.00 (69.35 -> 73.35) -36.00", "-40.00");
        assertThat(end(h, "from")).isEqualTo("2026-12-15 OK 2069.35 2000.00 69.35");
        assertThat(end(h, "to")).isEqualTo("2026-12-16 OK 2033.35 2000.00 33.35");
    }

    @Test
    @DisplayName("AC7 零股到账 12-16 ~ 12-18：+53.00 = 股票 +1.00 / +12.00 / +13.00 + 待入账零股 +40.00，期权 0.00")
    void ac7_cashReceived() {
        bingUnsettled();
        bingCash();
        JsonNode h = history(JIA, R1618);
        assertRows(h, "53.00", "1.00 12.00 (24.00 -> 36.00) 13.00", "0.00 0.00 (49.35 -> 49.35) 0.00",
                "1.00 12.00 (73.35 -> 85.35) 53.00", "40.00");
        assertThat(end(h, "to")).isEqualTo("2026-12-18 OK 2086.35 2000.00 86.35");
    }

    @Test
    @DisplayName("AC7 跨过整个拆股 12-15 ~ 12-18：+17.00 = 股票 +1.00 / −14.00 / −13.00 + 期权 +30.00，待入账零股 null")
    void ac7_wholeSplit() {
        bingUnsettled();
        bingCash();
        assertRows(history(JIA, R1518), "17.00", "1.00 -14.00 (50.00 -> 36.00) -13.00",
                "0.00 30.00 (19.35 -> 49.35) 30.00", "1.00 16.00 (69.35 -> 85.35) 17.00", null);
    }

    @Test
    @DisplayName("AC8 12-16 没有 40P 报价沿用 1.60：期初 ESTIMATED 28,128.05，−40.00；期权 +119.35 / +40.65 / +160.00")
    void ac8() {
        jiaDay14();
        close14();
        jiaDay15();
        close15();
        close16(null);
        close18();
        assign40P();
        JsonNode h = history(JIA, R1618);
        assertThat(end(h, "from")).isEqualTo("2026-12-16 ESTIMATED 28128.05 28000.00 128.05");
        assertThat(breakdown(h).get("to").get("status").asText()).isEqualTo("OK");
        assertRows(h, "-40.00", "0.00 -200.00 (100.00 -> -100.00) -200.00", "119.35 40.65 (-40.65 -> 0.00) 160.00",
                "119.35 -159.35 (59.35 -> -100.00) -40.00", null);
        // the estimated day as the end of the range
        JsonNode to = history(JIA, R1516);
        assertThat(breakdown(to).get("to").get("status").asText()).isEqualTo("ESTIMATED");
        assertRows(to, "200.00", "0.00 200.00 (-100.00 -> 100.00) 200.00", "0.00 0.00 (-40.65 -> -40.65) 0.00",
                "0.00 200.00 (-140.65 -> 59.35) 200.00", null);
    }

    @Test
    @DisplayName("AC9 12-17 ~ 12-18 只有一个有总值的点：summary = 契约示例，breakdown null；没有记录的账户、全部账户也为 null")
    void ac9() {
        setNow("2026-12-14T09:00");
        for (String scope : new String[] {JIA, ALL}) {
            JsonNode empty = history(scope);
            assertThat(breakdown(empty).isNull()).as(scope).isTrue();
            assertThat(empty.get("points")).isEmpty();
            assertThat(empty.get("firstValuedDate").isNull()).isTrue();
        }
        jia();
        assertThat(history(JIA, custom("2026-12-17", "2026-12-18")).get("summary")).isEqualTo(parse("""
                { "valuedCount": 1, "estimatedCount": 0, "gapCount": 1,
                  "latest": { "date": "2026-12-18", "status": "OK", "totalValue": "28088.05", "netInvested": "28000.00", "cumulativePnl": "88.05" },
                  "rangePnl": null, "rangePnlFromDate": null, "rangePnlToDate": null, "breakdown": null }"""));
        JsonNode none = history(JIA, custom("2026-12-17", "2026-12-17"));
        assertThat(none.get("summary").get("valuedCount").asInt()).isZero();
        assertThat(breakdown(none).isNull()).isTrue();
    }

    @Test
    @DisplayName("AC10 连续换范围：同一账户各范围的拆分互不影响；每日点仍是需求表的数字")
    void ac10() {
        jia();
        assertAc1(history(JIA, R1415));
        assertAc2(history(JIA, R1618));
        assertAc1(history(JIA, R1415));
        assertThat(lines(history(JIA))).containsExactly(
                "2026-12-14 OK 30048.70 25268.70 5050.00 -270.00 30000.00 48.70",
                "2026-12-15 OK 27928.05 23188.05 4900.00 -160.00 28000.00 -71.95",
                "2026-12-16 OK 28078.05 23188.05 5100.00 -210.00 28000.00 78.05",
                "2026-12-17 GAP null 23188.05 null null 28000.00 null",
                "2026-12-18 OK 28088.05 19188.05 8900.00 0.00 28000.00 88.05");
        assertMatchesPnlPage(JIA);
    }
}
