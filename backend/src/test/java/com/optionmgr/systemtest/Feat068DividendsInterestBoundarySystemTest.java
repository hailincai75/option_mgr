package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpMethod;

/** QA system tests for FEAT-068: five types, the symbol, dates, months, rejected input, 全部账户. */
@DisplayName("FEAT-068 股息、利息计入盈利：边界")
class Feat068DividendsInterestBoundarySystemTest extends Feat068DividendsInterestSystemTestBase {

    static final List<String> TYPES = List.of("DEPOSIT", "WITHDRAWAL", "FEE", "DIVIDEND", "INTEREST");
    static final Map<String, String> LABELS = Map.of("DEPOSIT", "入金", "WITHDRAWAL", "出金", "FEE", "费用", "DIVIDEND",
            "股息", "INTEREST", "利息");
    static final String AT = "2026-12-15T11:00";

    /** A cash-only day: "date OK cash cash 0.00 0.00 net cum". */
    private static String cashDay(String date, String cash, String net, String cum) {
        return date + " OK " + cash + " " + cash + " 0.00 0.00 " + net + " " + cum;
    }

    /** Only 1,000.00 cash; clock 12-16 16:30. */
    private void cashOnly() {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
    }

    private ObjectNode body(String type) {
        ObjectNode b = transferJson(type, "100.00", AT, REMARK);
        return type.equals("DIVIDEND") ? withSymbol(b, "ZEXA") : b;
    }

    // ============================================================================================== 五种类型互改

    @Test
    @DisplayName("五种类型互改（二十个方向）：记录和流水 id 不变，流水符号、净投入、累计盈亏、标的、各合计、审计文字都对")
    void everyTypeChange() {
        cashOnly();
        long id = okPost(body("DEPOSIT")).get("id").asLong();
        long ledgerId = transferRow(JIA, id).get("id").asLong();
        String current = "DEPOSIT";
        for (String from : TYPES) {
            for (String to : TYPES) {
                if (from.equals(to)) {
                    continue;
                }
                if (!current.equals(from)) {
                    okPutBody(id, body(from));
                }
                String what = from + " → " + to;
                JsonNode saved = okPutBody(id, body(to));
                current = to;
                String symbol = to.equals("DIVIDEND") ? "ZEXA" : null;
                assertThat(saved.get("ledgerEntryId").asLong()).isEqualTo(ledgerId);
                assertThat(text(saved.get("symbol"))).as(what).isEqualTo(symbol);
                JsonNode row = transferRow(JIA, id);
                assertThat(row.get("id").asLong()).isEqualTo(ledgerId);
                assertThat(row.get("sourceType").asText()).isEqualTo(to);
                assertThat(text(row.get("symbol"))).as(what).isEqualTo(symbol);
                boolean out = List.of("WITHDRAWAL", "FEE").contains(to);
                assertThat(row.get("amount").asText()).as(what).isEqualTo(out ? "-100.00" : "100.00");
                assertThat(lineAt(JIA, "2026-12-16")).as(what).isEqualTo(switch (to) {
                    case "DEPOSIT" -> cashDay("2026-12-16", "1100.00", "1100.00", "0.00");
                    case "WITHDRAWAL" -> cashDay("2026-12-16", "900.00", "900.00", "0.00");
                    case "FEE" -> cashDay("2026-12-16", "900.00", "1000.00", "-100.00");
                    default -> cashDay("2026-12-16", "1100.00", "1000.00", "100.00");
                });
                String totals = (to.equals("DIVIDEND") ? "100.00" : null) + " " + (to.equals("INTEREST") ? "100.00" : null)
                        + " " + (to.equals("FEE") ? "-100.00" : null);
                assertThat(income3(summary(JIA, "?range=ALL"))).as(what).isEqualTo(totals);
                assertThat(income3(breakdown(history(JIA, custom("2026-12-14", "2026-12-16"))))).as(what).isEqualTo(totals);
                JsonNode audit = transferAudits(JIA, id).get(0);
                assertThat(audit.get("summary").asText())
                        .isEqualTo(LABELS.get(from) + (from.equals("DIVIDEND") ? " ZEXA" : "") + " 100.00");
                String type = "类型：" + LABELS.get(from) + " → " + LABELS.get(to);
                if (from.equals("DIVIDEND") || to.equals("DIVIDEND")) {
                    assertThat(changeTexts(audit)).containsExactly(type, "标的：" + (symbol == null ? "ZEXA → —" : "— → ZEXA"));
                } else {
                    assertThat(changeTexts(audit)).containsExactly(type);
                }
            }
        }
    }

    @Test
    @DisplayName("类型、标的、金额、时间、备注一起改：一条审计，按契约的次序")
    void everythingAtOnce() {
        cashOnly();
        long id = okTransfer("WITHDRAWAL", "100.00", AT, null);
        okPutBody(id, withSymbol(transferJson("DIVIDEND", "40.00", "2026-12-16T10:00", X_REMARK), "zexa"));
        JsonNode items = transferAudits(JIA, id);
        assertThat(items).hasSize(1);
        assertThat(changeTexts(items.get(0))).containsExactly("类型：出金 → 股息", "标的：— → ZEXA", "金额：100.00 → 40.00",
                "时间：2026-12-15 11:00 → 2026-12-16 10:00", "备注：— → " + X_REMARK);
    }

    @Test
    @DisplayName("现金已全部用掉时，入金 ↔ 股息 ↔ 利息照样能改；改成费用被拒")
    void positiveTypesNeverFailForCash() {
        setNow("2026-12-16T16:30");
        long id = okPost(transferJson("DEPOSIT", "100.00", AT, REMARK)).get("id").asLong();
        okTransfer("WITHDRAWAL", "100.00", "2026-12-16T10:00", null);
        for (String to : List.of("DIVIDEND", "INTEREST", "DEPOSIT", "INTEREST", "DIVIDEND", "DEPOSIT")) {
            okPutBody(id, body(to));
        }
        Map<String, Object> before = snapshot();
        rejected422(putBody(id, body("FEE")), before, "CASH_INSUFFICIENT", TRANSFERS + "/" + id);
    }

    // ============================================================================================== 标的

    @Test
    @DisplayName("修改股息：不带 symbol 保持原标的；null、空串、空白清空；只改标的也写审计；规范化后相同 → NO_CHANGES")
    void symbolAbsentNullBlank() {
        cashOnly();
        long id = dividend("ZEXA", "10.00", AT);
        assertThat(okPut(id, "DIVIDEND", "11.00", AT, null).get("symbol").asText()).as("absent = keep").isEqualTo("ZEXA");
        assertThat(changeTexts(transferAudits(JIA, id).get(0))).containsExactly("金额：10.00 → 11.00");
        for (String blank : new String[] {null, "", "   "}) {
            assertThat(okPutBody(id, withSymbol(transferJson("DIVIDEND", "11.00", AT, null), blank)).get("symbol").isNull())
                    .as("[%s] clears", blank).isTrue();
            assertThat(changeTexts(transferAudits(JIA, id).get(0))).containsExactly("标的：ZEXA → —");
            Map<String, Object> before = snapshot();
            rejected422(putTransfer(id, "DIVIDEND", "11.00", AT, null), before, "NO_CHANGES", TRANSFERS + "/" + id);
            okPutBody(id, withSymbol(transferJson("DIVIDEND", "11.00", AT, null), "ZEXA"));
        }
        Map<String, Object> before = snapshot();
        for (ObjectNode same : List.of(transferJson("DIVIDEND", "11.00", AT, null),
                withSymbol(transferJson("DIVIDEND", "11.00", AT, null), " zexa "))) {
            rejected422(putBody(id, same), before, "NO_CHANGES", TRANSFERS + "/" + id);
        }
        okPutBody(id, withSymbol(transferJson("DIVIDEND", "11.00", AT, null), "qrtv"));
        JsonNode audit = transferAudits(JIA, id).get(0);
        assertThat(audit.get("summary").asText()).isEqualTo("股息 ZEXA 11.00");
        assertThat(changeTexts(audit)).containsExactly("标的：ZEXA → QRTV");
    }

    @Test
    @DisplayName("录入股息：不带 symbol、null、空白都没有标的；10 位、带点、数字合法；入金改为股息不带标的 → 没有标的")
    void symbolOnCreate() {
        cashOnly();
        assertThat(okPost(transferJson("DIVIDEND", "1.00", AT, null)).get("symbol").isNull()).isTrue();
        assertThat(okPost(withSymbol(transferJson("DIVIDEND", "1.00", AT, null), null)).get("symbol").isNull()).isTrue();
        assertThat(okPost(withSymbol(transferJson("DIVIDEND", "1.00", AT, null), "  ")).get("symbol").isNull()).isTrue();
        for (String[] s : new String[][] {{"zz.b", "ZZ.B"}, {"abcdefghij", "ABCDEFGHIJ"}, {"zexa1", "ZEXA1"}}) {
            assertThat(okPost(withSymbol(transferJson("DIVIDEND", "1.00", AT, null), s[0])).get("symbol").asText())
                    .isEqualTo(s[1]);
        }
        long id = okTransfer("DEPOSIT", "2.00", AT, null);
        assertThat(okPut(id, "DIVIDEND", "2.00", AT, null).get("symbol").isNull()).isTrue();
        assertThat(transferAudits(JIA, id).get(0).get("changes")).hasSize(1);
    }

    @ParameterizedTest(name = "{0} 带标的 → 拒绝")
    @ValueSource(strings = {"DEPOSIT", "WITHDRAWAL", "FEE", "INTEREST"})
    @DisplayName("其它类型带标的：录入、修改都是 400，只报这一条（标的格式也错时同样）；空白标的不算带")
    void symbolOnOtherTypes(String type) {
        cashOnly();
        long id = dividend("ZEXA", "10.00", AT);
        Map<String, Object> before = snapshot();
        for (String symbol : List.of("ZEXA", "ZE-XA")) {
            ObjectNode b = withSymbol(transferJson(type, "10.00", AT, null), symbol);
            rejected400(post(TRANSFERS, b.toString()), before, TRANSFERS, "symbol=只有股息可以填标的");
            rejected400(putBody(id, b), before, TRANSFERS + "/" + id, "symbol=只有股息可以填标的");
        }
        assertThat(okPost(withSymbol(transferJson(type, "1.00", AT, null), " ")).get("symbol").isNull()).isTrue();
        assertThat(okPutBody(id, withSymbol(transferJson(type, "10.00", AT, null), null)).get("symbol").isNull()).isTrue();
    }

    @Test
    @DisplayName("标的格式：11 位、其它字符各报各的；和金额错误一起返回；不是字符串 → 400 BAD_REQUEST，字段 symbol")
    void invalidSymbol() {
        cashOnly();
        Map<String, Object> before = snapshot();
        String tooLong = "symbol=标的最多 10 个字符";
        String badChars = "symbol=标的只能包含字母、数字和点";
        for (Object[] c : new Object[][] {{"ABCDEFGHIJK", "1.00", new String[] {tooLong}},
            {"ZE XA", "1.00", new String[] {badChars}}, {"股息", "1.00", new String[] {badChars}},
            {"ABCDEFGHIJ-", "1.00", new String[] {tooLong, badChars}},
            {"ZE-XA", "0", new String[] {badChars, "amount=金额必须大于 0"}}}) {
            rejected400(post(TRANSFERS, withSymbol(transferJson("DIVIDEND", (String) c[1], AT, null), (String) c[0]).toString()),
                    before, TRANSFERS, (String[]) c[2]);
        }
        for (String raw : List.of("5", "true", "[\"ZEXA\"]", "{\"a\":1}")) {
            ObjectNode b = transferJson("DIVIDEND", "1.00", AT, null);
            b.set("symbol", parse(raw));
            Resp r = post(TRANSFERS, b.toString());
            badRequest(r, before, TRANSFERS);
            assertThat(r.body().get("details").get(0).get("field").asText()).as(raw).isEqualTo("symbol");
        }
    }

    // ============================================================================================== 其它非法输入

    @ParameterizedTest(name = "{0} {1} {2}")
    @CsvSource({"DIVIDEND, 0, amount=金额必须大于 0", "DIVIDEND, -45.00, amount=金额必须大于 0",
        "DIVIDEND, 1.001, amount=金额最多 2 位小数", "INTEREST, 0, amount=金额必须大于 0",
        "INTEREST, -3.20, amount=金额必须大于 0", "INTEREST, 3.201, amount=金额最多 2 位小数"})
    void invalidAmount(String type, String amount, String detail) {
        cashOnly();
        long id = okTransfer("DEPOSIT", "25.00", AT, null);
        Map<String, Object> before = snapshot();
        rejected400(postTransfer(type, amount, AT, null), before, TRANSFERS, detail);
        rejected400(putTransfer(id, type, amount, AT, null), before, TRANSFERS + "/" + id, detail);
    }

    @Test
    @DisplayName("时间晚于现在 → 400；刚好现在可以；ALL 不能写；别的账户看不到这笔")
    void timeAndAccount() {
        cashOnly();
        Map<String, Object> before = snapshot();
        for (String type : List.of("DIVIDEND", "INTEREST")) {
            rejected400(postTransfer(type, "1.00", "2026-12-16T16:31", null), before, TRANSFERS,
                    "occurredAtLocal=时间不能晚于当前时间");
        }
        long id = interest("1.00", "2026-12-16T16:30");
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        String one = TRANSFERS + "/" + id;
        accountId = ALL;
        assertGuardError(post(TRANSFERS, body("DIVIDEND").toString()), READ_ONLY_CODE, TRANSFERS);
        assertGuardError(putBody(id, body("DIVIDEND")), READ_ONLY_CODE, one);
        assertGuardError(exchange(HttpMethod.DELETE, one, null), READ_ONLY_CODE, one);
        accountId = YI;
        assertErrorShape(putBody(id, body("DIVIDEND")), 404, "NOT_FOUND", one);
        accountId = JIA;
        assertThat(transferRow(JIA, id).get("sourceType").asText()).isEqualTo("INTEREST");
    }

    // ============================================================================================== 日期

    @Test
    @DisplayName("期初日 23:59 不算、次日 00:00 算；期末日 23:59 算、次日 00:00 不算（美东日期）；盈亏汇总两端都含")
    void dayBoundaries() {
        setNow("2026-12-17T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        dividend("ZEXA", "1.00", "2026-12-14T23:59"); // 12-15 in UTC
        dividend(null, "2.00", "2026-12-15T00:00");
        dividend("ZEXA", "4.00", "2026-12-16T23:59"); // 12-17 in UTC
        dividend("ZEXA", "8.00", "2026-12-17T00:00");
        interest("0.10", "2026-12-14T23:59");
        interest("0.20", "2026-12-15T00:00");
        assertThat(lines(history(JIA))).containsExactly(cashDay("2026-12-14", "1001.10", "1000.00", "1.10"),
                cashDay("2026-12-15", "1003.30", "1000.00", "3.30"), cashDay("2026-12-16", "1007.30", "1000.00", "7.30"),
                cashDay("2026-12-17", "1015.30", "1000.00", "15.30"));
        assertThat(income3(breakdown(history(JIA, custom("2026-12-14", "2026-12-16"))))).isEqualTo("6.00 0.20 null");
        assertThat(income3(breakdown(history(JIA, custom("2026-12-14", "2026-12-15"))))).isEqualTo("2.00 0.20 null");
        assertThat(income3(breakdown(history(JIA, custom("2026-12-16", "2026-12-17"))))).isEqualTo("8.00 null null");
        assertThat(income3(summary(JIA, custom("2026-12-14", "2026-12-14")))).isEqualTo("1.00 0.10 null");
        assertThat(income3(summary(JIA, custom("2026-12-15", "2026-12-16")))).isEqualTo("6.00 0.20 null");
        assertThat(income3(summary(JIA, from("2026-12-16")))).isEqualTo("12.00 null null");
        assertThat(income3(summary(JIA, to("2026-12-15")))).isEqualTo("3.00 0.30 null");
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("周六到账的股息、圣诞节到账的利息从下一个交易日体现；止于周日的范围不含周六的股息；盈亏汇总按到账日")
    void weekendAndHoliday() {
        setNow("2026-12-28T16:30");
        depositId("1000.00", "2026-12-17T10:00");
        dividend("ZEXA", "10.00", "2026-12-19T12:00"); // Saturday
        interest("7.00", "2026-12-25T12:00"); // Christmas, Friday
        assertThat(lines(history(JIA))).containsExactly(cashDay("2026-12-17", "1000.00", "1000.00", "0.00"),
                cashDay("2026-12-18", "1000.00", "1000.00", "0.00"), cashDay("2026-12-21", "1010.00", "1000.00", "10.00"),
                cashDay("2026-12-22", "1010.00", "1000.00", "10.00"), cashDay("2026-12-23", "1010.00", "1000.00", "10.00"),
                cashDay("2026-12-24", "1010.00", "1000.00", "10.00"), cashDay("2026-12-28", "1017.00", "1000.00", "17.00"));
        assertThat(income3(breakdown(history(JIA, custom("2026-12-17", "2026-12-20"))))).isEqualTo("null null null");
        assertThat(income3(breakdown(history(JIA, custom("2026-12-18", "2026-12-21"))))).isEqualTo("10.00 null null");
        assertThat(income3(breakdown(history(JIA, custom("2026-12-24", "2026-12-28"))))).isEqualTo("null 7.00 null");
        assertThat(income3(summary(JIA, custom("2026-12-19", "2026-12-20")))).isEqualTo("10.00 null null");
        assertThat(income3(summary(JIA, custom("2026-12-25", "2026-12-25")))).isEqualTo("null 7.00 null");
    }

    @Test
    @DisplayName("到账当天是缺口：12-17 仍是缺口，从 12-18 体现；区间盈亏 = 股票 + 股息，没有未归类差额")
    void incomeOnGapDay() {
        setNow("2026-12-16T10:05");
        depositId("10000.00", "2026-12-16T09:35");
        buyId("ZEXA", 100, "5000.00", "2026-12-16T10:00");
        zexaClose("2026-12-16", "50.00", null);
        setNow("2026-12-17T12:05");
        dividend("ZEXA", "10.00", "2026-12-17T12:00");
        zexaClose("2026-12-18", "52.00", null);
        JsonNode h = history(JIA);
        assertThat(lines(h)).containsExactly("2026-12-16 OK 10000.00 5000.00 5000.00 0.00 10000.00 0.00",
                "2026-12-17 GAP null 5010.00 null null 10000.00 null",
                "2026-12-18 OK 10210.00 5010.00 5200.00 0.00 10000.00 210.00");
        assertThat(rangePnl(h)).isEqualTo("210.00");
        assertThat(income3(breakdown(h))).isEqualTo("10.00 null null");
    }

    @Test
    @DisplayName("今天到账：累计盈亏卡片和现金立即增加，曲线等收盘后才变；有股息没有费用时没有“扣除费用前”")
    void todayAndNoFees() {
        scenarioH();
        dividend("ZEXA", "6.00", "2026-12-29T10:00");
        assertThat(cumulative(JIA)).isEqualTo("197.90");
        assertThat(cashLine(JIA)).isEqualTo("5097.90 0.00 5097.90");
        assertThat(history(JIA).get("summary").get("latest").get("cumulativePnl").asText()).isEqualTo("191.90");
        okDelete(ids.get("FEE"));
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(composition(p)).isEqualTo("68.70 0.00 68.70 | 0.00 100.00 100.00 | null | null | 68.70 100.00 222.90");
        assertThat(p.get("realizedPlusUnrealizedAfterFees").isNull()).isTrue();
        assertThat(p.get("realizedPlusUnrealized").get("total").asText()).as("the old field leaves income out")
                .isEqualTo("168.70");
    }

    @Test
    @DisplayName("首页本月按美东月份：11-30 23:59 的不算 12 月；只有以前的 → 本月 0.00；股息和利息各自为 null")
    void dashboardMonth() {
        setNow("2026-12-01T10:00");
        depositId("100.00", "2026-11-30T09:00");
        dividend(null, "3.00", "2026-11-30T23:59");
        JsonNode d = okAs(JIA, DASHBOARD);
        assertThat(d.get("dividends")).isEqualTo(parse("{ \"total\": \"3.00\", \"currentMonth\": \"0.00\" }"));
        assertThat(d.get("interest").isNull()).isTrue();
        interest("5.00", "2026-12-01T00:00");
        dividend("ZEXA", "4.00", "2026-12-01T00:00");
        d = okAs(JIA, DASHBOARD);
        assertThat(d.get("dividends")).isEqualTo(parse("{ \"total\": \"7.00\", \"currentMonth\": \"4.00\" }"));
        assertThat(d.get("interest")).isEqualTo(parse("{ \"total\": \"5.00\", \"currentMonth\": \"5.00\" }"));
        assertThat(d.get("realizedPnl")).isEqualTo(parse("{ \"closedCount\": 0, \"total\": \"0.00\" }"));
    }

    @Test
    @DisplayName("流水：每一行都有 occurredAtLocal（美东）和 symbol；只有填了标的的股息有值，期权和股票行为 null；单账户与全部账户相同")
    void ledgerFields() {
        scenarioH();
        for (String account : List.of(JIA, ALL)) {
            JsonNode items = okAs(account, LEDGER + "?size=100").get("items");
            assertThat(items).hasSize(7);
            for (JsonNode e : items) {
                assertThat(e.get("occurredAtLocal").asText()).isEqualTo(java.time.Instant.parse(e.get("occurredAt").asText())
                        .atZone(NY).toLocalDateTime().format(java.time.format.DateTimeFormatter.ISO_LOCAL_DATE_TIME));
                assertThat(text(e.get("symbol"))).as("%s", e)
                        .isEqualTo(e.get("sourceType").asText().equals("DIVIDEND") ? "ZEXA" : null);
            }
        }
    }
}
