package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-063 (盈亏汇总页显示当前未实现盈亏): {@code GET /api/pnl-summary} gains the top-level
 * {@code unrealized} snapshot (= {@code unrealized-summary} + quote time) and {@code realizedPlusUnrealized} (only
 * without a date range, Q339 A). Contract {@code docs/api/FEAT-063.md}; Q339–Q342 all A.
 *
 * <p>Scenario U (fictional tickers IXQZ / ZEXA / QRTV; today Friday 2026-12-11, 10:00 New York pull succeeded,
 * multiplier 100):
 * <ul>
 *   <li>Account A (id 1): deposit 50,000.00; R1 转入 100 IXQZ 5,850.00 (10-01), 卖出 100 股 6,000.00 (11-05) → stock
 *       +150.00; R2 STO ZEXA 2026-12-18 50C 120.00 (11-20) / BTC 300.00 (12-10) → option −180.00; P1 STO ZEXA
 *       2027-01-15 55C 410.00 (12-10), mark 3.20; P2 STO QRTV 2026-12-18 45P 60.00 (12-01), not in the chain → no quote;
 *       QRTV 转入 100 股 5,000.00 (10-01), price 52.00. QA addition: 转入 100 ZEXA 5,000.00 (10-01), price 50.00 →
 *       unrealized 0.00 (the short calls need cover; contract example stock marketValue / includedCount differ).</li>
 *   <li>Account B (id 2): deposit 20,000.00; P3 STO IXQZ 2026-12-18 60P 150.00 (12-01), mark 1.00.</li>
 * </ul>
 * Extends the FEAT-062 base only to reuse its scenario P (+ 8 : 1 split) for AC 9.
 */
@DisplayName("FEAT-063 盈亏汇总页显示当前未实现盈亏")
class Feat063UnrealizedOnPnlSystemTest extends Feat062SplitOptionSystemTestBase {

    static final String PNL_ALL_TIME = PNL;
    static final String DEC_RANGE = PNL + "?startDate=2026-12-01&endDate=2026-12-11";
    static final String OCC_P1_U = "ZEXA270115C00055000";
    static final String OCC_P3_U = "IXQZ261218P00060000";
    static final String OCC_EXP_DAY = "IXQZ261211P00058000";
    static final String B = "2";
    static final String NO_QUOTE_1 = "1 个持仓无报价，未计入";

    // ============================================================================================== scenario U

    /** Fake CBOE for scenario U: ZEXA 55C bid / ask around {@code p1Mark}; QRTV 52.00 (no 45P); IXQZ 60P 1.00. */
    void sourcesU(String p1Bid, String p1Ask) {
        sources()
                .cboe("ZEXA", ok(cboeBody("ZEXA", "50.00", "2026-12-11 09:59:00", List.of(
                        option(OCC_P1_U, "bid", p1Bid, "ask", p1Ask)))))
                .cboe("QRTV", ok(cboeBody("QRTV", "52.00", "2026-12-11 09:59:00", List.of())))
                .cboe("IXQZ", ok(cboeBody("IXQZ", "61.00", "2026-12-11 09:59:00", List.of(
                        option(OCC_P3_U, "bid", "0.95", "ask", "1.05"),
                        option(OCC_EXP_DAY, "bid", "0.10", "ask", "0.20")))))
                .apply();
    }

    /** Scenario U data (clock 2026-12-11 09:50), then the 10:00 scheduled pull; API account A. */
    void scenarioU() {
        setNow("2026-12-11T09:50");
        accountId = A;
        depositId("50000.00", "2026-09-01T10:00");
        transferInId("IXQZ", 100, "5850.00", "2026-10-01");
        assertThat(stockRealized(sellSharesId("IXQZ", 100, "6000.00", "2026-11-05T10:00"))).isEqualTo("150.00");
        // QA deviation: short calls must be covered (FEAT-039 COVERAGE_INSUFFICIENT) and scenario U has no ZEXA shares;
        // 100 ZEXA at 5,000.00 priced 50.00 → unrealized 0.00, so every number on the page stays as in the requirement
        // (only the hidden stock marketValue / includedCount differ from the contract example)
        transferInId("ZEXA", 100, "5000.00", "2026-10-01");
        open("STO", "ZEXA", "2026-12-18", "50", "CALL", "120.00", "2026-11-20T10:00");
        closeId("BTC", "ZEXA", "2026-12-18", "50", "CALL", "300.00", "2026-12-10T10:00");
        open("STO", "ZEXA", "2027-01-15", "55", "CALL", "410.00", "2026-12-10T10:30");
        open("STO", "QRTV", "2026-12-18", "45", "PUT", "60.00", "2026-12-01T10:00");
        transferInId("QRTV", 100, "5000.00", "2026-10-01");
        assertThat(createAccount("账户B")).isEqualTo(B);
        accounts.add(B);
        accountId = B;
        depositId("20000.00", "2026-09-01T10:00");
        open("STO", "IXQZ", "2026-12-18", "60", "PUT", "150.00", "2026-12-01T10:05");
        accountId = A;
        sourcesU("3.15", "3.25");
        tickAt("2026-12-11T10:00", "SCHEDULED");
    }

    String stockRealized(long stockTradeId) {
        return okAs(accountId, STOCK_TRADES + "/" + stockTradeId).get("realizedPnl").asText();
    }

    /** "option | stock | total" unrealizedPnl of a pnl-summary. */
    static String unr(JsonNode pnl) {
        JsonNode u = pnl.get("unrealized");
        return u.get("option").get("unrealizedPnl").asText() + " | " + u.get("stock").get("unrealizedPnl").asText()
                + " | " + u.get("total").get("unrealizedPnl").asText();
    }

    /** "option | stock | total" of realizedPlusUnrealized, or "null". */
    static String rpu(JsonNode pnl) {
        JsonNode r = pnl.get("realizedPlusUnrealized");
        if (r.isNull()) {
            return "null";
        }
        return r.get("option").asText() + " | " + r.get("stock").asText() + " | " + r.get("total").asText();
    }

    /** "closedCount realizedPnlTotal (option · stock)". */
    static String realized(JsonNode pnl) {
        return pnl.get("closedCount").asInt() + " " + pnl.get("realizedPnlTotal").asText() + " ("
                + pnl.get("option").get("realizedPnl").asText() + " · " + pnl.get("stock").get("realizedPnl").asText()
                + ")";
    }

    /** Σ unrealizedPnl of the OK rows of the scope's option / stock positions (FEAT-017; contract "一致性"). */
    String okRowsSum(String scope, String path) {
        BigDecimal s = BigDecimal.ZERO.setScale(2);
        for (JsonNode p : okAs(scope, path).get("positions")) {
            if (p.get("unrealizedStatus").asText().equals("OK")) {
                s = s.add(new BigDecimal(p.get("unrealizedPnl").asText()));
            }
        }
        return s.toPlainString();
    }

    void assertSameAsPositionsPage(String scope, JsonNode pnl) {
        assertPnlUnrealizedConsistent(scope, pnl);
        assertThat(pnl.get("unrealized").get("option").get("unrealizedPnl").asText()).as("%s option rows", scope)
                .isEqualTo(okRowsSum(scope, OPTION_POSITIONS));
        assertThat(pnl.get("unrealized").get("stock").get("unrealizedPnl").asText()).as("%s stock rows", scope)
                .isEqualTo(okRowsSum(scope, STOCK_POSITIONS));
    }

    static final String U_A = """
            {
              "asOfDate": "2026-12-11",
              "option": { "marketValue": "-320.00", "unrealizedPnl": "90.00", "includedCount": 1, "noQuoteCount": 1, "expiredPendingCount": 0 },
              "stock": { "marketValue": "10200.00", "unrealizedPnl": "200.00", "includedCount": 2, "noQuoteCount": 0, "expiredPendingCount": 0 },
              "total": { "marketValue": "9880.00", "unrealizedPnl": "290.00", "includedCount": 3, "noQuoteCount": 1, "expiredPendingCount": 0 },
              "excludedLabel": "1 个持仓无报价，未计入",
              "quotesLastSuccessAt": "2026-12-11T15:00:00Z",
              "quotesLastSuccessAtLocal": "2026-12-11T10:00:00"
            }""";

    // ============================================================================================== AC 1–3

    @Test
    @DisplayName("AC1 + AC2 账户 A 全部时间：已实现不变（2 笔 −30.00，期权 −180.00、股票 +150.00）；未实现 +90.00 / +200.00 / +290.00、行情 2026-12-11 10:00、1 个持仓无报价；已实现 + 未实现 −90.00 / +350.00 / +260.00（契约示例，另含 ZEXA 覆盖股的市值 / 计数）")
    void ac1ac2_singleAccountAllTime() {
        scenarioU();
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        assertThat(pnl).isEqualTo(parse("""
                {
                  "startDate": null,
                  "endDate": null,
                  "closedCount": 2,
                  "realizedPnlTotal": "-30.00",
                  "option": { "closedCount": 1, "realizedPnl": "-180.00" },
                  "stock": { "closedCount": 1, "realizedPnl": "150.00" },
                  "bySymbol": [
                    { "symbol": "IXQZ", "closedCount": 1, "realizedPnl": "150.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } },
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "-180.00",
                      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "byMonth": [
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-180.00",
                      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                    { "month": "2026-11", "closedCount": 1, "realizedPnl": "150.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } }
                  ],
                  "unrealized": %s,
                  "realizedPlusUnrealized": { "option": "-90.00", "stock": "350.00", "total": "260.00" },
                  "dividends": null, "interest": null, "accountFees": null,
                  "realizedPlusUnrealizedAfterFees": null,
                  "period": { "asOfDate": "2026-12-11", "range": "ALL", "startDate": "2026-09-01", "endDate": "2026-12-11" },
                  "allTime": {
                    "option": { "realizedPnl": "-180.00", "unrealizedPnl": "90.00", "pnl": "-90.00" },
                    "stock": { "realizedPnl": "150.00", "unrealizedPnl": "200.00", "pnl": "350.00" },
                    "dividends": null, "interest": null, "beforeFees": null, "accountFees": null,
                    "total": { "realizedPnl": "-30.00", "unrealizedPnl": "290.00", "pnl": "260.00" }
                  },
                  "monthSeries": [
                    { "month": "2026-11", "closedCount": 1, "realizedPnl": "150.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } },
                    { "month": "2026-12", "closedCount": 1, "realizedPnl": "-180.00",
                      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "symbolRanking": [
                    { "symbol": "IXQZ", "closedCount": 1, "realizedPnl": "150.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" } },
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "-180.00",
                      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                  ],
                  "symbolTable": [
                    { "symbol": "IXQZ", "closedCount": 1, "realizedPnl": "150.00",
                      "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "150.00" }, "dividends": null },
                    { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "-180.00",
                      "option": { "closedCount": 1, "realizedPnl": "-180.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": null }
                  ]
                }""".formatted(U_A)));
        assertPnlUnrealizedConsistent(A, pnl);
    }

    @Test
    @DisplayName("AC3 与持仓页一致：unrealized = unrealized-summary（除行情时间）= 期权 / 股票持仓 OK 行之和：+90.00 / +200.00 / +290.00")
    void ac3_sameAsPositionsPage() {
        scenarioU();
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        assertSameAsPositionsPage(A, pnl);
        JsonNode us = okAs(A, UNREALIZED);
        assertThat(us.get("option").get("unrealizedPnl").asText()).isEqualTo("90.00");
        assertThat(us.get("stock").get("unrealizedPnl").asText()).isEqualTo("200.00");
        assertThat(us.get("total").get("unrealizedPnl").asText()).isEqualTo("290.00");
        assertThat(valuation(optRow(A, "ZEXA 2027-01-15 55 C"))).startsWith("-320.00 90.00 OK");
        // the positions page expiry filter does not change the snapshot (Q158)
        assertThat(okAs(A, PNL_ALL_TIME + "?expiry=7").get("unrealized")).isEqualTo(pnl.get("unrealized"));
    }

    // ============================================================================================== AC 4

    @Test
    @DisplayName("AC4 选 2026-12-01 ~ 2026-12-11：已实现 1 笔 −180.00；unrealized 与全部时间完全相同；realizedPlusUnrealized null；只有开始 / 只有结束也 null；空参数 = 没传；清除范围恢复 AC2")
    void ac4_dateRange() {
        scenarioU();
        JsonNode all = okAs(A, PNL_ALL_TIME);
        JsonNode dec = okAs(A, DEC_RANGE);
        assertThat(realized(dec)).isEqualTo("1 -180.00 (-180.00 · 0.00)");
        assertThat(dec.get("bySymbol").size()).isEqualTo(1);
        assertThat(dec.get("bySymbol").get(0).get("symbol").asText()).isEqualTo("ZEXA");
        assertThat(dec.get("byMonth").size()).isEqualTo(1);
        assertThat(dec.get("byMonth").get(0).get("month").asText()).isEqualTo("2026-12");
        assertThat(dec.get("unrealized")).isEqualTo(all.get("unrealized"));
        assertThat(dec.has("realizedPlusUnrealized")).isTrue();
        assertThat(dec.get("realizedPlusUnrealized").isNull()).isTrue();
        assertPnlUnrealizedConsistent(A, dec);

        for (String q : List.of("?startDate=2026-12-01", "?endDate=2026-12-11", "?startDate=2026-11-01&endDate=",
                "?startDate=&endDate=2026-12-31")) {
            JsonNode one = okAs(A, PNL + q);
            assertThat(one.get("unrealized")).as(q).isEqualTo(all.get("unrealized"));
            assertThat(one.get("realizedPlusUnrealized").isNull()).as("%s: one date given → null (Q339)", q).isTrue();
        }
        for (String q : List.of("?startDate=&endDate=", "?startDate=")) {
            JsonNode none = okAs(A, PNL + q);
            assertThat(rpu(none)).as("%s: blank = not given", q).isEqualTo("-90.00 | 350.00 | 260.00");
        }
        assertThat(rpu(okAs(A, PNL_ALL_TIME))).isEqualTo("-90.00 | 350.00 | 260.00");
        // contract: only an empty string counts as "not given"; an all-blank value stays a 400 date-format error
        assertThat(getAs(A, PNL + "?startDate=%20").status()).isEqualTo(400);
        // errors unchanged: reversed range still 400 VALIDATION_ERROR
        Resp bad = getAs(A, PNL + "?startDate=2026-12-11&endDate=2026-12-01");
        assertThat(bad.status()).isEqualTo(400);
        assertThat(bad.body().get("code").asText()).isEqualTo("VALIDATION_ERROR");
    }

    // ============================================================================================== AC 5–7

    @Test
    @DisplayName("AC5 刷新行情后 P1 mark 2.50：期权未实现 +160.00（市值 −250.00）、合计 +360.00；已实现 + 未实现 −20.00 / +350.00 / +330.00；已实现不变；行情时间 = 刷新时间")
    void ac5_quoteChange() {
        scenarioU();
        JsonNode before = okAs(A, PNL_ALL_TIME);
        sourcesU("2.45", "2.55");
        setNow("2026-12-11T10:05");
        refresh();
        JsonNode after = okAs(A, PNL_ALL_TIME);
        assertThat(realizedPart(after)).isEqualTo(realizedPart(before));
        assertThat(unr(after)).isEqualTo("160.00 | 200.00 | 360.00");
        assertThat(after.get("unrealized").get("option").get("marketValue").asText()).isEqualTo("-250.00");
        assertThat(rpu(after)).isEqualTo("-20.00 | 350.00 | 330.00");
        assertThat(after.get("unrealized").get("quotesLastSuccessAt").asText()).isEqualTo("2026-12-11T15:05:00Z");
        assertThat(after.get("unrealized").get("quotesLastSuccessAtLocal").asText()).isEqualTo("2026-12-11T10:05:00");
        assertSameAsPositionsPage(A, after);
    }

    @Test
    @DisplayName("AC6 P2 手动 mark 0.40：期权 市值 −360.00 / +110.00、计入 2、无报价 0；合计 +310.00；excludedLabel null；已实现 + 未实现 −70.00 / +350.00 / +280.00；清除手动 mark → 恢复")
    void ac6_manualMark() {
        scenarioU();
        overrideMark("QRTV", "2026-12-18", "45", "PUT", "0.40");
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        JsonNode opt = pnl.get("unrealized").get("option");
        assertThat(opt.get("marketValue").asText()).isEqualTo("-360.00");
        assertThat(opt.get("unrealizedPnl").asText()).isEqualTo("110.00");
        assertThat(opt.get("includedCount").asInt()).isEqualTo(2);
        assertThat(opt.get("noQuoteCount").asInt()).isZero();
        assertThat(unr(pnl)).isEqualTo("110.00 | 200.00 | 310.00");
        assertThat(pnl.get("unrealized").get("excludedLabel").isNull()).isTrue();
        assertThat(rpu(pnl)).isEqualTo("-70.00 | 350.00 | 280.00");
        assertSameAsPositionsPage(A, pnl);

        Resp del = deleteMarkOverride("?symbol=QRTV&expirationDate=2026-12-18&strike=45&optionType=PUT");
        assertThat(del.status()).as("DELETE mark override -> %s", del.body()).isIn(200, 204);
        JsonNode back = okAs(A, PNL_ALL_TIME);
        assertThat(back.get("unrealized")).isEqualTo(parse(U_A));
        assertThat(rpu(back)).isEqualTo("-90.00 | 350.00 | 260.00");
    }

    @Test
    @DisplayName("AC7 BTC P1 净额 320.00：已实现 3 笔 +60.00（期权 −90.00）；期权未实现 0.00（市值 0.00、计入 0、无报价 1）、合计 +200.00、仍提示 P2；已实现 + 未实现 −90.00 / +350.00 / +260.00（同 AC2）")
    void ac7_closeAtMark() {
        scenarioU();
        closeId("BTC", "ZEXA", "2027-01-15", "55", "CALL", "320.00", "2026-12-11T09:58");
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        assertThat(realized(pnl)).isEqualTo("3 60.00 (-90.00 · 150.00)");
        JsonNode opt = pnl.get("unrealized").get("option");
        assertThat(opt.get("marketValue").asText()).isEqualTo("0.00");
        assertThat(opt.get("unrealizedPnl").asText()).isEqualTo("0.00");
        assertThat(opt.get("includedCount").asInt()).isZero();
        assertThat(opt.get("noQuoteCount").asInt()).isEqualTo(1);
        assertThat(unr(pnl)).isEqualTo("0.00 | 200.00 | 200.00");
        assertThat(pnl.get("unrealized").get("excludedLabel").asText()).isEqualTo(NO_QUOTE_1);
        assertThat(rpu(pnl)).isEqualTo("-90.00 | 350.00 | 260.00");
        assertSameAsPositionsPage(A, pnl);
    }

    // ============================================================================================== AC 8

    @Test
    @DisplayName("AC8 账户 B：已实现 0 笔 0.00；未实现 期权 −100.00 / +50.00、股票 0、合计 +50.00、无提示；已实现 + 未实现 +50.00 / 0.00 / +50.00。ALL：契约示例（另含 ZEXA 覆盖股的市值 / 计数；+140.00 / +200.00 / +340.00；−40.00 / +350.00 / +310.00），无分账户字段")
    void ac8_accountBAndAll() {
        scenarioU();
        JsonNode b = okAs(B, PNL_ALL_TIME);
        assertThat(realized(b)).isEqualTo("0 0.00 (0.00 · 0.00)");
        assertThat(b.get("unrealized")).isEqualTo(parse("""
                {
                  "asOfDate": "2026-12-11",
                  "option": { "marketValue": "-100.00", "unrealizedPnl": "50.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                  "stock": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                  "total": { "marketValue": "-100.00", "unrealizedPnl": "50.00", "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0 },
                  "excludedLabel": null,
                  "quotesLastSuccessAt": "2026-12-11T15:00:00Z",
                  "quotesLastSuccessAtLocal": "2026-12-11T10:00:00"
                }"""));
        assertThat(rpu(b)).isEqualTo("50.00 | 0.00 | 50.00");
        assertSameAsPositionsPage(B, b);

        JsonNode all = okAs(ALL, PNL_ALL_TIME);
        JsonNode a = okAs(A, PNL_ALL_TIME);
        // realized part of ALL = A's (B has none)
        assertThat(realizedPart(all)).isEqualTo(realizedPart(a));
        assertThat(all.get("unrealized")).isEqualTo(parse("""
                {
                  "asOfDate": "2026-12-11",
                  "option": { "marketValue": "-420.00", "unrealizedPnl": "140.00", "includedCount": 2, "noQuoteCount": 1, "expiredPendingCount": 0 },
                  "stock": { "marketValue": "10200.00", "unrealizedPnl": "200.00", "includedCount": 2, "noQuoteCount": 0, "expiredPendingCount": 0 },
                  "total": { "marketValue": "9780.00", "unrealizedPnl": "340.00", "includedCount": 4, "noQuoteCount": 1, "expiredPendingCount": 0 },
                  "excludedLabel": "1 个持仓无报价，未计入",
                  "quotesLastSuccessAt": "2026-12-11T15:00:00Z",
                  "quotesLastSuccessAtLocal": "2026-12-11T10:00:00"
                }"""));
        assertThat(rpu(all)).isEqualTo("-40.00 | 350.00 | 310.00");
        assertThat(fieldNames(all)).as("Q340 A: no per-account rows").containsExactlyInAnyOrder("startDate", "endDate",
                "closedCount", "realizedPnlTotal", "option", "stock", "bySymbol", "byMonth", "unrealized",
                "realizedPlusUnrealized", "dividends", "interest", "accountFees", "realizedPlusUnrealizedAfterFees",
                "period", "allTime", "monthSeries", "symbolRanking", "symbolTable");
        assertThat(fieldNames(all.get("unrealized"))).containsExactlyInAnyOrder("asOfDate", "option", "stock",
                "total", "excludedLabel", "quotesLastSuccessAt", "quotesLastSuccessAtLocal");
        assertSameAsPositionsPage(ALL, all);
        // ALL = fieldwise sum of A and B (Q216)
        assertFieldwiseSum("unrealized option", all.get("unrealized").get("option"),
                a.get("unrealized").get("option"), b.get("unrealized").get("option"));
        assertThat(okAs(ALL, DEC_RANGE).get("realizedPlusUnrealized").isNull()).isTrue();
    }

    // ============================================================================================== AC 9

    @Test
    @DisplayName("AC9 FEAT-062 验收 4 的账户（8 : 1，ZEXA 现价 40.00）：期权未实现包含 ZEXA1 5C 的 +13.80，= 该账户 unrealized-summary 和持仓页合计")
    void ac9_adjustedContract() {
        scenarioPWithSplit();
        overrideUnderlying(SYM, "40.00");
        assertThat(valuation(optRow(ACC2, C5_NEW))).startsWith("0.00 13.80 OK");
        JsonNode pnl = okAs(ACC2, PNL_ALL_TIME);
        JsonNode opt = pnl.get("unrealized").get("option");
        assertThat(opt.get("unrealizedPnl").asText()).isEqualTo("13.80");
        assertThat(opt.get("includedCount").asInt()).isEqualTo(1);
        assertThat(opt.get("unrealizedPnl")).isEqualTo(okAs(ACC2, UNREALIZED).get("option").get("unrealizedPnl"));
        assertSameAsPositionsPage(ACC2, pnl);
    }

    // ============================================================================================== AC 10

    @Test
    @DisplayName("AC10 没有任何记录的账户、从未拉取行情：未实现三项 0.00、已实现 + 未实现三项 0.00、无提示、行情时间 null（与契约示例逐字相同）")
    void ac10_emptyAccountNeverPulled() {
        setNow("2026-12-11T10:00");
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        assertThat(pnl).isEqualTo(parse("""
                {
                  "startDate": null, "endDate": null,
                  "closedCount": 0, "realizedPnlTotal": "0.00",
                  "option": { "closedCount": 0, "realizedPnl": "0.00" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [], "byMonth": [],
                  "unrealized": {
                    "asOfDate": "2026-12-11",
                    "option": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "stock": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "total": { "marketValue": "0.00", "unrealizedPnl": "0.00", "includedCount": 0, "noQuoteCount": 0, "expiredPendingCount": 0 },
                    "excludedLabel": null,
                    "quotesLastSuccessAt": null,
                    "quotesLastSuccessAtLocal": null
                  },
                  "realizedPlusUnrealized": { "option": "0.00", "stock": "0.00", "total": "0.00" },
                  "dividends": null, "interest": null, "accountFees": null,
                  "realizedPlusUnrealizedAfterFees": null,
                  "period": { "asOfDate": "2026-12-11", "range": "ALL", "startDate": null, "endDate": "2026-12-11" },
                  "allTime": {
                    "option": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
                    "stock": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
                    "dividends": null, "interest": null, "beforeFees": null, "accountFees": null,
                    "total": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" }
                  },
                  "monthSeries": [], "symbolRanking": [],
                  "symbolTable": []
                }"""));
        assertPnlUnrealizedConsistent(A, pnl);
    }

    @Test
    @DisplayName("AC10 拉取过行情后新建的空账户：三项 0.00，行情时间 = 最近一次成功拉取（与账户无关）")
    void ac10_emptyAccountAfterPull() {
        scenarioU();
        String c = createAccount("账户C");
        accounts.add(c);
        JsonNode pnl = okAs(c, PNL_ALL_TIME);
        assertThat(realized(pnl)).isEqualTo("0 0.00 (0.00 · 0.00)");
        assertThat(unr(pnl)).isEqualTo("0.00 | 0.00 | 0.00");
        assertThat(rpu(pnl)).isEqualTo("0.00 | 0.00 | 0.00");
        assertThat(pnl.get("unrealized").get("excludedLabel").isNull()).isTrue();
        assertThat(pnl.get("unrealized").get("quotesLastSuccessAt").asText()).isEqualTo("2026-12-11T15:00:00Z");
        assertThat(pnl.get("unrealized").get("quotesLastSuccessAtLocal").asText()).isEqualTo("2026-12-11T10:00:00");
    }

    // ============================================================================================== boundaries

    @Test
    @DisplayName("边界 已到期未处理：STO QRTV 2026-12-04 40P 30.00 → 计入 expiredPendingCount，提示「1 个持仓无报价、1 个持仓已到期待处理，未计入」，不进未实现与和；作废后已实现 +30.00（2026-12），提示只剩无报价")
    void expiredPending() {
        scenarioU();
        setNow("2026-12-11T10:01");
        open("STO", "QRTV", "2026-12-04", "40", "PUT", "30.00", "2026-12-01T11:00");
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        JsonNode opt = pnl.get("unrealized").get("option");
        assertThat(opt.get("expiredPendingCount").asInt()).isEqualTo(1);
        assertThat(pnl.get("unrealized").get("excludedLabel").asText())
                .isEqualTo("1 个持仓无报价、1 个持仓已到期待处理，未计入");
        assertThat(unr(pnl)).isEqualTo("90.00 | 200.00 | 290.00");
        assertThat(rpu(pnl)).isEqualTo("-90.00 | 350.00 | 260.00");
        assertSameAsPositionsPage(A, pnl);

        Resp exp = expireResp("QRTV", "2026-12-04", "40", "PUT");
        assertThat(exp.status()).as("expire -> %s", exp.body()).isEqualTo(201);
        JsonNode after = okAs(A, PNL_ALL_TIME);
        assertThat(realized(after)).isEqualTo("3 0.00 (-150.00 · 150.00)");
        assertThat(after.get("unrealized").get("excludedLabel").asText()).isEqualTo(NO_QUOTE_1);
        assertThat(after.get("unrealized").get("option").get("expiredPendingCount").asInt()).isZero();
        assertThat(rpu(after)).isEqualTo("-60.00 | 350.00 | 290.00");
        assertThat(after.get("byMonth").get(0).get("month").asText()).isEqualTo("2026-12");
        assertThat(after.get("byMonth").get(0).get("realizedPnl").asText()).isEqualTo("-150.00");
    }

    @Test
    @DisplayName("边界 到期日当天照常计入：账户 C STO IXQZ 2026-12-11 58P 40.00，mark 0.15 → 期权未实现 +25.00，计入 1，无提示")
    void expirationDayCounted() {
        scenarioU();
        String c = createAccount("账户C");
        accounts.add(c);
        accountId = c;
        depositId("10000.00", "2026-12-01T09:00");
        open("STO", "IXQZ", "2026-12-11", "58", "PUT", "40.00", "2026-12-02T10:00");
        setNow("2026-12-11T10:05");
        refresh();
        JsonNode pnl = okAs(c, PNL_ALL_TIME);
        JsonNode opt = pnl.get("unrealized").get("option");
        assertThat(opt.get("marketValue").asText()).isEqualTo("-15.00");
        assertThat(opt.get("unrealizedPnl").asText()).isEqualTo("25.00");
        assertThat(opt.get("includedCount").asInt()).isEqualTo(1);
        assertThat(pnl.get("unrealized").get("excludedLabel").isNull()).isTrue();
        assertThat(rpu(pnl)).isEqualTo("25.00 | 0.00 | 25.00");
        assertSameAsPositionsPage(c, pnl);
    }

    @Test
    @DisplayName("边界 行情拉取失败：沿用上次报价，数字不变，quotesLastSuccessAt 仍为 10:00")
    void failedPullKeepsLastSuccess() {
        scenarioU();
        JsonNode before = okAs(A, PNL_ALL_TIME);
        sources().cboe("ZEXA", httpError(503)).cboe("QRTV", httpError(503)).cboe("IXQZ", httpError(503)).apply();
        setNow("2026-12-11T10:05");
        refresh();
        JsonNode after = okAs(A, PNL_ALL_TIME);
        assertThat(unr(after)).isEqualTo(unr(before));
        assertThat(rpu(after)).isEqualTo("-90.00 | 350.00 | 260.00");
        assertThat(after.get("unrealized").get("quotesLastSuccessAt").asText()).isEqualTo("2026-12-11T15:00:00Z");
        assertPnlUnrealizedConsistent(A, after);
    }

    @Test
    @DisplayName("边界 写操作后立即变化（无缓存）：再卖出 QRTV 100 股 5,300.00 → 股票已实现 +450.00、股票未实现 0.00，股票和仍 +450.00")
    void writesReflectedImmediately() {
        scenarioU();
        sellSharesId("QRTV", 100, "5300.00", "2026-12-11T09:59");
        JsonNode pnl = okAs(A, PNL_ALL_TIME);
        assertThat(realized(pnl)).isEqualTo("3 270.00 (-180.00 · 450.00)");
        assertThat(unr(pnl)).isEqualTo("90.00 | 0.00 | 90.00");
        assertThat(rpu(pnl)).isEqualTo("-90.00 | 450.00 | 360.00");
        assertSameAsPositionsPage(A, pnl);
    }
}
