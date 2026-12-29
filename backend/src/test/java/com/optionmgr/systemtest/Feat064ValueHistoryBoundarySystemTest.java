package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA boundary tests for FEAT-064 (requirement "边界情况", contract "价格规则" / "补记窗口" / errors, Q343–Q349): the
 * catch-up window and its 09:30 end, quote dates, manual values incl. corrections inside the window, carried prices,
 * expirations, late splits, pending fractions, transfers, ranges and invalid input. Fictional tickers only.
 */
@DisplayName("FEAT-064 账户总值历史曲线：边界情况")
class Feat064ValueHistoryBoundarySystemTest extends Feat064ValueHistorySystemTestBase {

    /** 12-17 of scenario V with ZEXA 50.00 and 55C 1.20 / 1.10. */
    static final String D17_120 = "2026-12-17 OK 30029.35 25149.35 5000.00 -120.00 29800.00 229.35";
    static final String D17_110 = "2026-12-17 OK 30039.35 25149.35 5000.00 -110.00 29800.00 239.35";
    static final String D17_GAP = "2026-12-17 GAP null 25149.35 null null 29800.00 null";

    void mark55C(String at, String mark) {
        setNow(at);
        overrideMark("ZEXA", EXP, "55", "CALL", mark);
    }

    // ============================================================================================== 补记窗口

    @Test
    @DisplayName("补记窗口开始：12-17 16:19 不补，16:20 起补")
    void windowStart() {
        scenarioV();
        zexaSource("50.00", "1.20", "2026-12-17T16:00");
        assertThat(catchUpAt("2026-12-17T16:19")).isEqualTo(OUTSIDE);
        assertThat(catchUpAt("2026-12-17T16:20")).isEqualTo(ran("2026-12-17"));
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
    }

    @Test
    @DisplayName("补记窗口结束：次日 09:29:59 仍可补；补上后再刷新到别的 12-17 报价也不覆盖")
    void windowLastSecond() {
        scenarioV();
        zexaSource("50.00", "1.20", "2026-12-17T16:00");
        setNow("2026-12-18T08:00");
        assertThat(lineAt(JIA, "2026-12-17")).as("past midnight, not recorded yet").isEqualTo(D17_GAP);
        assertThat(catchUpAt("2026-12-18T09:29:59")).isEqualTo(ran("2026-12-17"));
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
        zexaSource("99.00", "9.00", "2026-12-17T16:01");
        assertThat(refresh().get("performed").asBoolean()).isTrue();
        assertThat(lineAt(JIA, "2026-12-17")).as("recorded prices are never overwritten").isEqualTo(D17_120);
    }

    @Test
    @DisplayName("补记窗口 09:30 整已结束：自动补记、立即刷新、手动值都不再写 12-17，永久缺口")
    void windowEnd() {
        scenarioV();
        zexaSource("50.00", "1.20", "2026-12-17T16:00");
        assertThat(catchUpAt("2026-12-18T09:30")).isEqualTo(OUTSIDE);
        assertThat(refresh().get("performed").asBoolean()).isTrue();
        overrideMark("ZEXA", EXP, "55", "CALL", "1.20");
        overrideUnderlying("ZEXA", "50.00");
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo(D17_GAP);
        assertThat(reasons(p)).containsExactly("NO_CLOSE_RECORD 1 测试甲 null: " + NO_RECORD);
    }

    @Test
    @DisplayName("补记窗口跨周末和假日：12-24 漏记，12-26（周六）和 12-28 09:29 前都可补；12-28 09:30 起不行")
    void windowOverHoliday() {
        setNow("2026-12-24T10:00");
        transferInId("ZEXA", 100, "4800.00", "2026-12-24");
        zexaSource("50.00", null, "2026-12-24T13:00");
        assertThat(catchUpAt("2026-12-24T15:00")).as("early close: window still opens at 16:20").isEqualTo(OUTSIDE);
        setNow("2026-12-26T12:00");
        assertThat(line(point(history(JIA), "2026-12-24"))).startsWith("2026-12-24 GAP");
        assertThat(catchUp().get("date").asText()).isEqualTo("2026-12-24");
        assertThat(lines(history(JIA))).containsExactly("2026-12-24 OK 5000.00 0.00 5000.00 0.00 4800.00 200.00");
        assertThat(catchUpAt("2026-12-28T09:29")).isEqualTo(nothingMissing("2026-12-24"));
        assertThat(catchUpAt("2026-12-28T09:30")).isEqualTo(OUTSIDE);
    }

    @Test
    @DisplayName("补记失败后在窗口内再试；拉取成功但没有当天报价则不再自动重试；「立即刷新」仍可补，且补记不占用刷新冷却")
    void retryAndRefresh() {
        scenarioV();
        sources().apply(); // every source unreachable
        setNow("2026-12-17T20:05");
        JsonNode failed = catchUp();
        assertThat(failed.get("ran").asBoolean()).isTrue();
        assertThat(results(failed)).containsExactly("ZEXA FAILED NETWORK_ERROR NETWORK_ERROR null");
        assertThat(dates(history(JIA))).as("no point today, not a gap").doesNotContain("2026-12-17");

        zexaSource("49.00", "1.00", "2026-12-16T16:15"); // reachable, but still the 12-16 quotes
        assertThat(catchUpAt("2026-12-17T20:35")).isEqualTo(ran("2026-12-17"));
        clearRequests();
        assertThat(catchUpAt("2026-12-17T21:05")).isEqualTo(nothingMissing("2026-12-17"));
        assertThat(requests()).isEmpty();
        assertThat(dates(history(JIA))).doesNotContain("2026-12-17");

        zexaSource("50.00", "1.20", "2026-12-17T16:15");
        assertThat(refresh().get("performed").asBoolean()).as("catch-up does not start the refresh cooldown").isTrue();
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
    }

    // ============================================================================================== 报价日期

    @Test
    @DisplayName("16:20 拉到的报价时间还是 12-16：不算 12-17 的收盘价；过午夜拉到的 12-18 报价也不用于 12-17")
    void quoteDateMustMatch() {
        scenarioV();
        zexaSource("49.00", "1.00", "2026-12-16T16:15");
        close("2026-12-17");
        assertThat(dates(history(JIA))).doesNotContain("2026-12-17");
        zexaSource("70.00", "15.00", "2026-12-18T00:20");
        setNow("2026-12-18T00:35");
        catchUp();
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo(D17_GAP);
        assertThat(reasons(p)).containsExactly("NO_CLOSE_RECORD 1 测试甲 null: " + NO_RECORD);
        assertThat(lines(history(JIA)).subList(0, 3)).containsExactly(V14, V15, V16);
    }

    @Test
    @DisplayName("报价时间按美东日期（不是 UTC）核对：美东 12-17 23:59 算 12-17")
    void quoteDateIsNewYorkDate() {
        scenarioV();
        sources().cboe("ZEXA", quoted("ZEXA", "50.00", "2026-12-17T23:59", mk(OCC_55C, "1.20"))).apply();
        setNow("2026-12-18T00:05"); // 23:59 New York = 12-18 in UTC
        catchUp();
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
    }

    // ============================================================================================== 沿用收盘价

    @Test
    @DisplayName("Q347 沿用最多 5 个交易日：55C 最后报价 12-16，12-17 ~ 12-23 为估算，12-24（第 6 个）为缺口")
    void carriedAtMostFiveTradingDays() {
        scenarioV();
        List<String> days = List.of("2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22", "2026-12-23");
        for (String day : days) {
            zexaClose(day, "50.00", null);
        }
        zexaClose("2026-12-24", "50.00", null);
        JsonNode h = history(JIA);
        for (String day : days) {
            assertThat(line(point(h, day)))
                    .isEqualTo(day + " ESTIMATED 30049.35 25149.35 5000.00 -100.00 29800.00 249.35");
            assertThat(reasons(point(h, day)))
                    .containsExactly("ESTIMATED_PRICE 1 测试甲 2026-12-16: " + L_55C + "，用 2026-12-16 报价");
        }
        assertThat(line(point(h, "2026-12-24"))).isEqualTo("2026-12-24 GAP null 25149.35 null null 29800.00 null");
        assertThat(reasons(point(h, "2026-12-24")))
                .containsExactly("NO_PRICE 1 测试甲 null: " + L_55C + "，没有可用价格");
        assertThat(summary(h)).isEqualTo("8/5/1 50.00 2026-12-14 2026-12-23");
    }

    @Test
    @DisplayName("股票缺价：沿用时原因为「ZEXA 股票，用 … 报价」，全部账户同为估算；多个原因先期权后股票")
    void carriedStockPrice() {
        scenarioV();
        setNow("2026-12-17T10:00");
        accountId = YI;
        transferInId("QRTV", 10, "400.00", "2026-12-17");
        sources().cboe("QRTV", quoted("QRTV", "41.00", "2026-12-17T16:15")).apply();
        close("2026-12-17");
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo("2026-12-17 ESTIMATED 29949.35 25149.35 4900.00 -100.00 29800.00 149.35");
        List<String> expected = List.of("ESTIMATED_PRICE 1 测试甲 2026-12-16: " + L_55C + "，用 2026-12-16 报价",
                "ESTIMATED_PRICE 1 测试甲 2026-12-16: ZEXA 股票，用 2026-12-16 报价");
        assertThat(reasons(p)).containsExactlyElementsOf(expected);
        assertThat(p.get("reasons").get(1).get("holding")).isEqualTo(parse("""
                { "type": "STOCK", "symbol": "ZEXA", "expirationDate": null, "strike": null, "optionType": null, "label": "ZEXA 股票" }"""));
        assertThat(lineAt(YI, "2026-12-17")).isEqualTo("2026-12-17 OK 3410.00 3000.00 410.00 0.00 3400.00 10.00");
        JsonNode all = point(history(ALL), "2026-12-17");
        assertThat(line(all)).isEqualTo("2026-12-17 ESTIMATED 33359.35 28149.35 5310.00 -100.00 33200.00 159.35");
        assertThat(reasons(all)).containsExactlyElementsOf(expected);
    }

    @Test
    @DisplayName("收盘后才录入的当天新仓：16:20 时未跟踪 → 当天缺口（没有可用价格）；窗口内立即刷新补价后为正常点")
    void positionEnteredAfterClose() {
        scenarioV();
        setNow("2026-12-16T17:00");
        open("BTO", "QRTV", EXP, "40", "PUT", "80.00", "2026-12-16T15:00");
        JsonNode p = point(history(JIA), "2026-12-16");
        assertThat(line(p)).isEqualTo("2026-12-16 GAP null 25069.35 null null 29800.00 null");
        assertThat(reasons(p)).containsExactly("NO_PRICE 1 测试甲 null: " + L_40P + "，没有可用价格");
        sources().cboe("ZEXA", zexaQuoted("77.00", "9.00", "2026-12-16T16:16"))
                .cboe("QRTV", quoted("QRTV", "40.00", "2026-12-16T16:15", mk(OCC_40P, "0.90"))).apply();
        refresh();
        // 25,069.35 + 4,900.00 − 100.00 + 90.00; ZEXA keeps its recorded 49.00 / 1.00
        assertThat(lineAt(JIA, "2026-12-16"))
                .isEqualTo("2026-12-16 OK 29959.35 25069.35 4900.00 -10.00 29800.00 159.35");
    }

    // ============================================================================================== 手动值 (Q349)

    @Test
    @DisplayName("手动 mark 补缺：12-17 55C 无报价 → 估算；窗口内设 1.10 → 正常点 30,039.35；收盘记录带手动值字段")
    void manualFillsMissing() {
        scenarioV();
        zexaClose("2026-12-17", "50.00", null);
        assertThat(point(history(JIA), "2026-12-17").get("status").asText()).isEqualTo("ESTIMATED");
        mark55C("2026-12-17T18:00", "1.10");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_110);

        JsonNode snap = null;
        for (JsonNode s : stored().get("closeSnapshots")) {
            snap = s.get("date").asText().equals("2026-12-17") ? s : snap;
        }
        assertThat(snap).isNotNull();
        JsonNode c = snap.get("contracts").get(0);
        assertThat(d(c.get("manualMark").asText())).isEqualByComparingTo("1.10");
        assertThat(c.get("manualEnteredAt").asText()).isEqualTo("2026-12-17T23:00:00Z");
        JsonNode u = snap.get("underlyings").get(0);
        assertThat(u.has("manualPrice")).isTrue();
        assertThat(u.get("manualPrice").isNull()).isTrue();
        assertThat(u.get("manualEnteredAt").isNull()).isTrue();
    }

    @Test
    @DisplayName("Q349 窗口内更正手动 mark：18:00 1.10 → 20:00 1.20 → 次日 09:29:59 1.30 都覆盖 12-17；09:30 起再改 2.00 不影响")
    void manualMarkCorrectedInsideWindow() {
        scenarioV();
        zexaClose("2026-12-17", "50.00", null);
        mark55C("2026-12-17T18:00", "1.10");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_110);
        mark55C("2026-12-17T20:00", "1.20");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
        mark55C("2026-12-18T09:29:59", "1.30");
        String corrected = "2026-12-17 OK 30019.35 25149.35 5000.00 -130.00 29800.00 219.35";
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(corrected);
        mark55C("2026-12-18T09:30", "2.00");
        assertThat(lineAt(JIA, "2026-12-17")).as("window closed").isEqualTo(corrected);
        assertThat(lines(history(JIA)).subList(0, 3)).as("earlier days untouched").containsExactly(V14, V15, V16);
    }

    @Test
    @DisplayName("Q349 16:20 前设的手动值随收盘记录写入，窗口内也可更正；手动标的价同样：50.00 → 50.50，09:30 起改 60.00 无效")
    void manualPriceCorrectedInsideWindow() {
        scenarioV();
        sources().apply();
        mark55C("2026-12-17T15:00", "1.10");
        overrideUnderlying("ZEXA", "50.00");
        close("2026-12-17");
        assertThat(lineAt(JIA, "2026-12-17")).as("manual values alone give a normal point").isEqualTo(D17_110);
        setNow("2026-12-17T19:00");
        overrideUnderlying("ZEXA", "50.50");
        String corrected = "2026-12-17 OK 30089.35 25149.35 5050.00 -110.00 29800.00 289.35";
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(corrected);
        setNow("2026-12-18T09:30");
        overrideUnderlying("ZEXA", "60.00");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(corrected);
    }

    @Test
    @DisplayName("清除手动值（DELETE）不改 12-17 已记录的手动 mark / 手动价，窗口内也一样；清除后再设新值仍可更正；持仓页当前值已清除")
    void clearingManualKeepsRecordedValue() {
        scenarioV();
        sources().apply();
        mark55C("2026-12-17T15:00", "1.10");
        overrideUnderlying("ZEXA", "50.00");
        close("2026-12-17");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_110);
        setNow("2026-12-17T18:00");
        assertThat(deleteMarkOverride("?symbol=ZEXA&expirationDate=2027-01-15&strike=55&optionType=CALL").status())
                .isIn(200, 204);
        assertThat(deleteUnderlyingOverride("ZEXA").status()).isIn(200, 204);
        assertThat(optionQuote(JIA, "ZEXA 2027-01-15 55 C").get("manual").asBoolean()).as("current mark cleared").isFalse();
        assertThat(stockQuote(JIA, "ZEXA").get("manual").asBoolean()).as("current price cleared").isFalse();
        assertThat(lineAt(JIA, "2026-12-17")).as("the recorded close keeps the manual values").isEqualTo(D17_110);
        mark55C("2026-12-17T19:00", "1.20");
        assertThat(lineAt(JIA, "2026-12-17")).as("a new value still corrects it (Q349)").isEqualTo(D17_120);
    }

    @Test
    @DisplayName("Q349 已记录的自动收盘价不被覆盖：窗口内再设手动 mark / 手动价、再刷新都不改 12-17")
    void automaticCloseNotOverwritten() {
        scenarioV();
        zexaClose("2026-12-17", "50.00", "1.20");
        mark55C("2026-12-17T18:00", "3.00");
        overrideUnderlying("ZEXA", "70.00");
        assertThat(lineAt(JIA, "2026-12-17")).as("manual does not replace a recorded automatic price")
                .isEqualTo(D17_120);
        zexaSource("55.00", "2.50", "2026-12-17T16:16");
        refresh();
        assertThat(lineAt(JIA, "2026-12-17")).as("nor does a later automatic quote").isEqualTo(D17_120);
    }

    @Test
    @DisplayName("自动报价只补缺：窗口内已记录手动 1.10 后刷新得到当天报价 1.20，12-17 仍用手动 1.10")
    void automaticDoesNotReplaceRecordedManual() {
        scenarioV();
        zexaClose("2026-12-17", "50.00", null);
        mark55C("2026-12-17T18:00", "1.10");
        zexaSource("50.00", "1.20", "2026-12-17T16:16");
        refresh();
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_110);
    }

    @Test
    @DisplayName("16:20 时手动 mark 已被有效自动报价替换：不写手动值，用自动 1.20")
    void manualReplacedByAutomaticAtClose() {
        scenarioV();
        mark55C("2026-12-17T15:00", "3.00");
        zexaClose("2026-12-17", "50.00", "1.20");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo(D17_120);
    }

    @Test
    @DisplayName("沿用的是手动值：原因带「用 2026-12-16 手动价」；不用当天以后设的手动值")
    void carriedManualValue() {
        scenarioDay1();
        zexaClose("2026-12-15", "51.00", "1.80");
        zexaSource("49.00", null, "2026-12-16T16:15");
        mark55C("2026-12-16T15:00", "1.00");
        close("2026-12-16");
        setNow("2026-12-17T10:00");
        assertThat(deleteMarkOverride("?symbol=ZEXA&expirationDate=2027-01-15&strike=55&optionType=CALL").status())
                .isIn(200, 204);
        zexaClose("2026-12-17", "50.00", null);
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo("2026-12-17 ESTIMATED 25049.35 20149.35 5000.00 -100.00 24800.00 249.35");
        JsonNode r = p.get("reasons").get(0);
        assertThat(r.get("priceDate").asText()).isEqualTo("2026-12-16");
        assertThat(r.get("message").asText()).isEqualTo(L_55C + "，用 2026-12-16 手动价");
        // Q347 / rule 6: a manual mark entered after the window is not a price of 12-17
        mark55C("2026-12-18T10:00", "8.00");
        assertThat(lineAt(JIA, "2026-12-17")).startsWith("2026-12-17 ESTIMATED 25049.35");
    }

    @Test
    @DisplayName("Q149 指数期权：没有手动 mark 的日子为缺口；有手动 mark 时为正常点；只有手动值不算「有收盘记录」")
    void indexOptionNeedsManualMark() {
        setNow("2026-12-14T10:05");
        depositId("5000.00", "2026-12-14T09:35");
        open("BTO", "SPX", EXP, "7000", "CALL", "1200.00", "2026-12-14T10:00");
        clearRequests();
        overrideMark("SPX", EXP, "7000", "CALL", "12.50");
        close("2026-12-14");
        assertThat(lines(history(JIA))).containsExactly("2026-12-14 OK 5050.00 3800.00 0.00 1250.00 5000.00 50.00");
        setNow("2026-12-15T10:00");
        assertThat(deleteMarkOverride("?symbol=SPX&expirationDate=2027-01-15&strike=7000&optionType=CALL").status())
                .isIn(200, 204);
        close("2026-12-15");
        setNow("2026-12-16T08:00");
        JsonNode p = point(history(JIA), "2026-12-15");
        assertThat(line(p)).isEqualTo("2026-12-15 GAP null 3800.00 null null 5000.00 null");
        assertThat(reasons(p)).containsExactly("NO_CLOSE_RECORD 1 默认账户 null: " + NO_RECORD);
        assertThat(requests()).as("no automatic quotes for an index").isEmpty();
    }

    // ============================================================================================== 到期

    /** 12-17: deposit 10,000.00, 转入 100 ZEXA 4,500.00, STO 1 ZEXA 2026-12-18 45P 60.00; closes 12-17, 12-18, 12-21. */
    private void expiringPut(String price18, String mark18, String price21) {
        String occ = "ZEXA261218P00045000";
        setNow("2026-12-17T10:05");
        renameAccount(JIA, JIA_NAME);
        depositId("10000.00", "2026-12-17T09:35");
        transferInId("ZEXA", 100, "4500.00", "2026-12-17");
        open("STO", "ZEXA", "2026-12-18", "45", "PUT", "60.00", "2026-12-17T10:00");
        sources().cboe("ZEXA", quoted("ZEXA", "46.00", "2026-12-17T16:15", mk(occ, "0.50"))).apply();
        close("2026-12-17");
        sources().cboe("ZEXA", quoted("ZEXA", price18, "2026-12-18T16:15", mk(occ, mark18))).apply();
        close("2026-12-18");
        zexaClose("2026-12-21", price21, null);
        setNow("2026-12-21T18:00");
    }

    static final String E17 = "2026-12-17 OK 14610.00 10060.00 4600.00 -50.00 14500.00 110.00";

    @Test
    @DisplayName("到期日当天照常估值，之后未处理为缺口「已过期未处理」；补记指派到 12-18 后两天自动更新（权利金不进股票成本）")
    void expiredThenAssigned() {
        expiringPut("44.00", "1.10", "44.50");
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly(E17,
                "2026-12-18 OK 14350.00 10060.00 4400.00 -110.00 14500.00 -150.00",
                "2026-12-21 GAP null 10060.00 null null 14500.00 null");
        JsonNode gap = point(h, "2026-12-21");
        assertThat(reasons(gap))
                .containsExactly("EXPIRED_UNPROCESSED 1 测试甲 null: ZEXA 2026-12-18 45P，已过期未处理");
        assertThat(gap.get("reasons").get(0).get("holding").get("label").asText()).isEqualTo("ZEXA 2026-12-18 45P");

        Resp a = post(ASSIGNMENTS, assignBody("ZEXA", "2026-12-18", "45", "PUT", "2026-12-18").toString());
        assertThat(a.status()).as("assignment -> %s", a.body()).isEqualTo(201);
        // cash 10,060.00 − 4,500.00; 200 shares
        assertThat(lines(history(JIA))).containsExactly(E17,
                "2026-12-18 OK 14360.00 5560.00 8800.00 0.00 14500.00 -140.00",
                "2026-12-21 OK 14460.00 5560.00 8900.00 0.00 14500.00 -40.00");
        assertMatchesPnlPage(JIA);
    }

    @Test
    @DisplayName("补记作废：12-18 当天和之后的点自动更新")
    void expiredWorthless() {
        expiringPut("46.00", "0.10", "46.50");
        assertThat(lineAt(JIA, "2026-12-18"))
                .isEqualTo("2026-12-18 OK 14650.00 10060.00 4600.00 -10.00 14500.00 150.00");
        Resp e = expireResp("ZEXA", "2026-12-18", "45", "PUT");
        assertThat(e.status()).as("expiration -> %s", e.body()).isEqualTo(201);
        assertThat(lines(history(JIA))).containsExactly(E17,
                "2026-12-18 OK 14660.00 10060.00 4600.00 0.00 14500.00 160.00",
                "2026-12-21 OK 14710.00 10060.00 4650.00 0.00 14500.00 210.00");
        assertMatchesPnlPage(JIA);
    }

    @Test
    @DisplayName("过期未处理又没有收盘记录：两个原因都列，先 NO_CLOSE_RECORD")
    void expiredAndNoRecord() {
        expiringPut("46.00", "0.10", "46.50");
        setNow("2026-12-23T10:00"); // 12-22 missed
        assertThat(reasonsAt(JIA, "2026-12-22")).containsExactly("NO_CLOSE_RECORD 1 测试甲 null: " + NO_RECORD,
                "EXPIRED_UNPROCESSED 1 测试甲 null: ZEXA 2026-12-18 45P，已过期未处理");
    }

    // ============================================================================================== 拆股、零股

    @Test
    @DisplayName("拆股录入较晚：1 : 2 生效 12-16、12-17 才录入 → 录入前 12-16 用旧股数（520.00），录入后自动改正；删除拆股恢复")
    void splitEnteredLate() {
        setNow("2026-12-14T10:00");
        accountBingWithId3();
        transferInId("ZEXA", 100, "1000.00", "2026-12-14");
        zexaClose("2026-12-14", "10.00", null);
        zexaClose("2026-12-15", "10.50", null);
        zexaClose("2026-12-16", "5.20", null);
        zexaClose("2026-12-17", "5.30", null);
        setNow("2026-12-17T16:30");
        List<String> before = lines(history("3"));
        assertThat(before).containsExactly(
                "2026-12-14 OK 1000.00 0.00 1000.00 0.00 1000.00 0.00",
                "2026-12-15 OK 1050.00 0.00 1050.00 0.00 1000.00 50.00",
                "2026-12-16 OK 520.00 0.00 520.00 0.00 1000.00 -480.00",
                "2026-12-17 OK 530.00 0.00 530.00 0.00 1000.00 -470.00");
        okSplit("SPLIT", "2026-12-16", 1, 2);
        assertThat(lines(history("3"))).containsExactly(before.get(0), before.get(1),
                "2026-12-16 OK 1040.00 0.00 1040.00 0.00 1000.00 40.00",
                "2026-12-17 OK 1060.00 0.00 1060.00 0.00 1000.00 60.00");
        assertMatchesPnlPage("3");
        assertThat(deleteSplit(st.get("SPLIT")).status()).isIn(200, 204);
        assertThat(lines(history("3"))).isEqualTo(before);
    }

    private void accountBingWithId3() {
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountBing();
    }

    @Test
    @DisplayName("沿用价格不跨拆股时点：12-17 只有 QRTV 有报价，拆股生效 12-17 录入后 ZEXA 由估算变为缺口，不拿旧价乘新股数")
    void carriedPriceNotAcrossSplit() {
        setNow("2026-12-16T10:00");
        renameAccount(JIA, JIA_NAME);
        transferInId("ZEXA", 100, "1000.00", "2026-12-16");
        transferInId("QRTV", 10, "400.00", "2026-12-16");
        sources().cboe("ZEXA", zexaQuoted("10.00", null, "2026-12-16T16:15"))
                .cboe("QRTV", quoted("QRTV", "40.00", "2026-12-16T16:15")).apply();
        close("2026-12-16");
        sources().cboe("QRTV", quoted("QRTV", "41.00", "2026-12-17T16:15")).apply();
        close("2026-12-17");
        setNow("2026-12-17T16:30");
        assertThat(lineAt(JIA, "2026-12-17")).isEqualTo("2026-12-17 ESTIMATED 1410.00 0.00 1410.00 0.00 1400.00 10.00");
        okSplit("SPLIT", "2026-12-17", 1, 2);
        JsonNode p = point(history(JIA), "2026-12-17");
        assertThat(line(p)).isEqualTo("2026-12-17 GAP null 0.00 null null 1400.00 null");
        assertThat(reasons(p)).containsExactly("NO_PRICE 1 测试甲 null: ZEXA 股票，没有可用价格");
        assertThat(lineAt(JIA, "2026-12-16")).isEqualTo("2026-12-16 OK 1400.00 0.00 1400.00 0.00 1400.00 0.00");
    }

    @Test
    @DisplayName("Q318 待入账零股：8 : 1 后 12 股 + 0.5 股待入账，累计 −40.00（与盈亏汇总 0.00 相差零股成本）；入账 41.50 后 +1.50 且一致")
    void pendingFraction() {
        setNow("2026-12-14T10:00");
        transferInId("ZEXA", 100, "1000.00", "2026-12-14");
        zexaClose("2026-12-14", "10.00", null);
        setNow("2026-12-15T10:00");
        okSplit("SPLIT", "2026-12-15", 8, 1);
        zexaClose("2026-12-15", "80.00", null);
        assertThat(lineAt(JIA, "2026-12-15")).isEqualTo("2026-12-15 OK 960.00 0.00 960.00 0.00 1000.00 -40.00");
        assertThat(pnlTotal(JIA)).isEqualTo("0.00");
        zexaClose("2026-12-16", "80.00", null);
        setNow("2026-12-16T16:30");
        okCash("CASH", st.get("SPLIT"), "41.50", "2026-12-16");
        assertThat(lines(history(JIA))).containsExactly(
                "2026-12-14 OK 1000.00 0.00 1000.00 0.00 1000.00 0.00",
                "2026-12-15 OK 960.00 0.00 960.00 0.00 1000.00 -40.00",
                "2026-12-16 OK 1001.50 41.50 960.00 0.00 1000.00 1.50");
        assertMatchesPnlPage(JIA);
    }

    @Test
    @DisplayName("FEAT-062 调整后合约：收盘按交割物估值（12 股 × 45.00 − 500 = 40.00）；窗口内手动 mark 0.10 优先")
    void adjustedContract() {
        scenarioPWithSplit(); // account 2, clock 2026-12-08 10:00, cash 13.80, 12 ZEXA + 0.5 pending, short ZEXA1 5C
        zexaClose("2026-12-08", "45.00", null);
        String q = custom("2026-12-08", "2026-12-08");
        assertThat(lines(history(ACC2, q)))
                .containsExactly("2026-12-08 OK 513.80 13.80 540.00 -40.00 1000.00 -486.20");
        setNow("2026-12-08T17:00");
        overrideMark(NEW, EXP, "5", "CALL", "0.10");
        assertThat(lines(history(ACC2, q)))
                .containsExactly("2026-12-08 OK 543.80 13.80 540.00 -10.00 1000.00 -456.20");
    }

    @Test
    @DisplayName("FEAT-043 临时休市调整到期日后，历史点仍用调整前合约的收盘记录，不变成缺口")
    void expirationAdjusted() {
        setNow("2026-12-15T10:05");
        depositId("10000.00", "2026-12-15T09:35");
        open("STO", "QRTV", "2026-12-18", "50", "PUT", "100.00", "2026-12-15T10:00");
        sources().cboe("QRTV", quoted("QRTV", "52.00", "2026-12-15T16:15", mk(OCC_P1, "1.20"))).apply();
        close("2026-12-15");
        sources().cboe("QRTV", quoted("QRTV", "53.00", "2026-12-16T16:15", mk(OCC_P1, "0.80"))).apply();
        close("2026-12-16");
        List<String> before = lines(history(JIA));
        assertThat(before).containsExactly("2026-12-15 OK 9980.00 10100.00 0.00 -120.00 10000.00 -20.00",
                "2026-12-16 OK 10020.00 10100.00 0.00 -80.00 10000.00 20.00");
        setNow("2026-12-17T10:00");
        injectDec18Closure();
        Resp r = post(TRADES + "/expiration-adjustments", json.createObjectNode().put("symbol", "QRTV")
                .put("expirationDate", "2026-12-18").put("strike", "50").put("optionType", "PUT")
                .put("newExpirationDate", "2026-12-17").putNull("note").toString());
        assertThat(r.status()).as("adjust -> %s", r.body()).isEqualTo(200);
        assertThat(lines(history(JIA))).isEqualTo(before);
        sources().cboe("QRTV", quoted("QRTV", "53.00", "2026-12-17T16:15", mk("QRTV261217P00050000", "0.50"))).apply();
        close("2026-12-17");
        assertThat(lineAt(JIA, "2026-12-17"))
                .isEqualTo("2026-12-17 OK 10050.00 10100.00 0.00 -50.00 10000.00 50.00");
    }

    // ============================================================================================== 现金、转账、多批次

    @Test
    @DisplayName("Q57 账户间转账：甲出金、乙入金同一天 → 单账户净投入各变 1,000.00、累计不变，全部账户抵消")
    void transferBetweenAccounts() {
        scenarioV();
        setNow("2026-12-16T17:00");
        List<String> allBefore = lines(history(ALL));
        withdraw("1000.00", "2026-12-16T12:00");
        accountId = YI;
        depositId("1000.00", "2026-12-16T12:00");
        assertThat(lineAt(JIA, "2026-12-16"))
                .isEqualTo("2026-12-16 OK 28949.35 24149.35 4900.00 -100.00 28800.00 149.35");
        assertThat(lineAt(YI, "2026-12-16")).isEqualTo("2026-12-16 OK 4000.00 4000.00 0.00 0.00 4000.00 0.00");
        assertThat(lines(history(ALL))).isEqualTo(allBefore);
    }

    @Test
    @DisplayName("只有现金的账户不需要价格：周六第一笔入金 → 从周一起有点；今天的点 16:19 没有、16:20 有；全部账户中较晚开始的账户之前按 0 计")
    void cashOnlyAccount() {
        setNow("2026-12-12T12:00");
        depositId("500.00", "2026-12-12T11:00");
        assertThat(history(JIA).get("points")).isEmpty();
        setNow("2026-12-14T16:19");
        JsonNode h = history(JIA);
        assertThat(h.get("points")).isEmpty();
        assertThat(h.get("startDate").asText()).as("first record's date").isEqualTo("2026-12-12");
        setNow("2026-12-14T16:20");
        String p14 = "2026-12-14 OK 500.00 500.00 0.00 0.00 500.00 0.00";
        assertThat(lines(history(JIA))).containsExactly(p14);
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        setNow("2026-12-15T23:59");
        depositId("250.00", "2026-12-15T23:58"); // still 12-15 in New York (12-16 UTC)
        assertThat(lines(history(YI))).containsExactly("2026-12-15 OK 250.00 250.00 0.00 0.00 250.00 0.00");
        assertThat(lines(history(ALL))).containsExactly(p14, "2026-12-15 OK 750.00 750.00 0.00 0.00 750.00 0.00");
    }

    @Test
    @DisplayName("同一合约多次开仓后平掉最早一批、股票卖出一部分，含手续费的净额：+122.40 = 已实现 58.05 + 未实现 64.35")
    void partialClosesWithFees() {
        setNow("2026-12-14T10:30");
        depositId("1000.00", "2026-12-14T09:35");
        transferInId("QRTV", 100, "4000.00", "2026-12-14");
        open("BTO", "QRTV", EXP, "40", "PUT", "80.65", "2026-12-14T10:00");
        open("BTO", "QRTV", EXP, "40", "PUT", "90.65", "2026-12-14T10:05");
        sources().cboe("QRTV", quoted("QRTV", "40.00", "2026-12-14T16:15", mk(OCC_40P, "0.85"))).apply();
        close("2026-12-14");
        setNow("2026-12-15T11:30");
        closeId("STC", "QRTV", EXP, "40", "PUT", "99.35", "2026-12-15T11:00");
        sellSharesId("QRTV", 40, "1639.35", "2026-12-15T11:05");
        sources().cboe("QRTV", quoted("QRTV", "41.00", "2026-12-15T16:15", mk(OCC_40P, "0.95"))).apply();
        close("2026-12-15");
        assertThat(lines(history(JIA))).containsExactly(
                "2026-12-14 OK 4998.70 828.70 4000.00 170.00 5000.00 -1.30",
                "2026-12-15 OK 5122.40 2567.40 2460.00 95.00 5000.00 122.40");
        assertMatchesPnlPage(JIA);
    }

    @Test
    @DisplayName("Q152 每个账户的每个持仓先四舍五入到分再相加：33 股 × 1.015 = 33.50，两个账户合计 67.00")
    void roundedPerHolding() {
        setNow("2026-12-14T10:00");
        transferInId("ZEXA", 33, "33.00", "2026-12-14");
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        transferInId("ZEXA", 33, "33.00", "2026-12-14");
        zexaClose("2026-12-14", "1.015", null);
        assertThat(lines(history(JIA))).containsExactly("2026-12-14 OK 33.50 0.00 33.50 0.00 33.00 0.50");
        assertThat(lines(history(ALL))).containsExactly("2026-12-14 OK 67.00 0.00 67.00 0.00 66.00 1.00");
    }

    // ============================================================================================== 范围、错误

    private static String range(JsonNode h) {
        return h.get("range").asText() + " " + text(h.get("startDate")) + " " + text(h.get("endDate"));
    }

    @Test
    @DisplayName("范围：近 1 个月（03-31 → 02-28）、近 3 个月、今年、全部；自定义可用非交易日和未来日期；空白参数 = 没传")
    void ranges() {
        setNow("2026-12-14T10:00");
        depositId("500.00", "2026-12-14T09:35");
        setNow("2027-03-31T17:00");
        Map<String, String> expected = new LinkedHashMap<>();
        expected.put("?range=LAST_1_MONTH", "LAST_1_MONTH 2027-02-28 2027-03-31 first 2027-03-01");
        expected.put("?range=LAST_3_MONTHS", "LAST_3_MONTHS 2026-12-31 2027-03-31 first 2026-12-31");
        expected.put("?range=THIS_YEAR", "THIS_YEAR 2027-01-01 2027-03-31 first 2027-01-04");
        expected.put("?range=ALL", "ALL 2026-12-14 2027-03-31 first 2026-12-14");
        expected.put("", "ALL 2026-12-14 2027-03-31 first 2026-12-14");
        expected.put("?range=&startDate=&endDate=", "ALL 2026-12-14 2027-03-31 first 2026-12-14");
        expected.forEach((q, e) -> {
            JsonNode h = history(JIA, q);
            assertThat(range(h) + " first " + dates(h).get(0)).as(q).isEqualTo(e);
            assertThat(dates(h).get(dates(h).size() - 1)).isEqualTo("2027-03-31");
            assertThat(h.get("firstValuedDate").asText()).isEqualTo("2026-12-14");
        });
        JsonNode h = history(JIA, custom("2027-03-27", "2027-12-31")); // Saturday … future
        assertThat(range(h)).isEqualTo("CUSTOM 2027-03-27 2027-12-31");
        assertThat(dates(h)).containsExactly("2027-03-29", "2027-03-30", "2027-03-31");
    }

    @Test
    @DisplayName("非法参数：日期格式、range 值 → BAD_REQUEST；开始晚于结束、自定义两端都没填、非自定义带日期 → VALIDATION_ERROR；消息同契约；近 12 个月和只填一端可以（FEAT-069）")
    void invalidParameters() {
        String fmt = "日期格式不正确（YYYY-MM-DD）";
        String rng = "range=范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM";
        Map<String, List<String>> bad = new LinkedHashMap<>();
        bad.put(custom("2026-13-01", "2026-12-16"), List.of("startDate=" + fmt));
        bad.put(custom("2026-12-01", "2026-02-30"), List.of("endDate=" + fmt));
        bad.put("?range=all", List.of(rng));
        bad.put("?range=last_12_months", List.of(rng));
        bad.put("?range=X&startDate=1/2/2026", List.of(rng, "startDate=" + fmt));
        bad.forEach((q, details) -> {
            Resp r = get(HISTORY + q);
            assertErrorShape(r, 400, "BAD_REQUEST", HISTORY);
            assertThat(details(r)).as(q).containsExactlyInAnyOrderElementsOf(details);
        });
        String only = "range=只有自定义范围可以指定开始 / 结束日期";
        Map<String, List<String>> invalid = new LinkedHashMap<>();
        invalid.put(custom("2026-12-16", "2026-12-15"), List.of("endDate=开始日期不能晚于结束日期"));
        invalid.put("?range=CUSTOM", List.of("startDate=自定义范围至少要填开始日期或结束日期"));
        invalid.put("?startDate=2026-12-01&endDate=2026-12-02", List.of(only));
        invalid.put("?range=THIS_YEAR&endDate=2026-12-02", List.of(only));
        invalid.forEach((q, details) -> {
            Resp r = get(HISTORY + q);
            assertErrorShape(r, 400, "VALIDATION_ERROR", HISTORY);
            assertThat(details(r)).as(q).containsExactlyInAnyOrderElementsOf(details);
        });
        // FEAT-069: these were 400 before; the dates are asserted in Feat069PnlAnalysisBoundarySystemTest
        for (String q : List.of("?range=LAST_12_MONTHS", "?range=CUSTOM&startDate=2026-12-01",
                "?range=CUSTOM&endDate=2026-12-01")) {
            assertThat(get(HISTORY + q).status()).as(q).isEqualTo(200);
        }
    }

    @Test
    @DisplayName("账户请求头：缺失 400 ACCOUNT_REQUIRED、不存在 404 ACCOUNT_NOT_FOUND，先于参数检查；只读：POST → 405")
    void accountHeader() {
        accountId = null;
        assertErrorShape(get(HISTORY + "?range=X"), 400, "ACCOUNT_REQUIRED", HISTORY);
        accountId = "99";
        assertErrorShape(get(HISTORY + "?range=X"), 404, "ACCOUNT_NOT_FOUND", HISTORY);
        accountId = JIA;
        assertErrorShape(exchange(HttpMethod.POST, HISTORY, "{}"), 405, "METHOD_NOT_ALLOWED", HISTORY);
    }
}
