package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * Shared helpers of the QA system tests for FEAT-069 盈亏分析页 (requirement docs/requirements/FEAT-069-pnl-analysis-page.md,
 * contract docs/api/FEAT-069.md, decisions Q364–Q367).
 *
 * <p>Requirement scenario G (fictional tickers and accounts, multiplier 100; now 2026-12-29 10:05 New York, quotes just
 * refreshed; every trading day up to 12-28 recorded at 16:20):
 * <pre>
 *  测试甲 (account 1)  10-05 deposit 20,000.00; 10-06 BUY 100 ZEXA 5,000.00; 10-07 STO ZEXA 2026-11-20 55C 149.35, 10-20 BTC 50.65;
 *                      12-02 BTO QRTV 2027-01-15 40C 200.65, 12-10 STC 120.35; 12-15 fee 25.00; 12-16 STO ZEXA 2027-01-15 55C 149.35
 *  测试乙 (account 2)  12-01 deposit 3,000.00; 12-03 STO QRTV 2026-12-18 20P 60.00, 12-18 expired
 *  closes              ZEXA 50.00, 12-28 50.50 / 55C (2027-01) 1.50; now ZEXA 51.00 / 1.60
 * </pre>
 *
 * <p>{@link #summary(String, String)} checks the contract's invariants on every response: field sets, {@code period},
 * {@code allTime} = the legacy totals of {@code range=ALL} whatever the range, {@code monthSeries} = {@code byMonth} plus
 * the empty months, {@code symbolRanking} = {@code bySymbol} sorted by P&L. {@link #agree(String, String)} compares the
 * three endpoints for one account and range.
 */
abstract class Feat069PnlAnalysisSystemTestBase extends Feat067AccountFeesSystemTestBase {

    static final String WEEKS = STATISTICS + "/expiration-weeks";
    static final String NOW_G = "2026-12-29T10:05";
    static final String NOV = "2026-11-20";

    static final String OCC_NOV55C = "ZEXA261120C00055000";
    static final String OCC_40C = "QRTV270115C00040000";
    static final String OCC_20P = "QRTV261218P00020000";

    static final Set<LocalDate> HOLIDAYS = Set.of(LocalDate.parse("2026-11-26"), LocalDate.parse("2026-12-25"));

    /** Every range the page can ask for, scenario G. */
    static final List<String> RANGES_G = List.of("?range=ALL", "?range=LAST_1_MONTH", "?range=LAST_3_MONTHS",
            "?range=THIS_YEAR", "?range=LAST_12_MONTHS", custom("2026-12-10", "2026-12-28"),
            custom("2026-12-15", "2026-12-28"), custom("2026-11-05", "2026-11-10"), from("2026-12-01"),
            from("2027-02-01"), to("2026-12-09"), to("2026-01-31"), custom("2026-10-20", "2027-02-10"));

    static final List<String> LEGACY_PNL_FIELDS = List.of("startDate", "endDate", "closedCount", "realizedPnlTotal",
            "option", "stock", "bySymbol", "byMonth", "unrealized", "realizedPlusUnrealized", "accountFees",
            "realizedPlusUnrealizedAfterFees");
    static final List<String> NEW_PNL_FIELDS = List.of("period", "allTime", "monthSeries", "symbolRanking");
    /** FEAT-068 / FEAT-070; returned with and without {@code range}. */
    static final List<String> INCOME_FIELDS = List.of("dividends", "interest", "symbolTable");
    static final List<String> PERIOD_FIELDS = List.of("asOfDate", "range", "startDate", "endDate");
    static final List<String> COMPOSITION_FIELDS = List.of("realizedPnl", "unrealizedPnl", "pnl");

    static String from(String start) {
        return "?range=CUSTOM&startDate=" + start;
    }

    static String to(String end) {
        return "?range=CUSTOM&endDate=" + end;
    }

    // =========================================================================================== scenario G

    /** Records every trading day {@code from} ~ {@code to}; all marks at 1.50 / 2.00 / 0.40, only held contracts are stored. */
    private void closes(String from, String to, String zexa) {
        for (LocalDate d = LocalDate.parse(from); !d.isAfter(LocalDate.parse(to)); d = d.plusDays(1)) {
            if (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY || HOLIDAYS.contains(d)) {
                continue;
            }
            sourcesG(zexa, "1.50", d + "T16:15");
            close(d.toString());
        }
    }

    void sourcesG(String zexa, String mark55C, String at) {
        sources().cboe("ZEXA", quoted("ZEXA", zexa, at, mk(OCC_NOV55C, "1.00"), mk(OCC_55C, mark55C)))
                .cboe("QRTV", quoted("QRTV", "30.00", at, mk(OCC_40C, "2.00"), mk(OCC_20P, "0.40"))).apply();
    }

    /** Whole scenario G with both accounts; clock 12-29 10:05, API account 甲. */
    void scenarioG() {
        setNow("2026-10-05T10:05");
        renameAccount(JIA, JIA_NAME);
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = JIA;
        depositId("20000.00", "2026-10-05T10:00");
        setNow("2026-10-06T10:05");
        buyId("ZEXA", 100, "5000.00", "2026-10-06T10:00");
        closes("2026-10-06", "2026-10-06", "50.00");
        setNow("2026-10-07T10:05");
        open("STO", "ZEXA", NOV, "55", "CALL", "149.35", "2026-10-07T10:00");
        closes("2026-10-07", "2026-10-19", "50.00");
        setNow("2026-10-20T10:05");
        ids.put("BTC", closeId("BTC", "ZEXA", NOV, "55", "CALL", "50.65", "2026-10-20T10:00"));
        closes("2026-10-20", "2026-11-30", "50.00");
        setNow("2026-12-01T10:05");
        accountId = YI;
        depositId("3000.00", "2026-12-01T10:00");
        closes("2026-12-01", "2026-12-01", "50.00");
        setNow("2026-12-02T10:05");
        accountId = JIA;
        open("BTO", "QRTV", EXP, "40", "CALL", "200.65", "2026-12-02T10:00");
        closes("2026-12-02", "2026-12-02", "50.00");
        setNow("2026-12-03T10:05");
        accountId = YI;
        open("STO", "QRTV", PUT_EXP, "20", "PUT", "60.00", "2026-12-03T10:00");
        closes("2026-12-03", "2026-12-09", "50.00");
        setNow("2026-12-10T10:05");
        accountId = JIA;
        ids.put("STC", closeId("STC", "QRTV", EXP, "40", "CALL", "120.35", "2026-12-10T10:00"));
        closes("2026-12-10", "2026-12-14", "50.00");
        setNow("2026-12-15T10:05");
        ids.put("FEE", fee("25.00", "2026-12-15T10:00"));
        closes("2026-12-15", "2026-12-15", "50.00");
        setNow("2026-12-16T10:05");
        ids.put("55C", open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-12-16T10:00"));
        closes("2026-12-16", "2026-12-18", "50.00");
        setNow("2026-12-18T17:35");
        accountId = YI;
        Resp e = expireResp("QRTV", PUT_EXP, "20", "PUT");
        assertThat(e.status()).as("expire 20P -> %s", e.body()).isEqualTo(201);
        accountId = JIA;
        closes("2026-12-21", "2026-12-24", "50.00");
        closes("2026-12-28", "2026-12-28", "50.50");
        quotesNow("51.00", "1.60", NOW_G);
    }

    /** Clock to {@code at}, then a refresh with these quotes. */
    void quotesNow(String zexa, String mark55C, String at) {
        setNow(at);
        sourcesG(zexa, mark55C, at);
        refresh();
    }

    // =========================================================================================== reading

    /** GET pnl-summary with {@code query} ("" or "?…"), every invariant checked. */
    JsonNode summary(String account, String query) {
        JsonNode p = okAs(account, PNL + query);
        assertSummaryShape(account, p);
        return p;
    }

    JsonNode statistics(String account, String query) {
        return okAs(account, STATISTICS + query);
    }

    /** "range start end" of {@code period}. */
    static String period(JsonNode body) {
        JsonNode p = body.get("period");
        return p.get("range").asText() + " " + text(p.get("startDate")) + " " + text(p.get("endDate"));
    }

    /** "startDate endDate" of the top level. */
    static String dates2(JsonNode body) {
        return text(body.get("startDate")) + " " + text(body.get("endDate"));
    }

    /** "key count pnl" per row. */
    static List<String> rows(JsonNode array, String key) {
        List<String> out = new ArrayList<>();
        array.forEach(r -> out.add(r.get(key).asText() + " " + r.get("closedCount").asInt() + " "
                + r.get("realizedPnl").asText()));
        return out;
    }

    static List<String> months(JsonNode p) {
        return rows(p.get("monthSeries"), "month");
    }

    static List<String> ranking(JsonNode p) {
        return rows(p.get("symbolRanking"), "symbol");
    }

    /** "option | stock | beforeFees | fees | total", each "realized unrealized pnl". */
    static String composition(JsonNode p) {
        JsonNode a = p.get("allTime");
        return row069(a.get("option")) + " | " + row069(a.get("stock")) + " | " + row069(a.get("beforeFees")) + " | "
                + text(a.get("accountFees")) + " | " + row069(a.get("total"));
    }

    private static String row069(JsonNode n) {
        return n.isNull() ? null : n.get("realizedPnl").asText() + " " + n.get("unrealizedPnl").asText() + " "
                + n.get("pnl").asText();
    }

    /** {@code period} is the same text in the three endpoints; the month and symbol data are the same in two of them. */
    JsonNode agree(String account, String query) {
        JsonNode p = summary(account, query);
        JsonNode h = history(account, query);
        assertThat(h.get("period")).as("period of pnl-summary = account-value-history, %s %s", account, query)
                .isEqualTo(p.get("period"));
        if (account.equals(ALL)) {
            return p;
        }
        JsonNode s = statistics(account, query);
        assertThat(s.get("period")).as("period of pnl-summary = statistics, %s %s", account, query)
                .isEqualTo(p.get("period"));
        assertThat(s.get("asOfDate")).isEqualTo(s.get("period").get("asOfDate"));
        assertThat(s.get("endDate")).isEqualTo(s.get("period").get("endDate"));
        List<String> series = new ArrayList<>();
        s.get("monthlyRealized").get("months").forEach(m -> series.add(m.get("month").asText() + " "
                + m.get("closedCount").asInt() + " " + m.get("realizedPnl").asText()));
        assertThat(months(p)).as("monthSeries = monthlyRealized without the cumulative, %s", query).isEqualTo(series);
        List<String> premiumMonths = new ArrayList<>();
        s.get("monthlyPremium").get("months").forEach(m -> premiumMonths.add(m.get("month").asText()));
        assertThat(premiumMonths).as("same month axis").isEqualTo(series.stream().map(x -> x.substring(0, 7)).toList());
        assertThat(p.get("symbolRanking")).as("symbolRanking = statistics.bySymbol, %s", query)
                .isEqualTo(s.get("bySymbol"));
        return p;
    }

    // =========================================================================================== invariants

    void assertSummaryShape(String account, JsonNode p) {
        List<String> fields = new ArrayList<>(LEGACY_PNL_FIELDS);
        fields.addAll(NEW_PNL_FIELDS);
        fields.addAll(INCOME_FIELDS);
        assertThat(fieldNames(p)).containsExactlyInAnyOrderElementsOf(fields);
        assertPnlUnrealizedConsistent(account, p);
        assertPeriod(p);
        assertAllTime(account, p);
        assertMonthSeries(p);

        List<JsonNode> sorted = new ArrayList<>();
        p.get("bySymbol").forEach(sorted::add);
        sorted.sort(Comparator.comparing((JsonNode r) -> amount(r.get("realizedPnl"))).reversed()
                .thenComparing(r -> r.get("symbol").asText()));
        ArrayNode expected = json.createArrayNode().addAll(sorted);
        assertThat(p.get("symbolRanking")).as("bySymbol sorted by P&L").isEqualTo(expected);
    }

    private static void assertPeriod(JsonNode p) {
        JsonNode d = p.get("period");
        assertThat(fieldNames(d)).containsExactlyInAnyOrderElementsOf(PERIOD_FIELDS);
        assertThat(d.get("endDate").isTextual()).as("period.endDate is never null").isTrue();
        assertThat(d.get("asOfDate")).isEqualTo(p.get("unrealized").get("asOfDate"));
        if (!d.get("startDate").isNull()) {
            assertThat(d.get("startDate").asText()).isLessThanOrEqualTo(d.get("endDate").asText());
        }
        // the filter dates are the period, except for an open end
        for (String f : List.of("startDate", "endDate")) {
            if (!p.get(f).isNull()) {
                assertThat(p.get(f)).as("top-level %s", f).isEqualTo(d.get(f));
            }
        }
    }

    private void assertAllTime(String account, JsonNode p) {
        JsonNode a = p.get("allTime");
        assertThat(fieldNames(a)).containsExactlyInAnyOrder("option", "stock", "dividends", "interest",
                "beforeFees", "accountFees", "total");
        BigDecimal income = income(a);
        assertThat(a.get("beforeFees").isNull()).as("beforeFees null iff no fee ever")
                .isEqualTo(a.get("accountFees").isNull());
        BigDecimal fees = a.get("accountFees").isNull() ? BigDecimal.ZERO : amount(a.get("accountFees"));
        for (String n : List.of("option", "stock", "beforeFees", "total")) {
            JsonNode row = a.get(n);
            if (row.isNull()) {
                continue;
            }
            assertThat(fieldNames(row)).as(n).containsExactlyInAnyOrderElementsOf(COMPOSITION_FIELDS);
            COMPOSITION_FIELDS.forEach(f -> assertThat(row.get(f).isTextual() ? row.get(f).asText() : "not a string")
                    .as("%s.%s", n, f).matches("-?\\d+\\.\\d{2}").isNotEqualTo("-0.00"));
            assertThat(amount(row.get("pnl"))).as("%s.pnl", n).isEqualByComparingTo(amount(row.get("realizedPnl"))
                    .add(amount(row.get("unrealizedPnl")))
                    .add(n.equals("total") ? fees : BigDecimal.ZERO)
                    .add(n.equals("total") || n.equals("beforeFees") ? income : BigDecimal.ZERO));
        }
        // independent of the range: the legacy fields of the request without parameters
        JsonNode old = okAs(account, PNL);
        JsonNode both = old.get("realizedPlusUnrealized");
        for (String n : List.of("option", "stock")) {
            assertThat(a.get(n).get("realizedPnl")).as("allTime.%s realized", n).isEqualTo(old.get(n).get("realizedPnl"));
            assertThat(a.get(n).get("unrealizedPnl")).as("allTime.%s unrealized", n)
                    .isEqualTo(old.get("unrealized").get(n).get("unrealizedPnl"));
            assertThat(a.get(n).get("pnl")).as("allTime.%s", n).isEqualTo(both.get(n));
        }
        for (String f : List.of("dividends", "interest", "accountFees")) {
            assertThat(a.get(f)).as("allTime.%s", f).isEqualTo(old.get(f));
        }
        assertThat(a.get("total").get("realizedPnl")).isEqualTo(old.get("realizedPnlTotal"));
        assertThat(a.get("total").get("unrealizedPnl")).isEqualTo(old.get("unrealized").get("total").get("unrealizedPnl"));
        // the old combined total leaves dividends and interest out, the old after-fees total has them (FEAT-068)
        BigDecimal combined = amount(both.get("total")).add(income);
        assertThat(amount(a.get("total").get("pnl"))).as("累计盈亏")
                .isEqualByComparingTo(old.get("realizedPlusUnrealizedAfterFees").isNull() ? combined
                        : amount(old.get("realizedPlusUnrealizedAfterFees")));
        if (!a.get("beforeFees").isNull()) {
            assertThat(amount(a.get("beforeFees").get("pnl"))).isEqualByComparingTo(combined);
        }
    }

    private static void assertMonthSeries(JsonNode p) {
        List<JsonNode> withRecords = new ArrayList<>();
        BigDecimal sum = BigDecimal.ZERO;
        String previous = null;
        for (JsonNode m : p.get("monthSeries")) {
            assertThat(fieldNames(m)).containsExactlyInAnyOrder("month", "closedCount", "realizedPnl", "option", "stock");
            String month = m.get("month").asText();
            if (previous != null) {
                assertThat(month).as("consecutive, ascending").isEqualTo(YearMonth.parse(previous).plusMonths(1).toString());
            }
            previous = month;
            sum = sum.add(amount(m.get("realizedPnl")));
            if (m.get("closedCount").asInt() > 0) {
                withRecords.add(m);
                continue;
            }
            assertThat(m.get("realizedPnl").asText()).isEqualTo("0.00");
            for (String t : List.of("option", "stock")) {
                assertThat(m.get(t).get("closedCount").asInt()).isZero();
                assertThat(m.get(t).get("realizedPnl").asText()).isEqualTo("0.00");
            }
        }
        Collections.reverse(withRecords);
        List<JsonNode> byMonth = new ArrayList<>();
        p.get("byMonth").forEach(byMonth::add);
        assertThat(withRecords).as("months with records = byMonth reversed").isEqualTo(byMonth);
        assertThat(sum).as("Σ months = realizedPnlTotal").isEqualByComparingTo(amount(p.get("realizedPnlTotal")));
        if (previous != null) {
            assertThat(previous).as("last month = month of period.endDate")
                    .isEqualTo(p.get("period").get("endDate").asText().substring(0, 7));
        }
        if (!p.get("startDate").isNull()) {
            assertThat(p.get("monthSeries").get(0).get("month").asText()).as("first month = month of the start date")
                    .isEqualTo(p.get("startDate").asText().substring(0, 7));
        }
    }

    /** The response without the four new fields. */
    static JsonNode legacy(JsonNode p) {
        ObjectNode c = p.deepCopy();
        c.remove(NEW_PNL_FIELDS);
        return c;
    }
}
