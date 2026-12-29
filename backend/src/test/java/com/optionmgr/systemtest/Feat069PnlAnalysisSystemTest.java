package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-069 盈亏分析页, scenario G: the numbers of acceptance criteria 1–6 and 8–10 through the API (AC 7
 * and the page itself: e2e/tests/feat-069-pnl-analysis.spec.ts; ranges, errors and boundaries:
 * {@link Feat069PnlAnalysisBoundarySystemTest}).
 */
@DisplayName("FEAT-069 盈亏分析页：验收标准（场景 G）")
class Feat069PnlAnalysisSystemTest extends Feat069PnlAnalysisSystemTestBase {

    static final String COMPOSITION_JIA =
            "18.40 -10.65 7.75 | 0.00 100.00 100.00 | 18.40 89.35 107.75 | -25.00 | 18.40 89.35 82.75";

    static String latest(JsonNode h) {
        JsonNode l = h.get("summary").get("latest");
        return l.get("date").asText() + " " + l.get("status").asText() + " " + l.get("totalValue").asText() + " "
                + l.get("netInvested").asText() + " " + l.get("cumulativePnl").asText();
    }

    @Test
    @DisplayName("AC1 总览：总值 20,042.75、净投入 20,000.00（12-28）、区间 +42.75；累计 +82.75 和组成表；行情 10:05")
    void ac1_overview() {
        scenarioG();
        JsonNode h = history(JIA, "?range=ALL");
        assertThat(period(h)).isEqualTo("ALL 2026-10-05 2026-12-29");
        assertThat(latest(h)).isEqualTo("2026-12-28 OK 20042.75 20000.00 42.75");
        assertThat(rangePnl(h)).isEqualTo("42.75");
        assertThat(h.get("firstValuedDate").asText()).isEqualTo("2026-10-05");
        assertThat(h.get("summary").get("rangePnlFromDate").asText()).isEqualTo("2026-10-05");
        assertThat(h.get("summary").get("estimatedCount").asInt()).isZero();
        assertThat(h.get("summary").get("gapCount").asInt()).isZero();

        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(composition(p)).isEqualTo(COMPOSITION_JIA);
        assertThat(p.get("unrealized").get("quotesLastSuccessAtLocal").asText()).isEqualTo("2026-12-29T10:05:00");
        assertThat(p.get("unrealized").get("excludedLabel").isNull()).isTrue();
    }

    @Test
    @DisplayName("AC1 + AC2 range=ALL 的完整响应 = 契约示例；不带参数的旧请求逐字相同")
    void ac1ac2_wholeBody() {
        scenarioG();
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(p).isEqualTo(parse("""
                {
                  "startDate": null, "endDate": null, "closedCount": 2, "realizedPnlTotal": "18.40",
                  "option": { "closedCount": 2, "realizedPnl": "18.40" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [
                    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
                      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
                      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "byMonth": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
                      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
                      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "unrealized": {
                    "asOfDate": "2026-12-29",
                    "option": { "marketValue": "-160.00", "unrealizedPnl": "-10.65", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "5100.00", "unrealizedPnl": "100.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "4940.00", "unrealizedPnl": "89.35", "includedCount": 2, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null, "quotesLastSuccessAt": "2026-12-29T15:05:00Z", "quotesLastSuccessAtLocal": "2026-12-29T10:05:00" },
                  "realizedPlusUnrealized": { "option": "7.75", "stock": "100.00", "total": "107.75" },
                  "dividends": null, "interest": null, "accountFees": "-25.00", "realizedPlusUnrealizedAfterFees": "82.75",
                  "period": { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" },
                  "allTime": {
                    "option": { "realizedPnl": "18.40", "unrealizedPnl": "-10.65", "pnl": "7.75" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                    "dividends": null, "interest": null, "beforeFees": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "107.75" },
                    "accountFees": "-25.00",
                    "total": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "82.75" } },
                  "monthSeries": [
                    { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
                      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "month": "2026-11", "closedCount": 0, "realizedPnl": "0.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
                      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolRanking": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
                      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
                      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "symbolTable": [
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "98.70",
                      "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": null },
                    { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
                      "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": null } ]
                }"""));
        assertThat(summary(JIA, "")).isEqualTo(p);
    }

    @Test
    @DisplayName("AC3 交易分析：计入 2、50.0%、+98.70 / −80.30、1.23；权利金 419.05 / 251.30 / +167.75；平仓 2 张 100.0%")
    void ac3_statistics() {
        scenarioG();
        JsonNode s = statistics(JIA, "?range=ALL");
        assertThat(s.get("range").asText()).isEqualTo("ALL");
        assertThat(dates2(s)).as("the legacy start of ALL stays the first of the month").isEqualTo("2026-10-01 2026-12-29");
        assertThat(s.get("period")).isEqualTo(parse("""
                { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" }"""));
        assertThat(s.get("monthlyPremium")).isEqualTo(parse("""
                { "tradeCount": 5, "received": "419.05", "paid": "251.30", "net": "167.75",
                  "months": [
                    { "month": "2026-10", "tradeCount": 2, "received": "149.35", "paid": "50.65", "net": "98.70" },
                    { "month": "2026-11", "tradeCount": 0, "received": "0.00", "paid": "0.00", "net": "0.00" },
                    { "month": "2026-12", "tradeCount": 3, "received": "269.70", "paid": "200.65", "net": "69.05" } ] }"""));
        assertThat(s.get("winLoss")).isEqualTo(parse("""
                { "includedCount": 2, "excludedCount": 0, "excluded": [], "winCount": 1, "lossCount": 1, "breakevenCount": 0,
                  "winRatePercent": "50.0", "averageWin": "98.70", "averageLoss": "-80.30", "winLossRatio": "1.23",
                  "largestWin": "98.70", "largestLoss": "-80.30",
                  "histogram": { "binWidth": "20", "bins": [
                    { "lower": "-100", "upper": "-80", "count": 1 }, { "lower": "-80", "upper": "-60", "count": 0 },
                    { "lower": "-60", "upper": "-40", "count": 0 }, { "lower": "-40", "upper": "-20", "count": 0 },
                    { "lower": "-20", "upper": "0", "count": 0 }, { "lower": "0", "upper": "20", "count": 0 },
                    { "lower": "20", "upper": "40", "count": 0 }, { "lower": "40", "upper": "60", "count": 0 },
                    { "lower": "60", "upper": "80", "count": 0 }, { "lower": "80", "upper": "100", "count": 1 } ] } }"""));
        assertThat(s.get("endings")).isEqualTo(parse("""
                { "totalContracts": 2, "totalCount": 2, "byType": [
                    { "type": "CLOSE", "contracts": 2, "count": 2, "percent": "100.0" },
                    { "type": "EXPIRE", "contracts": 0, "count": 0, "percent": "0.0" },
                    { "type": "ASSIGN", "contracts": 0, "count": 0, "percent": "0.0" },
                    { "type": "EXERCISE", "contracts": 0, "count": 0, "percent": "0.0" } ] }"""));
    }

    @Test
    @DisplayName("AC4 自定义 12-10 ~ 12-28：区间 +24.35 = 股票 +50.00、期权 −0.65（已实现 0.00）、费用 −25.00；已实现 1 笔 −80.30；累计仍 +82.75")
    void ac4_customRange() {
        scenarioG();
        String q = custom("2026-12-10", "2026-12-28");
        JsonNode h = history(JIA, q);
        assertRows(h, "24.35", "0.00 50.00 (0.00 -> 50.00) 50.00", "0.00 -0.65 (0.00 -> -0.65) -0.65",
                "0.00 49.35 (0.00 -> 49.35) 24.35", "-25.00", null);
        assertThat(end(h, "from")).isEqualTo("2026-12-10 OK 20018.40 20000.00 18.40");
        assertThat(end(h, "to")).isEqualTo("2026-12-28 OK 20042.75 20000.00 42.75");
        assertThat(h.get("points")).as("12-25 is a holiday").hasSize(12);
        assertThat(latest(h)).isEqualTo("2026-12-28 OK 20042.75 20000.00 42.75");

        JsonNode p = agree(JIA, q);
        assertThat(dates2(p)).isEqualTo("2026-12-10 2026-12-28");
        assertThat(p.get("closedCount").asInt()).isEqualTo(1);
        assertThat(p.get("realizedPnlTotal").asText()).as("the start day counts here, not in the breakdown").isEqualTo("-80.30");
        assertThat(ranking(p)).containsExactly("QRTV 1 -80.30");
        assertThat(months(p)).containsExactly("2026-12 1 -80.30");
        assertThat(p.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(composition(p)).isEqualTo(COMPOSITION_JIA);
    }

    @Test
    @DisplayName("AC5 自定义 12-15 ~ 12-28：区间 +49.35、拆分没有费用（期初日不算）；pnl-summary 的范围内费用 −25.00，0 笔")
    void ac5_feesInRange() {
        scenarioG();
        String q = custom("2026-12-15", "2026-12-28");
        JsonNode h = history(JIA, q);
        assertRows(h, "49.35", "0.00 50.00 (0.00 -> 50.00) 50.00", "0.00 -0.65 (0.00 -> -0.65) -0.65",
                "0.00 49.35 (0.00 -> 49.35) 49.35", null, null);
        assertThat(end(h, "from")).isEqualTo("2026-12-15 OK 19993.40 20000.00 -6.60");
        JsonNode p = agree(JIA, q);
        assertThat(p.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(p.get("closedCount").asInt()).isZero();
        assertThat(months(p)).containsExactly("2026-12 0 0.00");
        assertThat(ranking(p)).isEmpty();
        assertThat(composition(p)).isEqualTo(COMPOSITION_JIA);
        // no fee in the range, but the all-time fee stays
        JsonNode later = summary(JIA, from("2026-12-16"));
        assertThat(later.get("accountFees").isNull()).isTrue();
        assertThat(composition(later)).isEqualTo(COMPOSITION_JIA);
    }

    @Test
    @DisplayName("AC6 近 12 个月：三个接口都是 2026-01-01 ~ 2026-12-29，12 个月、1–9 月 0.00；自定义只填开始 12-01：1 笔 −80.30")
    void ac6_ranges() {
        scenarioG();
        JsonNode year = agree(JIA, "?range=LAST_12_MONTHS");
        assertThat(period(year)).isEqualTo("LAST_12_MONTHS 2026-01-01 2026-12-29");
        assertThat(dates2(year)).isEqualTo("2026-01-01 2026-12-29");
        assertThat(months(year)).containsExactly("2026-01 0 0.00", "2026-02 0 0.00", "2026-03 0 0.00", "2026-04 0 0.00",
                "2026-05 0 0.00", "2026-06 0 0.00", "2026-07 0 0.00", "2026-08 0 0.00", "2026-09 0 0.00",
                "2026-10 1 98.70", "2026-11 0 0.00", "2026-12 1 -80.30");
        assertThat(year.get("realizedPnlTotal").asText()).isEqualTo("18.40");
        assertThat(latest(history(JIA, "?range=LAST_12_MONTHS"))).isEqualTo("2026-12-28 OK 20042.75 20000.00 42.75");
        assertThat(rangePnl(history(JIA, "?range=LAST_12_MONTHS"))).isEqualTo("42.75");

        JsonNode dec = agree(JIA, from("2026-12-01"));
        assertThat(period(dec)).isEqualTo("CUSTOM 2026-12-01 2026-12-29");
        assertThat(dates2(dec)).isEqualTo("2026-12-01 null");
        assertThat(dec.get("closedCount").asInt()).isEqualTo(1);
        assertThat(dec.get("realizedPnlTotal").asText()).isEqualTo("-80.30");
        assertThat(months(dec)).containsExactly("2026-12 1 -80.30");
        assertThat(statistics(JIA, from("2026-12-01")).get("winLoss").get("includedCount").asInt()).isEqualTo(1);
        JsonNode h = history(JIA, from("2026-12-01"));
        assertThat(h.get("points").get(0).get("date").asText()).isEqualTo("2026-12-01");
        assertThat(h.get("summary").get("latest").get("date").asText()).isEqualTo("2026-12-28");
    }

    @Test
    @DisplayName("AC1–6 核对：13 种范围 × 甲 / 乙 / 全部账户，三个接口的 period 相同，按月、按标的和统计一致，allTime 不随范围变")
    void everyRangeAgrees() {
        scenarioG();
        for (String account : List.of(JIA, YI, ALL)) {
            JsonNode all = summary(account, "?range=ALL");
            for (String q : RANGES_G) {
                JsonNode p = agree(account, q);
                assertThat(p.get("allTime")).as("allTime of %s %s", account, q).isEqualTo(all.get("allTime"));
                assertThat(p.get("unrealized")).as("unrealized of %s %s", account, q).isEqualTo(all.get("unrealized"));
            }
        }
    }

    @Test
    @DisplayName("AC8 全部账户：累计 +142.75、总值 23,102.75、净投入 23,000.00；3 笔 +78.40；11 月 0.00；交易分析、到期周 400")
    void ac8_allAccounts() {
        scenarioG();
        JsonNode p = agree(ALL, "?range=ALL");
        assertThat(period(p)).isEqualTo("ALL 2026-10-05 2026-12-29");
        assertThat(composition(p)).isEqualTo(
                "78.40 -10.65 67.75 | 0.00 100.00 100.00 | 78.40 89.35 167.75 | -25.00 | 78.40 89.35 142.75");
        assertThat(p.get("closedCount").asInt()).isEqualTo(3);
        assertThat(p.get("realizedPnlTotal").asText()).isEqualTo("78.40");
        assertThat(months(p)).containsExactly("2026-10 1 98.70", "2026-11 0 0.00", "2026-12 2 -20.30");
        assertThat(ranking(p)).containsExactly("ZEXA 1 98.70", "QRTV 2 -20.30");
        JsonNode h = history(ALL, "?range=ALL");
        assertThat(latest(h)).isEqualTo("2026-12-28 OK 23102.75 23000.00 102.75");
        assertThat(rangePnl(h)).isEqualTo("102.75");

        JsonNode yi = agree(YI, "?range=ALL");
        assertThat(period(yi)).isEqualTo("ALL 2026-12-01 2026-12-29");
        assertThat(composition(yi)).as("no fee: no 扣除费用前, no 费用")
                .isEqualTo("60.00 0.00 60.00 | 0.00 0.00 0.00 | null | null | 60.00 0.00 60.00");
        for (String path : List.of(STATISTICS, WEEKS)) {
            Resp r = getAs(ALL, path + "?range=ALL");
            assertThat(r.status()).as(path).isEqualTo(400);
            assertThat(r.body().get("code").asText()).as(path).isEqualTo("ALL_ACCOUNTS_NOT_SUPPORTED");
        }
    }

    @Test
    @DisplayName("AC9 到期周：01-11 ~ 01-17 1 个持仓、1 张、冻结 0.00 = 契约示例")
    void ac9_expirationWeeks() {
        scenarioG();
        assertThat(okAs(JIA, WEEKS)).isEqualTo(parse("""
                { "asOfDate": "2026-12-29", "positionCount": 1, "contracts": 1, "frozenTotal": "0.00", "expiredUnprocessed": null,
                  "weeks": [ { "weekStart": "2027-01-11", "weekEnd": "2027-01-17", "positionCount": 1, "contracts": 1, "frozen": "0.00" } ] }"""));
    }

    @Test
    @DisplayName("AC10 行情刷新后 55C 1.50：任何范围的累计都变为 +92.75；总值、区间盈亏和每日点逐字不变；已实现不变")
    void ac10_refresh() {
        scenarioG();
        JsonNode history = history(JIA, "?range=ALL");
        JsonNode statistics = statistics(JIA, "?range=ALL");
        JsonNode before = summary(JIA, "?range=ALL");
        quotesNow("51.00", "1.50", "2026-12-29T10:20");
        for (String q : List.of("?range=ALL", custom("2026-12-10", "2026-12-28"), "")) {
            JsonNode p = summary(JIA, q);
            assertThat(composition(p)).as(q)
                    .isEqualTo("18.40 -0.65 17.75 | 0.00 100.00 100.00 | 18.40 99.35 117.75 | -25.00 | 18.40 99.35 92.75");
            assertThat(p.get("unrealized").get("quotesLastSuccessAtLocal").asText()).isEqualTo("2026-12-29T10:20:00");
        }
        assertThat(history(JIA, "?range=ALL")).isEqualTo(history);
        assertThat(statistics(JIA, "?range=ALL")).isEqualTo(statistics);
        assertThat(realizedPart(summary(JIA, "?range=ALL"))).isEqualTo(realizedPart(before));
    }

    @Test
    @DisplayName("AC10 旧请求（MCP get_period_pnl：总带两个日期、不带 range）：原有字段 = 固定数字，= 同日期的 CUSTOM；接口默认值不变")
    void ac10_legacyRequests() {
        scenarioG();
        String days = "?startDate=2026-12-01&endDate=2026-12-31";
        JsonNode old = summary(JIA, days);
        assertThat(realizedPart(old)).isEqualTo(parse("""
                { "startDate": "2026-12-01", "endDate": "2026-12-31", "closedCount": 1, "realizedPnlTotal": "-80.30",
                  "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [ { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
                    "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "byMonth": [ { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
                    "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ] }"""));
        assertThat(old.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(old.get("realizedPlusUnrealized").isNull()).isTrue();
        assertThat(old.get("realizedPlusUnrealizedAfterFees").isNull()).isTrue();
        assertThat(old).isEqualTo(summary(JIA, custom("2026-12-01", "2026-12-31")));

        assertThat(summary(JIA, "?startDate=2026-12-01")).isEqualTo(summary(JIA, from("2026-12-01")));
        assertThat(summary(JIA, "?endDate=2026-12-09")).isEqualTo(summary(JIA, to("2026-12-09")));
        assertThat(summary(JIA, "?range=&startDate=2026-12-01")).as("blank range = not given")
                .isEqualTo(summary(JIA, "?startDate=2026-12-01"));
        for (String q : List.of("", "?range=", "?range=&startDate=&endDate=")) {
            assertThat(summary(JIA, q)).as(q).isEqualTo(summary(JIA, "?range=ALL"));
        }
        for (String q : List.of("", "?range=")) {
            assertThat(period(statistics(JIA, q))).as("statistics keeps its own default")
                    .isEqualTo("LAST_12_MONTHS 2026-01-01 2026-12-29");
            assertThat(period(history(JIA, q))).isEqualTo("ALL 2026-10-05 2026-12-29");
        }
    }
}
