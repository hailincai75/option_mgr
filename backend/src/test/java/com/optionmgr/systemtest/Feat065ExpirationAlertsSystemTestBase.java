package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-065 到期 / 指派提醒 (requirement
 * docs/requirements/FEAT-065-expiration-assignment-alerts.md, contract docs/api/FEAT-065.md, decisions Q354–Q358).
 *
 * <p>Reuses the FEAT-062 / 028 / 035 / 016 QA bases (profiles {@code test} + {@code e2e}, random port — never 8080,
 * in-memory H2, fake CBOE (source {@code CBOE}), settable clock, reset before / after every test). The clock is always
 * fixed; nothing depends on the real day.
 *
 * <p>Requirement scenario D (fictional tickers, multiplier 100, EST), clock 2026-12-28 (Mon) 11:05 New York, calendar
 * with the 2026-12-24 13:00 early close, ZEXA 48.00 and QRTV 33.00 both quoted 12-28 10:45:
 * <pre>
 *  甲 (1) deposit 30,000.00, 100 ZEXA
 *    N1 short 1 ZEXA 12-31 50P     N2 short 1 ZEXA 12-31 48.5C   N3 short 2 QRTV 2027-01-04 30P
 *    N4 long  1 QRTV 12-31 32C     N5 short 1 ZEXA 2027-01-05 47P
 *    N6 short 1 IXQZ 12-24 20P (expired)                          N8 short 1 QRTV 2027-01-15 35P
 *  乙 (2) deposit 10,000.00
 *    N7 short 1 ZEXA 12-28 45P
 * </pre>
 * {@link #alerts} checks every response against the contract: field sets, null rules, counts, the arithmetic of
 * 价内 / 价外, every "原样显示" label rebuilt from the structured fields, and the shared fields and the number of near
 * rows against {@code GET /api/option-positions} and {@code GET /api/dashboard}. Expected business results in the
 * tests are literals from the requirement / contract tables or worked out by hand.
 */
abstract class Feat065ExpirationAlertsSystemTestBase extends Feat062SplitOptionSystemTestBase {

    static final String ALERT_PATH = "/api/expiration-alerts";
    static final String JIA = "1";
    static final String YI = "2";
    static final String NOW_D = "2026-12-28T11:05";
    static final String Q_D = "2026-12-28T10:45";
    static final String D31 = "2026-12-31";
    static final String JAN15 = "2027-01-15";

    static final List<String> TOP_FIELDS = List.of("asOf", "asOfLocal", "asOfDate", "attentionCount", "upcomingCount",
            "totalCount", "attention", "upcoming", "unjudged");
    static final List<String> UNJUDGED_FIELDS = List.of("total", "noQuoteCount", "quoteStaleCount", "cashPendingCount",
            "label");
    static final List<String> COVERAGE_FIELDS = List.of("coveredShares", "uncoveredContracts", "uncoveredShares",
            "availableShares", "uncoveredShortfallAt", "uncoveredShortfallAtLocal", "uncoveredShortfallHeldShares");
    /** Fields that must be identical to the row of GET /api/option-positions. */
    static final List<String> SAME_AS_POSITION = List.of("accountId", "accountName", "symbol", "expirationDate",
            "strike", "optionType", "contractLabel", "direction", "contracts", "multiplier", "dte",
            "daysPastExpiration", "remainingTradingDays", "adjusted", "adjustmentLabel", "deliverableSymbol",
            "deliverableSharesPerContract", "deliverableCashPerContract", "deliverableCashPending",
            "expiresOnAdhocClosure", "adhocClosureEventName");
    static final List<String> OWN_ROW_FIELDS = List.of("group", "far", "reasons", "phase", "statusLabel",
            "expiryFilter", "moneyness", "moneynessLabel", "difference", "differencePercent", "differenceBasis",
            "nearStrike", "quote", "settlement", "earlyCloseTime", "tags");
    static final List<String> ALERT_QUOTE_FIELDS = List.of("symbol", "price", "source", "quoteTime", "quoteTimeLocal",
            "stale", "label");
    static final List<String> SETTLEMENT_FIELDS = List.of("type", "stockSide", "cashToPay", "shares", "label", "note");

    static final String NO_QUOTE_LABEL = "没有标的报价，无法判断价内 / 价外";
    static final String AUTO_EXERCISE = "到期时价内通常会被自动行权";

    // =========================================================================================== scenario D

    /** Data of scenario D without quotes; clock at {@code now}, API account 甲. */
    void scenarioData(String now) {
        setNow(now);
        fetchCalendar(finnhubCalendar());
        renameAccount(JIA, "甲");
        accountId = JIA;
        depositId("30000.00", "2026-12-01T10:00");
        transferInId("ZEXA", 100, "4500.00", "2026-12-01");
        n("N1", "STO", 1, "ZEXA", D31, "50", "PUT");
        n("N2", "STO", 1, "ZEXA", D31, "48.5", "CALL");
        n("N3", "STO", 2, "QRTV", "2027-01-04", "30", "PUT");
        n("N4", "BTO", 1, "QRTV", D31, "32", "CALL");
        n("N5", "STO", 1, "ZEXA", "2027-01-05", "47", "PUT");
        n("N6", "STO", 1, "IXQZ", "2026-12-24", "20", "PUT");
        n("N8", "STO", 1, "QRTV", JAN15, "35", "PUT");
        assertThat(createAccount("乙")).isEqualTo(YI);
        accountId = YI;
        depositId("10000.00", "2026-12-01T10:00");
        n("N7", "STO", 1, "ZEXA", "2026-12-28", "45", "PUT");
        accountId = JIA;
    }

    /** Scenario D with these prices, quoted 12-28 10:45; clock 11:05. */
    void scenarioD(String zexa, String qrtv) {
        scenarioData(NOW_D);
        quotes(NOW_D, Q_D, "ZEXA", zexa, "QRTV", qrtv);
    }

    void scenarioD() {
        scenarioD("48.00", "33.00");
    }

    /** One 100,000.00 account 甲 with the calendar loaded and nothing else; clock at {@code now}. */
    void plainAccount(String now) {
        setNow(now);
        fetchCalendar(finnhubCalendar());
        renameAccount(JIA, "甲");
        accountId = JIA;
        depositId("100000.00", "2026-12-01T10:00");
    }

    /** Opens {@code contracts} (net 100.00, traded 2026-12-21 10:00) in the API account and remembers the label. */
    void n(String label, String action, int contracts, String symbol, String exp, String strike, String type) {
        ObjectNode body = trade(action, contracts, symbol, exp, strike, type, "100.00", "2026-12-21T10:00");
        Resp r = post(TRADES, body.toString());
        assertThat(r.status()).as("open %s %s -> %s", label, body, r.body()).isEqualTo(201);
        ids.put(label, r.body().get("id").asLong());
        names.put(r.body().get("contractLabel").asText(), label);
    }

    /** contractLabel → short name (N1 …). */
    final java.util.Map<String, String> names = new java.util.LinkedHashMap<>();

    String nameOf(JsonNode row) {
        return names.getOrDefault(row.get("contractLabel").asText(), row.get("contractLabel").asText());
    }

    /**
     * 立即刷新 at {@code now} with only these (symbol, price) pairs available, last traded at {@code quoteAt}
     * (yyyy-MM-ddTHH:mm[:ss], New York). Two calls in one test must be at least 60 s apart (refresh cooldown).
     */
    void quotes(String now, String quoteAt, String... symbolPrice) {
        setNow(now);
        String at = quoteAt.replace('T', ' ') + (quoteAt.length() == 16 ? ":00" : "");
        Sources s = sources();
        for (int i = 0; i < symbolPrice.length; i += 2) {
            s.cboe(symbolPrice[i], ok(cboeBody(symbolPrice[i], symbolPrice[i + 1], at, List.of())));
        }
        s.apply();
        JsonNode r = refresh();
        assertThat(r.get("performed").asBoolean()).as("refresh at %s: %s", now, r).isTrue();
    }

    /**
     * 丙 (3) of AC 8: 200 ZEXA and short ZEXA 12-31 5C, 01-15 5C, 01-15 5P (+ 12-31 5P when {@code nearPut}), then
     * 8 : 1 on 2026-12-07 → 25 ZEXA and ZEXA1 with 12 ZEXA per contract, cash undetermined. API account 丙.
     */
    String scenarioBing(boolean nearPut) {
        setNow(NOW_D);
        fetchCalendar(finnhubCalendar());
        String c = createAccount("丙");
        accountId = c;
        depositId("5000.00", "2026-10-01T10:00");
        transferInId("ZEXA", 200, "2000.00", "2026-10-01");
        open("STO", "ZEXA", D31, "5", "CALL", "20.00", "2026-11-25T10:00");
        open("STO", "ZEXA", JAN15, "5", "CALL", "20.00", "2026-11-25T10:01");
        open("STO", "ZEXA", JAN15, "5", "PUT", "20.00", "2026-11-25T10:02");
        List<ObjectNode> adj = new ArrayList<>(List.of(adj(D31, "5", "CALL", NEW), adj(JAN15, "5", "CALL", NEW),
                adj(JAN15, "5", "PUT", NEW)));
        if (nearPut) {
            open("STO", "ZEXA", D31, "5", "PUT", "20.00", "2026-11-25T10:03");
            adj.add(adj(D31, "5", "PUT", NEW));
        }
        okSplitWith("SPLIT", EFF, 8, 1, adj.toArray(ObjectNode[]::new));
        names.put("ZEXA1 2026-12-31 5 C", "X1");
        names.put("ZEXA1 2027-01-15 5 C", "X2");
        names.put("ZEXA1 2027-01-15 5 P", "X3");
        names.put("ZEXA1 2026-12-31 5 P", "X4");
        return c;
    }

    void deliverableCash(String exp, String type, String cash) {
        Resp r = putDeliverableCash(cashReq(NEW, exp, "5", type, cash));
        assertThat(r.status()).as("deliverable cash -> %s", r.body()).isEqualTo(200);
    }

    void expire(String symbol, String exp, String strike, String type, String label) {
        Resp r = expireResp(symbol, exp, strike, type);
        assertThat(r.status()).as("expire %s -> %s", label, r.body()).isEqualTo(201);
        ids.put(label, r.body().get("id").asLong());
    }

    void deleteTrade(String label) {
        Resp r = exchange(HttpMethod.DELETE, TRADES + "/" + ids.get(label), null);
        assertThat(r.status()).as("delete %s -> %s", label, r.body()).isIn(200, 204);
    }

    // =========================================================================================== reading

    /** GET the alerts of {@code account} (id or ALL); the whole contract shape is asserted. */
    JsonNode alerts(String account) {
        JsonNode a = okAs(account, ALERT_PATH);
        assertShape(a, account);
        return a;
    }

    /** "N6 N2 N1 N8 | N4 N3 | 0/0/0" = 需关注 | 7 天内到期 | 未判断 没有报价/已过期/现金未定. */
    String board(String account) {
        return board(alerts(account));
    }

    String board(JsonNode a) {
        JsonNode u = a.get("unjudged");
        return keys(a.get("attention")) + " | " + keys(a.get("upcoming")) + " | " + u.get("noQuoteCount").asInt() + "/"
                + u.get("quoteStaleCount").asInt() + "/" + u.get("cashPendingCount").asInt();
    }

    private String keys(JsonNode rows) {
        List<String> out = new ArrayList<>();
        rows.forEach(r -> out.add(nameOf(r)));
        return out.isEmpty() ? "-" : String.join(" ", out);
    }

    static List<JsonNode> allRows(JsonNode a) {
        List<JsonNode> out = new ArrayList<>();
        a.get("attention").forEach(out::add);
        a.get("upcoming").forEach(out::add);
        return out;
    }

    JsonNode row(JsonNode a, String name) {
        return allRows(a).stream().filter(r -> nameOf(r).equals(name)).findFirst()
                .orElseThrow(() -> new AssertionError("no row " + name + " in " + board(a)));
    }

    JsonNode row(String account, String name) {
        return row(alerts(account), name);
    }

    /** "statusLabel; moneynessLabel; quote; settlement; note; [tags]; [reason codes]" (null = "null"). */
    static String line(JsonNode r) {
        JsonNode s = r.get("settlement");
        return r.get("statusLabel").asText() + "; " + text(r.get("moneynessLabel")) + "; "
                + (r.get("quote").isNull() ? null : r.get("quote").get("label").asText()) + "; "
                + (s.isNull() ? null : s.get("label").asText()) + "; " + (s.isNull() ? null : text(s.get("note")))
                + "; " + values(r.get("tags"), "label") + "; " + values(r.get("reasons"), "code");
    }

    static List<String> values(JsonNode array, String field) {
        List<String> out = new ArrayList<>();
        array.forEach(x -> out.add(x.get(field).asText()));
        return out;
    }

    static String unjudgedLabel(JsonNode a) {
        return text(a.get("unjudged").get("label"));
    }

    /** Clock to {@code now}; is the quote of {@code name} (account 甲) marked 报价已过期? */
    boolean staleAt(String now, String name) {
        setNow(now);
        return row(JIA, name).get("quote").get("stale").asBoolean();
    }

    // =========================================================================================== contract shape

    void assertShape(JsonNode a, String account) {
        assertThat(fieldNames(a)).containsExactlyInAnyOrderElementsOf(TOP_FIELDS);
        LocalDateTime local = LocalDateTime.ofInstant(Instant.parse(a.get("asOf").asText()), NY);
        assertThat(LocalDateTime.parse(a.get("asOfLocal").asText())).isEqualTo(local.withNano(0));
        assertThat(a.get("asOfDate").asText()).isEqualTo(local.toLocalDate().toString());
        int att = a.get("attention").size();
        int up = a.get("upcoming").size();
        assertThat(a.get("attentionCount").asInt()).isEqualTo(att);
        assertThat(a.get("upcomingCount").asInt()).isEqualTo(up);
        assertThat(a.get("totalCount").asInt()).isEqualTo(att + up);
        assertUnjudged(a.get("unjudged"));

        JsonNode positions = okAs(account, OPTION_POSITIONS).get("positions");
        int near = 0;
        for (String group : List.of("attention", "upcoming")) {
            List<String> order = new ArrayList<>();
            for (JsonNode r : a.get(group)) {
                assertRow(r, group.equals("attention") ? "ATTENTION" : "UPCOMING", local);
                assertSameAsPosition(r, positions);
                near += r.get("far").asBoolean() ? 0 : 1;
                order.add(r.get("expirationDate").asText() + " " + r.get("symbol").asText() + " "
                        + "%012.4f".formatted(d(r.get("strike").asText())) + " " + r.get("optionType").asText() + " "
                        + "%06d".formatted(r.get("accountId").asLong()));
            }
            assertThat(order).as("Q35 order, then account, in %s", group).isSorted().doesNotHaveDuplicates();
        }
        JsonNode p = okAs(account, DASHBOARD).get("positions");
        assertThat(near).as("rows with DTE <= 7 = the two counts of the home page (unchanged)").isEqualTo(
                p.get("expiringWithin7DaysCount").asInt() + p.get("expiredUnprocessedCount").asInt());
    }

    private static void assertUnjudged(JsonNode u) {
        assertThat(fieldNames(u)).containsExactlyInAnyOrderElementsOf(UNJUDGED_FIELDS);
        int q = u.get("noQuoteCount").asInt();
        int s = u.get("quoteStaleCount").asInt();
        int c = u.get("cashPendingCount").asInt();
        assertThat(u.get("total").asInt()).isEqualTo(q + s + c);
        if (q + s + c == 0) {
            assertThat(u.get("label").isNull()).as("no line for 0: %s", u).isTrue();
            return;
        }
        List<String> parts = new ArrayList<>();
        if (q > 0) {
            parts.add("没有报价 " + q + " 个");
        }
        if (s > 0) {
            parts.add("报价已过期 " + s + " 个");
        }
        if (c > 0) {
            parts.add("交割现金未定 " + c + " 个");
        }
        assertThat(u.get("label").asText()).isEqualTo(
                "另有 " + (q + s + c) + " 个较远到期的空头未判断价内 / 价外：" + String.join("、", parts));
    }

    private static void assertSameAsPosition(JsonNode r, JsonNode positions) {
        JsonNode match = null;
        for (JsonNode p : positions) {
            if (p.get("accountId").equals(r.get("accountId"))
                    && p.get("contractLabel").equals(r.get("contractLabel"))) {
                match = p;
            }
        }
        assertThat(match).as("open position of alert row %s", r.get("contractLabel")).isNotNull();
        for (String f : SAME_AS_POSITION) {
            assertThat(r.get(f)).as("%s of %s = position row", f, r.get("contractLabel")).isEqualTo(match.get(f));
        }
        boolean coverage = r.get("dte").asLong() >= 0 && shortSide(r) && r.get("optionType").asText().equals("CALL");
        for (String f : COVERAGE_FIELDS) {
            if (coverage) {
                assertThat(r.get(f)).as("%s of %s = position row", f, r.get("contractLabel")).isEqualTo(match.get(f));
            } else {
                assertThat(r.get(f).isNull()).as("%s only for open short calls: %s", f, r).isTrue();
            }
        }
    }

    static boolean shortSide(JsonNode r) {
        return r.get("direction").asText().equals("SHORT");
    }

    private static void assertRow(JsonNode r, String group, LocalDateTime now) {
        List<String> fields = new ArrayList<>(SAME_AS_POSITION);
        fields.addAll(COVERAGE_FIELDS);
        fields.addAll(OWN_ROW_FIELDS);
        assertThat(fieldNames(r)).containsExactlyInAnyOrderElementsOf(fields);
        String what = r.get("contractLabel").asText();
        long dte = r.get("dte").asLong();
        assertThat(r.get("group").asText()).isEqualTo(group);
        assertThat(r.get("far").asBoolean()).as("far = DTE > 7: %s", what).isEqualTo(dte > 7);
        assertThat(r.get("daysPastExpiration").asLong()).isEqualTo(Math.max(0, -dte));
        assertStatus(r, dte, now);
        if (dte < 0) {
            for (String f : List.of("moneyness", "moneynessLabel", "difference", "differencePercent",
                    "differenceBasis", "quote", "settlement", "remainingTradingDays", "earlyCloseTime")) {
                assertThat(r.get(f).isNull()).as("%s null on an expired row: %s", f, what).isTrue();
            }
            assertThat(r.get("nearStrike").asBoolean()).isFalse();
        } else {
            assertMoneyness(r, what);
            assertSettlement(r, what);
        }
        assertTagsAndReasons(r, dte, what);
        assertThat(r.get("reasons").isEmpty()).as("reasons empty iff 7 天内到期: %s", what)
                .isEqualTo(group.equals("UPCOMING"));
        // rule 11: facts only
        assertThat(r.toString()).doesNotContain("安全", "无风险", "建议", "应该");
    }

    private static void assertStatus(JsonNode r, long dte, LocalDateTime now) {
        String expected;
        if (dte > 0) {
            expected = "UPCOMING; " + dte + " 天后到期（" + r.get("remainingTradingDays").asInt() + " 个交易日）; "
                    + (dte <= 7 ? "7" : null);
        } else if (dte < 0) {
            expected = "EXPIRED; 已过期 " + -dte + " 天，待处理; expired";
        } else {
            int minutes = now.getHour() * 60 + now.getMinute();
            expected = (minutes < 16 * 60 ? "TODAY; 今天到期"
                    : minutes < 17 * 60 + 30 ? "TODAY_PENDING; 到期待确认" : "TODAY_EXPIRABLE; 今天到期，待处理")
                    + "; today";
            assertThat(r.get("remainingTradingDays").asInt()).isZero();
        }
        assertThat(r.get("phase").asText() + "; " + r.get("statusLabel").asText() + "; "
                + text(r.get("expiryFilter"))).isEqualTo(expected);
    }

    /** Recomputes 价内 / 价外 from quote, strike and deliverable (rules 2, 3 and 9). */
    private static void assertMoneyness(JsonNode r, String what) {
        JsonNode q = r.get("quote");
        if (q.isNull()) {
            for (String f : List.of("moneyness", "difference", "differencePercent", "differenceBasis")) {
                assertThat(r.get(f).isNull()).as("%s null without a quote: %s", f, what).isTrue();
            }
            assertThat(r.get("moneynessLabel").asText()).isEqualTo(NO_QUOTE_LABEL);
            assertThat(r.get("nearStrike").asBoolean()).isFalse();
            return;
        }
        assertThat(fieldNames(q)).containsExactlyInAnyOrderElementsOf(ALERT_QUOTE_FIELDS);
        assertThat(q.get("symbol")).as("quote symbol = deliverable").isEqualTo(r.get("deliverableSymbol"));
        assertThat(q.get("price").isTextual()).isTrue();
        LocalDateTime at = LocalDateTime.ofInstant(Instant.parse(q.get("quoteTime").asText()), NY);
        assertThat(LocalDateTime.parse(q.get("quoteTimeLocal").asText())).isEqualTo(at.withNano(0));
        assertThat(q.get("label").asText()).isEqualTo(q.get("symbol").asText() + " " + grouped(q.get("price").asText())
                + "（" + (q.get("source").asText().equals("MANUAL") ? "手动，" : "")
                + at.format(DateTimeFormatter.ofPattern("MM-dd HH:mm")) + "）");

        boolean adjusted = r.get("adjusted").asBoolean();
        BigDecimal value = d(q.get("price").asText());
        BigDecimal base = d(r.get("strike").asText());
        if (adjusted) {
            BigDecimal cash = r.get("deliverableCashPerContract").isNull() ? BigDecimal.ZERO
                    : d(r.get("deliverableCashPerContract").asText());
            value = value.multiply(BigDecimal.valueOf(r.get("deliverableSharesPerContract").asLong())).add(cash);
            base = base.multiply(BigDecimal.valueOf(r.get("multiplier").asLong()));
        }
        BigDecimal diff = r.get("optionType").asText().equals("CALL") ? value.subtract(base) : base.subtract(value);
        String m = diff.signum() > 0 ? "ITM" : diff.signum() == 0 ? "ATM" : "OTM";
        assertThat(r.get("moneyness").asText()).as("moneyness of %s", what).isEqualTo(m);
        assertThat(r.get("differenceBasis").asText()).isEqualTo(adjusted ? "PER_CONTRACT" : "PER_SHARE");
        assertThat(r.get("difference").isTextual()).isTrue();
        assertThat(r.get("difference").asText()).matches("\\d+\\.\\d{2,}");
        assertThat(d(r.get("difference").asText())).as("difference of %s", what).isEqualByComparingTo(diff.abs());
        BigDecimal pct = diff.abs().multiply(BigDecimal.valueOf(100)).divide(base, 2, RoundingMode.HALF_UP);
        assertThat(r.get("differencePercent").asText()).isEqualTo(pct.toPlainString());
        boolean near = diff.signum() <= 0
                && diff.abs().multiply(BigDecimal.valueOf(100)).compareTo(base.multiply(BigDecimal.valueOf(5))) <= 0;
        assertThat(r.get("nearStrike").asBoolean()).as("nearStrike of %s", what).isEqualTo(near);
        if (!m.equals("ATM")) {
            assertThat(r.get("moneynessLabel").asText()).isEqualTo((adjusted ? "每张" : "")
                    + (m.equals("ITM") ? "价内 " : "价外 ") + grouped(r.get("difference").asText()) + "（" + pct + "%）");
        } else {
            assertThat(r.get("moneynessLabel").asText()).contains("平值");
        }
    }

    private static void assertSettlement(JsonNode r, String what) {
        JsonNode s = r.get("settlement");
        assertThat(fieldNames(s)).containsExactlyInAnyOrderElementsOf(SETTLEMENT_FIELDS);
        boolean isShort = shortSide(r);
        boolean buy = isShort == r.get("optionType").asText().equals("PUT");
        long n = r.get("contracts").asLong();
        assertThat(s.get("type").asText()).isEqualTo(isShort ? "ASSIGNMENT" : "EXERCISE");
        assertThat(s.get("stockSide").asText()).isEqualTo(buy ? "BUY" : "DELIVER");
        long shares = n * r.get("deliverableSharesPerContract").asLong();
        assertThat(s.get("shares").asLong()).as("shares of %s", what).isEqualTo(shares);
        String label = isShort ? "若被指派：" : "若行权：";
        if (buy) {
            BigDecimal cash = d(r.get("strike").asText()).multiply(BigDecimal.valueOf(r.get("multiplier").asLong() * n))
                    .setScale(2, RoundingMode.HALF_UP);
            assertThat(s.get("cashToPay").asText()).as("cash of %s", what).isEqualTo(cash.toPlainString());
            label += "付 " + grouped(cash.toPlainString()) + "，买入 " + shares + " 股";
        } else {
            assertThat(s.get("cashToPay").isNull()).isTrue();
            label += "交出 " + shares + " 股";
        }
        assertThat(s.get("label").asText()).isEqualTo(label);
        assertThat(text(s.get("note"))).isEqualTo(
                !isShort && "ITM".equals(text(r.get("moneyness"))) ? AUTO_EXERCISE : null);
    }

    private static void assertTagsAndReasons(JsonNode r, long dte, String what) {
        boolean stale = !r.get("quote").isNull() && r.get("quote").get("stale").asBoolean();
        boolean near = r.get("nearStrike").asBoolean();
        boolean pending = r.get("deliverableCashPending").asBoolean();
        List<String> tags = new ArrayList<>();
        if (!r.get("earlyCloseTime").isNull()) {
            assertThat(dte).as("earlyCloseTime only today").isZero();
            tags.add("EARLY_CLOSE 今天 " + r.get("earlyCloseTime").asText() + " 提前收盘");
        }
        addIf(tags, r.get("expiresOnAdhocClosure").asBoolean(), "ADHOC_CLOSURE 临时休市");
        addIf(tags, near, "NEAR_STRIKE 接近行权价");
        addIf(tags, stale, "QUOTE_STALE 报价已过期");
        addIf(tags, r.get("adjusted").asBoolean() && !r.get("moneyness").isNull(), "DELIVERABLE 按交割物");
        addIf(tags, pending && dte >= 0, "DELIVERABLE_CASH_PENDING 交割现金未定");
        assertThat(codeLabels(r.get("tags"))).as("tags of %s", what).isEqualTo(tags);

        boolean isShort = shortSide(r);
        boolean nearShort = isShort && dte <= 7;
        List<String> reasons = new ArrayList<>();
        if (dte < 0) {
            reasons.add("EXPIRED 已过期未处理");
        } else {
            addIf(reasons, dte == 0, "EXPIRES_TODAY 今天到期");
            addIf(reasons, isShort && "ITM".equals(text(r.get("moneyness"))), "IN_THE_MONEY 价内");
            addIf(reasons, nearShort && near, "NEAR_STRIKE 接近行权价");
            addIf(reasons, nearShort && r.get("quote").isNull(), "NO_QUOTE 没有标的报价");
            addIf(reasons, nearShort && stale, "QUOTE_STALE 报价已过期");
            addIf(reasons, nearShort && pending, "DELIVERABLE_CASH_PENDING 交割现金未定");
        }
        assertThat(codeLabels(r.get("reasons"))).as("reasons of %s", what).isEqualTo(reasons);
        if (dte > 7) {
            assertThat(isShort).as("no far long rows").isTrue();
            assertThat(reasons).as("far rows only when 价内: %s", what).containsExactly("IN_THE_MONEY 价内");
        }
    }

    private static void addIf(List<String> list, boolean condition, String value) {
        if (condition) {
            list.add(value);
        }
    }

    private static List<String> codeLabels(JsonNode array) {
        List<String> out = new ArrayList<>();
        for (JsonNode x : array) {
            assertThat(fieldNames(x)).containsExactlyInAnyOrder("code", "label");
            out.add(x.get("code").asText() + " " + x.get("label").asText());
        }
        return out;
    }

    /** "5000.00" → "5,000.00"; decimals untouched. */
    static String grouped(String plain) {
        int dot = plain.indexOf('.');
        String whole = dot < 0 ? plain : plain.substring(0, dot);
        return "%,d".formatted(Long.parseLong(whole)) + (dot < 0 ? "" : plain.substring(dot));
    }
}
