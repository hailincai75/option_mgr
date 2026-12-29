package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-069 盈亏分析页: range dates, errors (the same in the three endpoints), month axis, ranking ties and
 * the requirement's 边界情况. Scenario G: {@link Feat069PnlAnalysisSystemTest}.
 */
@DisplayName("FEAT-069 盈亏分析页：范围、错误、边界")
class Feat069PnlAnalysisBoundarySystemTest extends Feat069PnlAnalysisSystemTestBase {

    static final List<String> ENDPOINTS = List.of(PNL, HISTORY, STATISTICS);
    static final String FORMAT = "日期格式不正确（YYYY-MM-DD）";
    static final String REVERSED = "endDate=开始日期不能晚于结束日期";
    static final String RANGE_VALUES =
            "range=范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM";
    static final String ONLY_CUSTOM = "range=只有自定义范围可以指定开始 / 结束日期";
    static final String ONE_DATE = "startDate=自定义范围至少要填开始日期或结束日期";

    static final String ZERO_COMPOSITION = "0.00 0.00 0.00 | 0.00 0.00 0.00 | null | null | 0.00 0.00 0.00";

    private void account1(String now) {
        setNow(now);
        accountId = JIA;
    }

    /** STO at {@code openedAt}, BTC at {@code closedAt}, realized = {@code received} − {@code paid}. */
    private void roundTrip(String symbol, String received, String paid, String openedAt, String closedAt) {
        open("STO", symbol, EXP, "20", "PUT", received, openedAt);
        closeId("BTC", symbol, EXP, "20", "PUT", paid, closedAt);
    }

    // =========================================================================================== range dates

    @Test
    @DisplayName("各选项的起止日期：场景日 12-29；月末（12-31、2027-03-31 → 11-30、02-28）；跨年；三个接口相同")
    void presetDates() {
        account1("2026-12-29T10:05");
        depositId("100.00", "2026-12-01T10:00");
        Map<String, Map<String, String>> expected = new LinkedHashMap<>();
        expected.put("2026-12-29T10:05", Map.of("LAST_1_MONTH", "2026-11-29", "LAST_3_MONTHS", "2026-09-29",
                "THIS_YEAR", "2026-01-01", "LAST_12_MONTHS", "2026-01-01", "ALL", "2026-12-01"));
        expected.put("2026-12-31T10:05", Map.of("LAST_1_MONTH", "2026-11-30", "LAST_3_MONTHS", "2026-09-30",
                "THIS_YEAR", "2026-01-01", "LAST_12_MONTHS", "2026-01-01", "ALL", "2026-12-01"));
        expected.put("2027-03-31T10:05", Map.of("LAST_1_MONTH", "2027-02-28", "LAST_3_MONTHS", "2026-12-31",
                "THIS_YEAR", "2027-01-01", "LAST_12_MONTHS", "2026-04-01", "ALL", "2026-12-01"));
        expected.forEach((now, starts) -> {
            setNow(now);
            starts.forEach((range, start) -> {
                JsonNode p = agree(JIA, "?range=" + range);
                assertThat(period(p)).as(now).isEqualTo(range + " " + start + " " + now.substring(0, 10));
                assertThat(p.get("period").get("asOfDate").asText()).isEqualTo(now.substring(0, 10));
                assertThat(dates2(p)).as("top-level dates of %s", range)
                        .isEqualTo(range.equals("ALL") ? "null null" : start + " " + now.substring(0, 10));
            });
        });
    }

    @Test
    @DisplayName("今天按美东日期：12-31 23:30（UTC 已是 2027-01-01）仍是 2026；过了午夜变为 2027")
    void newYorkToday() {
        account1("2026-12-31T23:30");
        depositId("100.00", "2026-12-31T23:20");
        assertThat(period(agree(JIA, "?range=THIS_YEAR"))).isEqualTo("THIS_YEAR 2026-01-01 2026-12-31");
        assertThat(period(agree(JIA, "?range=ALL"))).isEqualTo("ALL 2026-12-31 2026-12-31");
        setNow("2027-01-01T00:01");
        assertThat(period(agree(JIA, "?range=THIS_YEAR"))).isEqualTo("THIS_YEAR 2027-01-01 2027-01-01");
        assertThat(period(agree(JIA, "?range=LAST_12_MONTHS"))).isEqualTo("LAST_12_MONTHS 2026-02-01 2027-01-01");
        assertThat(period(agree(JIA, "?range=ALL"))).isEqualTo("ALL 2026-12-31 2027-01-01");
    }

    @Test
    @DisplayName("自定义：只填结束 → 从第一条记录起，早于第一条记录时 null 且没有数据；只填开始晚于今天 → 结束 = 开始、空；结束在未来 → 按月到那个月")
    void customOpenEnds() {
        scenarioG();
        JsonNode until = agree(JIA, to("2026-12-09"));
        assertThat(period(until)).isEqualTo("CUSTOM 2026-10-05 2026-12-09");
        assertThat(dates2(until)).isEqualTo("null 2026-12-09");
        assertThat(months(until)).containsExactly("2026-10 1 98.70", "2026-11 0 0.00", "2026-12 0 0.00");
        assertThat(dates(history(JIA, to("2026-12-09")))).startsWith("2026-10-05").endsWith("2026-12-09");

        JsonNode early = agree(JIA, to("2026-10-04"));
        assertThat(period(early)).isEqualTo("CUSTOM null 2026-10-04");
        assertThat(early.get("monthSeries")).isEmpty();
        assertThat(early.get("closedCount").asInt()).isZero();
        JsonNode none = history(JIA, to("2026-10-04"));
        assertThat(none.get("points")).isEmpty();
        assertThat(none.get("summary").get("latest").isNull()).isTrue();
        assertThat(rangePnl(none)).isNull();

        // a record, but no related one: the first option trade is 10-07
        JsonNode cashOnly = agree(JIA, to("2026-10-06"));
        assertThat(period(cashOnly)).isEqualTo("CUSTOM 2026-10-05 2026-10-06");
        assertThat(cashOnly.get("monthSeries")).isEmpty();

        JsonNode future = agree(JIA, from("2027-02-01"));
        assertThat(period(future)).isEqualTo("CUSTOM 2027-02-01 2027-02-01");
        assertThat(months(future)).containsExactly("2027-02 0 0.00");
        assertThat(history(JIA, from("2027-02-01")).get("points")).isEmpty();

        JsonNode beyond = agree(JIA, custom("2026-12-10", "2027-02-10"));
        assertThat(period(beyond)).isEqualTo("CUSTOM 2026-12-10 2027-02-10");
        assertThat(months(beyond)).containsExactly("2026-12 1 -80.30", "2027-01 0 0.00", "2027-02 0 0.00");
    }

    @Test
    @DisplayName("两端包含、美东日期：11-30 23:30 平仓算 11 月；从月中开始 / 结束时首尾月只含范围内的记录")
    void inclusiveNewYorkDays() {
        account1("2026-12-15T10:00");
        depositId("20000.00", "2026-10-01T10:00");
        roundTrip("ZEXA", "100.00", "90.00", "2026-10-02T10:00", "2026-10-15T10:00");
        roundTrip("ZEXA", "100.00", "80.00", "2026-10-16T10:00", "2026-10-16T11:00");
        roundTrip("ZEXA", "100.00", "60.00", "2026-10-17T10:00", "2026-11-30T23:30");
        roundTrip("ZEXA", "100.00", "20.00", "2026-12-01T10:00", "2026-12-01T10:30");
        assertThat(months(agree(JIA, "?range=ALL"))).containsExactly("2026-10 2 30.00", "2026-11 1 40.00", "2026-12 1 80.00");
        assertThat(months(agree(JIA, custom("2026-10-16", "2026-11-30")))).containsExactly("2026-10 1 20.00", "2026-11 1 40.00");
        assertThat(months(agree(JIA, custom("2026-10-15", "2026-11-29")))).containsExactly("2026-10 2 30.00", "2026-11 0 0.00");
        assertThat(months(agree(JIA, custom("2026-12-01", "2026-12-01")))).containsExactly("2026-12 1 80.00");
    }

    // =========================================================================================== month axis, ranking

    @Test
    @DisplayName("没有记录、只有入金的账户：monthSeries []、组成全 0；预设范围仍列出每个月；全部账户相同")
    void emptyAccounts() {
        account1("2026-12-29T10:05");
        for (String account : List.of(JIA, ALL)) {
            JsonNode p = agree(account, "?range=ALL");
            assertThat(period(p)).isEqualTo("ALL null 2026-12-29");
            assertThat(composition(p)).isEqualTo(ZERO_COMPOSITION);
            assertThat(p.get("monthSeries")).isEmpty();
            assertThat(p.get("symbolRanking")).isEmpty();
            assertThat(period(agree(account, to("2026-12-29")))).isEqualTo("CUSTOM null 2026-12-29");
        }
        depositId("1000.00", "2026-10-05T10:00");
        for (String account : List.of(JIA, ALL)) {
            JsonNode p = agree(account, "?range=ALL");
            assertThat(period(p)).isEqualTo("ALL 2026-10-05 2026-12-29");
            assertThat(p.get("monthSeries")).as("a deposit is no related record").isEmpty();
            assertThat(composition(p)).isEqualTo(ZERO_COMPOSITION);
            assertThat(months(agree(account, "?range=LAST_1_MONTH"))).containsExactly("2026-11 0 0.00", "2026-12 0 0.00");
        }
    }

    @Test
    @DisplayName("全部：图从第一笔期权交易或平仓的月份开始，入金、买入股票不算；只有开仓时有月份但 0 笔")
    void monthAxisStartsAtFirstRelatedRecord() {
        account1("2026-12-29T10:05");
        depositId("20000.00", "2026-01-05T10:00");
        buyId("ZEXA", 100, "5000.00", "2026-02-03T10:00");
        assertThat(agree(JIA, "?range=ALL").get("monthSeries")).isEmpty();
        open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-10-07T10:00");
        JsonNode p = agree(JIA, "?range=ALL");
        assertThat(period(p)).isEqualTo("ALL 2026-01-05 2026-12-29");
        assertThat(p.get("closedCount").asInt()).isZero();
        assertThat(months(p)).containsExactly("2026-10 0 0.00", "2026-11 0 0.00", "2026-12 0 0.00");
    }

    @Test
    @DisplayName("全部账户的按月图从各账户中最早的相关记录开始，空月份 0.00")
    void monthAxisOfAllAccounts() {
        account1("2026-12-29T10:05");
        depositId("20000.00", "2026-08-03T10:00");
        roundTrip("ZEXA", "100.00", "60.00", "2026-11-03T10:00", "2026-11-04T10:00");
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("20000.00", "2026-09-01T10:00");
        roundTrip("QRTV", "100.00", "130.00", "2026-09-02T10:00", "2026-09-03T10:00");
        accountId = JIA;
        assertThat(months(agree(JIA, "?range=ALL"))).containsExactly("2026-11 1 40.00", "2026-12 0 0.00");
        JsonNode all = agree(ALL, "?range=ALL");
        assertThat(period(all)).isEqualTo("ALL 2026-08-03 2026-12-29");
        assertThat(months(all)).containsExactly("2026-09 1 -30.00", "2026-10 0 0.00", "2026-11 1 40.00", "2026-12 0 0.00");
    }

    @Test
    @DisplayName("按标的：盈亏从高到低，相同时按代码升序（一个只有股票、一个只有期权）；0.00 在负数之前；全部账户按合并后的合计排")
    void rankingTies() {
        account1("2026-12-15T10:00");
        depositId("20000.00", "2026-10-01T10:00");
        roundTrip("ZEXA", "100.00", "50.00", "2026-10-02T10:00", "2026-10-03T10:00");
        roundTrip("QRTV", "100.00", "105.00", "2026-10-02T10:00", "2026-10-03T10:00");
        roundTrip("MNOX", "100.00", "100.00", "2026-10-02T10:00", "2026-10-03T10:00");
        buyId("IXQZ", 10, "100.00", "2026-10-02T10:00");
        sellSharesId("IXQZ", 10, "150.00", "2026-10-05T10:00");
        JsonNode p = agree(JIA, "?range=ALL");
        assertThat(ranking(p)).containsExactly("IXQZ 1 50.00", "ZEXA 1 50.00", "MNOX 1 0.00", "QRTV 1 -5.00");
        assertThat(rows(p.get("bySymbol"), "symbol")).as("bySymbol stays alphabetical")
                .containsExactly("IXQZ 1 50.00", "MNOX 1 0.00", "QRTV 1 -5.00", "ZEXA 1 50.00");

        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("20000.00", "2026-10-01T10:00");
        roundTrip("QRTV", "100.00", "45.00", "2026-10-02T10:00", "2026-10-03T10:00"); // −5.00 + 55.00 = 50.00
        accountId = JIA;
        assertThat(ranking(agree(ALL, "?range=ALL")))
                .containsExactly("IXQZ 1 50.00", "QRTV 2 50.00", "ZEXA 1 50.00", "MNOX 1 0.00");
    }

    // =========================================================================================== all-time composition

    @Test
    @DisplayName("持仓无报价、从未拉取行情：组成不含它，任何范围都给出「1 个持仓无报价，未计入」；行情时间 null")
    void noQuote() {
        account1("2026-12-15T10:00");
        depositId("20000.00", "2026-12-01T10:00");
        open("STO", "QRTV", EXP, "20", "PUT", "80.65", "2026-12-02T10:00");
        for (String q : List.of("?range=ALL", custom("2026-12-03", "2026-12-04"))) {
            JsonNode p = agree(JIA, q);
            assertThat(composition(p)).as(q).isEqualTo(ZERO_COMPOSITION);
            assertThat(p.get("unrealized").get("excludedLabel").asText()).isEqualTo("1 个持仓无报价，未计入");
            assertThat(p.get("unrealized").get("quotesLastSuccessAtLocal").isNull()).isTrue();
        }
        JsonNode h = history(JIA, "?range=ALL");
        assertThat(h.get("firstValuedDate").asText()).as("12-01 has cash only").isEqualTo("2026-12-01");
    }

    @Test
    @DisplayName("今天有入金：累计盈亏不变，总值、净投入要等收盘记录；范围截止在过去时累计仍是现在的；删除费用后组成没有费用行")
    void todayDepositPastRangeAndFeeDeleted() {
        scenarioG();
        JsonNode before = summary(JIA, "?range=ALL").get("allTime");
        depositId("1000.00", "2026-12-29T09:45");
        assertThat(summary(JIA, "?range=ALL").get("allTime")).isEqualTo(before);
        assertThat(history(JIA, "?range=ALL").get("summary").get("latest").get("netInvested").asText()).isEqualTo("20000.00");

        String past = custom("2026-10-05", "2026-12-10");
        assertThat(summary(JIA, past).get("allTime")).isEqualTo(before);
        JsonNode latest = history(JIA, past).get("summary").get("latest");
        assertThat(latest.get("date").asText()).isEqualTo("2026-12-10");
        assertThat(latest.get("totalValue").asText()).isEqualTo("20018.40");

        okDelete(ids.get("FEE"));
        assertThat(composition(summary(JIA, past)))
                .isEqualTo("18.40 -10.65 7.75 | 0.00 100.00 100.00 | null | null | 18.40 89.35 107.75");
    }

    @Test
    @DisplayName("待入账零股：到账前累计盈亏 +21.00，曲线 −19.00，差 40.00 = 零股成本；到账后相同")
    void pendingFraction() {
        bingF();
        assertThat(summary(JIA, "?range=ALL").get("allTime").get("total").get("pnl").asText()).isEqualTo("21.00");
        assertThat(history(JIA, "?range=ALL").get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("-19.00");
        okCash("CASH", st.get("SPLIT"), "41.00", "2026-12-18");
        assertThat(summary(JIA, "?range=ALL").get("allTime").get("total").get("pnl").asText()).isEqualTo("22.00");
        assertThat(history(JIA, "?range=ALL").get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("22.00");
    }

    // =========================================================================================== errors

    @Test
    @DisplayName("非法参数：三个接口的错误码和文案都相同；BAD_REQUEST 先于 VALIDATION_ERROR")
    void invalidParameters() {
        account1("2026-12-29T10:05");
        Map<String, List<String>> bad = new LinkedHashMap<>();
        for (String range : List.of("all", "custom", "FOO", "LAST_6_MONTHS")) {
            bad.put("?range=" + range, List.of(RANGE_VALUES));
        }
        bad.put(from("2026-02-30"), List.of("startDate=" + FORMAT));
        bad.put(to("12/28/2026"), List.of("endDate=" + FORMAT));
        bad.put(custom("x", "y"), List.of("startDate=" + FORMAT, "endDate=" + FORMAT));
        bad.put("?range=FOO&startDate=2026-13-01", List.of(RANGE_VALUES, "startDate=" + FORMAT));
        bad.put("?range=ALL&startDate=2026-13-01", List.of("startDate=" + FORMAT));
        Map<String, List<String>> invalid = new LinkedHashMap<>();
        invalid.put(custom("2026-12-28", "2026-12-10"), List.of(REVERSED));
        invalid.put("?range=CUSTOM", List.of(ONE_DATE));
        invalid.put("?range=CUSTOM&startDate=&endDate=", List.of(ONE_DATE));
        for (String range : List.of("ALL", "THIS_YEAR", "LAST_1_MONTH", "LAST_3_MONTHS", "LAST_12_MONTHS")) {
            invalid.put("?range=" + range + "&startDate=2026-12-01", List.of(ONLY_CUSTOM));
            invalid.put("?range=" + range + "&endDate=2026-12-01", List.of(ONLY_CUSTOM));
        }
        for (String path : ENDPOINTS) {
            bad.forEach((q, details) -> assertRejected(path, q, "BAD_REQUEST", details));
            invalid.forEach((q, details) -> assertRejected(path, q, "VALIDATION_ERROR", details));
        }
    }

    private void assertRejected(String path, String query, String code, List<String> details) {
        Resp r = get(path + query);
        assertErrorShape(r, 400, code, path);
        assertThat(details(r)).as("%s%s", path, query).containsExactlyInAnyOrderElementsOf(details);
    }

    @Test
    @DisplayName("不带 range：pnl-summary 只检查日期（一端、两端都可以）；另两个接口带日期仍是 400；空日期参数 = 没填")
    void datesWithoutRange() {
        account1("2026-12-29T10:05");
        assertThat(period(summary(JIA, "?startDate=2026-12-01"))).isEqualTo("CUSTOM 2026-12-01 2026-12-29");
        assertThat(period(summary(JIA, "?endDate=2026-12-01"))).isEqualTo("CUSTOM null 2026-12-01");
        assertRejected(PNL, "?startDate=2026-12-28&endDate=2026-12-10", "VALIDATION_ERROR", List.of(REVERSED));
        assertRejected(PNL, "?startDate=2026-02-30", "BAD_REQUEST", List.of("startDate=" + FORMAT));
        for (String path : List.of(HISTORY, STATISTICS)) {
            assertRejected(path, "?startDate=2026-12-01", "VALIDATION_ERROR", List.of(ONLY_CUSTOM));
            assertRejected(path, "?startDate=2026-12-01&endDate=2026-12-10", "VALIDATION_ERROR", List.of(ONLY_CUSTOM));
        }
        assertThat(period(agree(JIA, "?range=THIS_YEAR&startDate=&endDate="))).isEqualTo("THIS_YEAR 2026-01-01 2026-12-29");
        assertThat(period(agree(JIA, "?range=CUSTOM&startDate=2026-12-01&endDate=")))
                .isEqualTo("CUSTOM 2026-12-01 2026-12-29");
    }

    @Test
    @DisplayName("账户请求头的错误先于参数检查：缺失 400、不存在 404；统计选全部账户 400 ALL_ACCOUNTS_NOT_SUPPORTED")
    void accountHeaderFirst() {
        for (String path : ENDPOINTS) {
            accountId = null;
            assertErrorShape(get(path + "?range=X"), 400, "ACCOUNT_REQUIRED", path);
            accountId = "99";
            assertErrorShape(get(path + "?range=X"), 404, "ACCOUNT_NOT_FOUND", path);
        }
        accountId = ALL;
        assertErrorShape(get(STATISTICS + "?range=X"), 400, "ALL_ACCOUNTS_NOT_SUPPORTED", STATISTICS);
    }
}
