package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-066 区间盈亏的说明和拆分 (requirement
 * docs/requirements/FEAT-066-range-pnl-breakdown.md, contract docs/api/FEAT-066.md, decision Q359).
 *
 * <p>Reuses the FEAT-064 QA base (profiles {@code test} + {@code e2e}, random port — never 8080, in-memory H2, fake
 * quotes, settable clock). Requirement scenario W (fictional tickers, multiplier 100, December = EST); 12-17 = the
 * application is not running, no close record:
 * <pre>
 *  测试甲  12-14 deposit 30,000.00; BUY 100 ZEXA 5,000.00; STO ZEXA 2027-01-15 55C 149.35; STO QRTV 2026-12-18 40P 119.35
 *          12-15 withdraw 2,000.00; BTC 55C 80.65      12-18 40P assigned, fee 0 → 100 QRTV cost 4,000.00
 *  测试乙  12-15 deposit 1,000.00; 转入 10 QRTV cost 380.00
 *  测试丙  12-14 deposit 2,000.00; BUY 100 MNOX 1,000.00; STO MNOX 2027-01-15 15C 49.35
 *          12-16 8 : 1 → 12 shares cost 960.00, fraction cost 40.00, 15C → MNOX1      12-18 fraction cash 41.00
 * </pre>
 *
 * <p>{@link #history(String, String)} checks on every response, besides the FEAT-064 shape: field sets, signs and
 * scale, {@code from} / {@code to} = the points, every sum of the contract, realized = {@code GET /api/pnl-summary}
 * from the day after {@code from.date}, {@code unclassified} null, and {@code pendingFraction} recomputed from the
 * P&L summary up to each end point (累计盈亏 = 已实现 + 未实现 − 待入账 − 累计费用). Since FEAT-067 {@code accountFees} is checked
 * against the FEE rows of the ledger and the P&L summary of the same dates, and the rows of the table include it.
 */
abstract class Feat066RangePnlBreakdownSystemTestBase extends Feat064ValueHistorySystemTestBase {

    static final String BING_NAME = "测试丙";
    static final String PUT_EXP = "2026-12-18";
    static final String MNOX = "MNOX";
    static final String MNOX1 = "MNOX1";
    static final String EXERCISES = TRADES + "/exercises";

    static final String OCC_W40P = "QRTV261218P00040000";
    static final String OCC_W15C = "MNOX270115C00015000";
    static final String OCC_ZLONG = "ZEXA261218C00050000";

    static final List<String> BREAKDOWN_FIELDS = List.of("from", "to", "change", "stock", "option", "total",
            "dividends", "interest", "accountFees", "pendingFraction", "unclassified");
    static final List<String> CHANGE_FIELDS = List.of("totalValue", "netInvested", "cumulativePnl");
    static final List<String> ROW_FIELDS_066 = List.of("realizedPnl", "unrealizedPnlChange", "unrealizedPnlFrom",
            "unrealizedPnlTo", "pnl");
    static final String ZERO_ROW = "0.00 0.00 (0.00 -> 0.00) 0.00";

    // =========================================================================================== scenario W

    /** Records of 测试甲 on 12-14 in account 1; clock 12-14 10:05. */
    void jiaDay14() {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, JIA_NAME);
        accountId = JIA;
        depositId("30000.00", "2026-12-14T09:35");
        buyId("ZEXA", 100, "5000.00", "2026-12-14T09:40");
        ids.put("55C", open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-12-14T10:00"));
        ids.put("40P", open("STO", "QRTV", PUT_EXP, "40", "PUT", "119.35", "2026-12-14T10:01"));
    }

    /** Records of 测试甲 on 12-15 (clock 12-15 12:00). */
    void jiaDay15() {
        setNow("2026-12-15T12:00");
        accountId = JIA;
        withdraw("2000.00", "2026-12-15T10:00");
        ids.put("BTC", closeId("BTC", "ZEXA", EXP, "55", "CALL", "80.65", "2026-12-15T11:00"));
    }

    void close14() {
        sources().cboe("ZEXA", quoted("ZEXA", "50.50", "2026-12-14T16:15", mk(OCC_55C, "1.50")))
                .cboe("QRTV", quoted("QRTV", "40.50", "2026-12-14T16:15", mk(OCC_W40P, "1.20"))).apply();
        close("2026-12-14");
    }

    void close15() {
        sources().cboe("ZEXA", quoted("ZEXA", "49.00", "2026-12-15T16:15"))
                .cboe("QRTV", quoted("QRTV", "39.50", "2026-12-15T16:15", mk(OCC_W40P, "1.60")))
                .cboe(MNOX, quoted(MNOX, "10.50", "2026-12-15T16:15", mk(OCC_W15C, "0.30"))).apply();
        close("2026-12-15");
    }

    /** 12-16; {@code mark40P} null = the 40P is not in the chain (acceptance 8). */
    void close16(String mark40P) {
        ObjectNode qrtv = mark40P == null ? quoted("QRTV", "38.50", "2026-12-16T16:15")
                : quoted("QRTV", "38.50", "2026-12-16T16:15", mk(OCC_W40P, mark40P));
        sources().cboe("ZEXA", quoted("ZEXA", "51.00", "2026-12-16T16:15")).cboe("QRTV", qrtv)
                .cboe(MNOX, quoted(MNOX, "82.00", "2026-12-16T16:15")).apply();
        close("2026-12-16");
    }

    void close18() {
        sources().cboe("ZEXA", quoted("ZEXA", "52.00", "2026-12-18T16:15"))
                .cboe("QRTV", quoted("QRTV", "37.00", "2026-12-18T16:15", mk(OCC_W40P, "3.00")))
                .cboe(MNOX, quoted(MNOX, "83.00", "2026-12-18T16:15")).apply();
        close("2026-12-18");
    }

    /** The 40P assigned on 12-18, entered at 16:30. */
    void assign40P() {
        setNow("2026-12-18T16:30");
        accountId = JIA;
        Resp a = post(ASSIGNMENTS, assignBody("QRTV", PUT_EXP, "40", "PUT", "2026-12-18").toString());
        assertThat(a.status()).as("assignment -> %s", a.body()).isEqualTo(201);
        ids.put("ASG", a.body().get("id").asLong());
    }

    /** 测试甲 through the 12-18 close, the assignment not entered yet. */
    void jiaUnassigned() {
        jiaDay14();
        close14();
        jiaDay15();
        close15();
        close16("2.10");
        close18();
    }

    /** The whole 测试甲; clock 12-18 16:30, API account 甲. */
    void jia() {
        jiaUnassigned();
        assign40P();
    }

    /** Creates 测试乙 (id 2) and its 12-15 records; clock ≥ 12-15 09:40. Restores the API account. */
    void yiDay15() {
        String saved = accountId;
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("1000.00", "2026-12-15T09:40");
        transferInId("QRTV", 10, "380.00", "2026-12-15");
        accountId = saved;
    }

    /** 12-14 records of 测试丙 in {@code account} (existing). */
    void bingDay14(String account) {
        accountId = account;
        depositId("2000.00", "2026-12-14T09:35");
        buyId(MNOX, 100, "1000.00", "2026-12-14T09:40");
        ids.put("15C", open("STO", MNOX, EXP, "15", "CALL", "49.35", "2026-12-14T10:00"));
    }

    /** The 8 : 1 of 12-16 in {@code account}; clock 12-16 10:00. */
    void bingSplit(String account) {
        setNow("2026-12-16T10:00");
        accountId = account;
        ObjectNode b = splitBodyWith("2026-12-16", 8, 1, adj(EXP, "15", "CALL", MNOX1));
        b.put("symbol", MNOX);
        Resp r = post(SPLITS, b.toString());
        assertThat(r.status()).as("8 : 1 MNOX -> %s", r.body()).isEqualTo(201);
        st.put("SPLIT", r.body().get("id").asLong());
    }

    /** 测试丙 as account 1 through the 12-18 close, fraction cash not entered yet; clock 12-18 16:30. */
    void bingUnsettled() {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, BING_NAME);
        bingDay14(JIA);
        close15();
        bingSplit(JIA);
        close16(null);
        close18();
        setNow("2026-12-18T16:30");
    }

    void bingCash() {
        okCash("CASH", st.get("SPLIT"), "41.00", "2026-12-18");
    }

    /** PUT of an option close (FEAT-005): net amount changed, everything else as given. */
    void editClose(long id, String net, String at) {
        ObjectNode n = json.createObjectNode();
        n.put("contracts", 1);
        n.put("netAmount", net);
        n.put("tradedAtLocal", at);
        n.putNull("note");
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + id, n.toString());
        assertThat(r.status()).as("PUT close %d %s -> %s", id, net, r.body()).isEqualTo(200);
    }

    // =========================================================================================== reading

    static JsonNode breakdown(JsonNode h) {
        return h.get("summary").get("breakdown");
    }

    static String rangePnl(JsonNode h) {
        return text(h.get("summary").get("rangePnl"));
    }

    /** "realized change (from -> to) pnl" of {@code stock} / {@code option} / {@code total}. */
    static String row(JsonNode h, String name) {
        JsonNode r = breakdown(h).get(name);
        return r.get("realizedPnl").asText() + " " + r.get("unrealizedPnlChange").asText() + " ("
                + r.get("unrealizedPnlFrom").asText() + " -> " + r.get("unrealizedPnlTo").asText() + ") "
                + r.get("pnl").asText();
    }

    /** "date status total net cum" of {@code from} / {@code to}. */
    static String end(JsonNode h, String name) {
        JsonNode e = breakdown(h).get(name);
        return e.get("date").asText() + " " + e.get("status").asText() + " " + e.get("totalValue").asText() + " "
                + e.get("netInvested").asText() + " " + e.get("cumulativePnl").asText();
    }

    /** "total net cum" of the change column. */
    static String change(JsonNode h) {
        JsonNode c = breakdown(h).get("change");
        return c.get("totalValue").asText() + " " + c.get("netInvested").asText() + " "
                + c.get("cumulativePnl").asText();
    }

    static String pendingFraction(JsonNode h) {
        return text(breakdown(h).get("pendingFraction"));
    }

    /** The three rows and the pending line at once. */
    static void assertRows(JsonNode h, String rangePnl, String stock, String option, String total, String pending) {
        assertThat(rangePnl(h)).as("rangePnl").isEqualTo(rangePnl);
        assertThat(row(h, "stock")).as("股票").isEqualTo(stock);
        assertThat(row(h, "option")).as("期权").isEqualTo(option);
        assertThat(row(h, "total")).as("合计").isEqualTo(total);
        assertThat(pendingFraction(h)).as("待入账零股").isEqualTo(pending);
    }

    // =========================================================================================== invariants

    /**
     * FEAT-064 shape + the breakdown. The FEAT-064 base may or may not list the new field; the breakdown is taken out
     * of the copy it checks only while it does not.
     */
    @Override
    void assertHistoryShape(JsonNode h, String account) {
        ObjectNode old = h.deepCopy();
        assertThat(h.get("summary").has("breakdown")).as("summary.breakdown is always present").isTrue();
        if (!Feat064ValueHistorySystemTestBase.SUMMARY_FIELDS.contains("breakdown")) {
            ((ObjectNode) old.get("summary")).remove("breakdown");
        }
        super.assertHistoryShape(old, account);
        JsonNode s = h.get("summary");
        JsonNode b = s.get("breakdown");
        assertThat(b.isNull()).as("breakdown null iff rangePnl null").isEqualTo(s.get("rangePnl").isNull());
        assertThat(b.isNull()).as("breakdown null iff < 2 valued points")
                .isEqualTo(s.get("valuedCount").asInt() < 2);
        if (!b.isNull()) {
            assertBreakdown(h, b, account);
        }
    }

    private void assertBreakdown(JsonNode h, JsonNode b, String account) {
        JsonNode s = h.get("summary");
        assertThat(fieldNames(b)).containsExactlyInAnyOrderElementsOf(BREAKDOWN_FIELDS);
        assertThat(fieldNames(b.get("change"))).containsExactlyInAnyOrderElementsOf(CHANGE_FIELDS);
        for (String e : List.of("from", "to")) {
            JsonNode end = b.get(e);
            assertThat(fieldNames(end)).containsExactlyInAnyOrderElementsOf(LATEST_FIELDS);
            JsonNode p = point(h, end.get("date").asText());
            for (String f : LATEST_FIELDS) {
                assertThat(end.get(f)).as("%s.%s = the point", e, f).isEqualTo(p.get(f));
            }
            assertThat(end.get("status").asText()).isIn("OK", "ESTIMATED");
        }
        assertThat(b.get("from").get("date")).isEqualTo(s.get("rangePnlFromDate"));
        assertThat(b.get("to").get("date")).isEqualTo(s.get("rangePnlToDate"));
        assertThat(b.get("to")).as("to = latest").isEqualTo(s.get("latest"));
        for (String f : CHANGE_FIELDS) {
            assertMoney(b.get("change").get(f), "change." + f);
            assertThat(amount(b.get("change").get(f))).as("change.%s", f)
                    .isEqualByComparingTo(amount(b.get("to").get(f)).subtract(amount(b.get("from").get(f))));
        }
        assertThat(b.get("change").get("cumulativePnl")).as("累计盈亏的变化 = 区间盈亏").isEqualTo(s.get("rangePnl"));

        BigDecimal pending = BigDecimal.ZERO;
        if (!b.get("pendingFraction").isNull()) {
            assertMoney(b.get("pendingFraction"), "pendingFraction");
            pending = amount(b.get("pendingFraction"));
            assertThat(pending.signum()).as("0 is sent as null").isNotZero();
        }
        assertThat(b.get("unclassified").isNull()).as("no 未归类差额: %s", b).isTrue();
        // FEAT-067: 费用 of from < date <= to, null without any
        BigDecimal fees = BigDecimal.ZERO;
        if (!b.get("accountFees").isNull()) {
            assertMoney(b.get("accountFees"), "accountFees");
            fees = amount(b.get("accountFees"));
            assertThat(fees.signum()).as("费用 is negative; none is sent as null").isNegative();
        }
        assertThat(fees).as("费用 = FEE ledger rows of the range").isEqualByComparingTo(ledgerSum(account, "FEE",
                b.get("from").get("date").asText(), b.get("to").get("date").asText()));
        // FEAT-068: 股息 and 利息 of from < date <= to, null without any
        BigDecimal income = income(b);
        for (String[] t : new String[][] {{"dividends", "DIVIDEND"}, {"interest", "INTEREST"}}) {
            assertThat(b.get(t[0]).isNull() ? BigDecimal.ZERO : amount(b.get(t[0]))).as("%s = ledger rows", t[0])
                    .isEqualByComparingTo(ledgerSum(account, t[1], b.get("from").get("date").asText(),
                            b.get("to").get("date").asText()));
        }

        for (String r : List.of("stock", "option", "total")) {
            JsonNode n = b.get(r);
            assertThat(fieldNames(n)).as(r).containsExactlyInAnyOrderElementsOf(ROW_FIELDS_066);
            ROW_FIELDS_066.forEach(f -> assertMoney(n.get(f), r + "." + f));
            assertThat(amount(n.get("unrealizedPnlChange"))).as("%s 未实现的变化 = 期末 − 期初", r)
                    .isEqualByComparingTo(amount(n.get("unrealizedPnlTo")).subtract(amount(n.get("unrealizedPnlFrom"))));
            if (!r.equals("total")) {
                assertThat(amount(n.get("pnl"))).as("%s 合计 = 已实现 + 未实现的变化", r)
                        .isEqualByComparingTo(amount(n.get("realizedPnl")).add(amount(n.get("unrealizedPnlChange"))));
            }
        }
        for (String f : List.of("realizedPnl", "unrealizedPnlChange", "unrealizedPnlFrom", "unrealizedPnlTo")) {
            assertThat(amount(b.get("total").get(f))).as("total.%s = 股票 + 期权", f)
                    .isEqualByComparingTo(amount(b.get("stock").get(f)).add(amount(b.get("option").get(f))));
        }
        assertThat(b.get("total").get("pnl")).as("合计行 = 区间盈亏").isEqualTo(s.get("rangePnl"));
        assertThat(amount(b.get("total").get("pnl"))).as("合计行 = 各行之和").isEqualByComparingTo(
                amount(b.get("stock").get("pnl")).add(amount(b.get("option").get("pnl"))).add(income).add(fees)
                        .add(pending));

        // independent sources: 盈亏汇总
        String from = b.get("from").get("date").asText();
        String to = b.get("to").get("date").asText();
        JsonNode range = okAs(account, PNL + "?startDate=" + LocalDate.parse(from).plusDays(1) + "&endDate=" + to);
        for (String r : List.of("stock", "option")) {
            assertThat(b.get(r).get("realizedPnl").asText()).as("%s 已实现 = 盈亏汇总 %s 之后 ~ %s", r, from, to)
                    .isEqualTo(range.get(r).get("realizedPnl").asText());
        }
        assertThat(b.get("total").get("realizedPnl").asText()).isEqualTo(range.get("realizedPnlTotal").asText());
        assertThat(b.get("accountFees")).as("费用 = 盈亏汇总 %s 之后 ~ %s", from, to).isEqualTo(range.get("accountFees"));
        for (String f : List.of("dividends", "interest")) {
            assertThat(b.get(f)).as("%s = 盈亏汇总 %s 之后 ~ %s", f, from, to).isEqualTo(range.get(f));
        }
        BigDecimal pendingFrom = pendingCost(account, b.get("from"), b.get("total").get("unrealizedPnlFrom"));
        BigDecimal pendingTo = pendingCost(account, b.get("to"), b.get("total").get("unrealizedPnlTo"));
        assertThat(pending).as("待入账零股 = 期初 − 期末").isEqualByComparingTo(pendingFrom.subtract(pendingTo));
    }

    /** Σ amount of the ledger rows of {@code sourceType} with from < New York date <= to. */
    private BigDecimal ledgerSum(String account, String sourceType, String from, String to) {
        JsonNode ledger = okAs(account, LEDGER + "?size=100");
        assertThat(ledger.get("totalItems").asInt()).as("one page is enough").isLessThanOrEqualTo(100);
        BigDecimal sum = BigDecimal.ZERO;
        for (JsonNode e : ledger.get("items")) {
            LocalDate day = Instant.parse(e.get("occurredAt").asText()).atZone(NY).toLocalDate();
            if (e.get("sourceType").asText().equals(sourceType) && day.isAfter(LocalDate.parse(from))
                    && !day.isAfter(LocalDate.parse(to))) {
                sum = sum.add(amount(e.get("amount")));
            }
        }
        return sum;
    }

    /** 待入账零股成本 at the end of the day = 已实现 up to that date + 未实现 + 股息 + 利息 − 累计费用 − 累计盈亏; never negative. */
    private BigDecimal pendingCost(String account, JsonNode end, JsonNode unrealized) {
        JsonNode upTo = okAs(account, PNL + "?endDate=" + end.get("date").asText());
        BigDecimal fees = upTo.get("accountFees").isNull() ? BigDecimal.ZERO : amount(upTo.get("accountFees"));
        BigDecimal cost = amount(upTo.get("realizedPnlTotal")).add(amount(unrealized)).add(income(upTo)).add(fees)
                .subtract(amount(end.get("cumulativePnl")));
        assertThat(cost.signum()).as("pending fraction cost %s at %s", cost, end).isNotNegative();
        return cost;
    }

    private static void assertMoney(JsonNode n, String what) {
        assertThat(n.isTextual()).as("%s is a string: %s", what, n).isTrue();
        assertThat(n.asText()).as(what).matches("-?\\d+\\.\\d{2}").isNotEqualTo("-0.00");
    }
}
