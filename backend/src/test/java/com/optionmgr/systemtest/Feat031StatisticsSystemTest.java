package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;

/**
 * FEAT-031 统计图表（第一批）, end-to-end over HTTP against the whole application (real port, in-memory H2, profile
 * "test"), only through the REST API of docs/api/FEAT-031.md ({@code GET /api/statistics},
 * {@code GET /api/statistics/expiration-weeks}) plus the existing write / read endpoints used to build the scenario
 * and to cross-check (pnl-summary, closed-trades, option-positions).
 *
 * <p>"Now" = 2026-11-24 10:00 New York (EST) = 2026-11-24T15:00:00Z (requirement scenario S). Tickers are fictional
 * (IXQZ, QRTL, ZVNX). Every test starts from an empty database (only the default account 1 = account A).
 *
 * <p>Scenario S (account A): deposit 50,000.00; T1–T10 as in the requirement. T5 expires worthless (EXP), T6 is a
 * put assignment on 10-16 (buys 100 IXQZ, cost 1,800.00; FEAT-061: option +75.00), T7 is a covered call on those shares
 * assigned on 11-20 (sells 100 IXQZ, stock realized +100.00; option +60.00).
 */
@DisplayName("FEAT-031 统计图表（系统测试）")
class Feat031StatisticsSystemTest extends OptionTradeSystemTestBase {

    static final Instant TUE_1124_1000 = Instant.parse("2026-11-24T15:00:00Z");

    static final String STATS = "/api/statistics";
    static final String WEEKS = "/api/statistics/expiration-weeks";
    static final String CLOSES = "/api/option-trades/closes";
    static final String EXPIRATIONS = "/api/option-trades/expirations";
    static final String ASSIGNMENTS = "/api/option-trades/assignments";
    static final String EXERCISES = "/api/option-trades/exercises";
    static final String SUM = "/api/pnl-summary";
    static final String CLOSED = "/api/closed-trades";
    static final String POSITIONS = "/api/option-positions";

    static final String MONEY = "-?\\d+\\.\\d{2}";
    static final String UNSIGNED_MONEY = "\\d+\\.\\d{2}";
    static final String PERCENT = "\\d+\\.\\d";
    static final String RATIO = "\\d+\\.\\d{2}";
    static final String INTEGER = "-?\\d+";

    /** label → option trade id (T1…T10, plus EXP / ASG records). */
    final Map<String, Long> ids = new LinkedHashMap<>();

    @Override
    Instant now() {
        return TUE_1124_1000;
    }

    @BeforeEach
    void clearIds() {
        ids.clear();
    }

    // ================================================================== write helpers

    long open(String label, String action, int contracts, String symbol, String exp, String strike, String type,
              String net, String at) {
        long id = okTrade(trade(action, contracts, symbol, exp, strike, type, net, at, 100)).get("id").asLong();
        if (label != null) {
            ids.put(label, id);
        }
        return id;
    }

    long close(String label, String action, int contracts, String symbol, String exp, String strike, String type,
               String net, String at) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("action", action);
        n.put("contracts", contracts);
        n.put("netAmount", net);
        n.put("tradedAtLocal", at);
        n.putNull("note");
        Resp r = postRaw(CLOSES, n.toString(), MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("close %s -> %s", n, r.body()).isEqualTo(201);
        long id = r.body().get("id").asLong();
        if (label != null) {
            ids.put(label, id);
        }
        return id;
    }

    long expire(String label, String symbol, String exp, String strike, String type, int contracts) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        Resp r = postRaw(EXPIRATIONS, n.toString(), MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("expire %s -> %s", n, r.body()).isEqualTo(201);
        long id = r.body().get("id").asLong();
        if (label != null) {
            ids.put(label, id);
        }
        return id;
    }

    long assign(String label, String symbol, String exp, String strike, String type, int contracts, String date,
                String fee) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("assignmentDate", date);
        n.put("assignmentFee", fee);
        n.putNull("note");
        Resp r = postRaw(ASSIGNMENTS, n.toString(), MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("assign %s -> %s", n, r.body()).isEqualTo(201);
        long id = r.body().get("id").asLong();
        if (label != null) {
            ids.put(label, id);
        }
        return id;
    }

    long exercise(String symbol, String exp, String strike, String type, int contracts, String date, String fee) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("exerciseDate", date);
        n.put("exerciseFee", fee);
        n.putNull("note");
        Resp r = postRaw(EXERCISES, n.toString(), MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("exercise %s -> %s", n, r.body()).isEqualTo(201);
        return r.body().get("id").asLong();
    }

    void deleteTrade(long id) {
        Resp r = exchange(HttpMethod.DELETE, TRADES + "/" + id, null, MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("DELETE trade %d -> %s", id, r.body()).isEqualTo(204);
    }

    long newAccount(String name) {
        String saved = accountId;
        accountId = null;
        ObjectNode n = json.createObjectNode();
        n.put("name", name);
        Resp r = postRaw("/api/accounts", n.toString(), MediaType.APPLICATION_JSON);
        accountId = saved;
        assertThat(r.status()).as("create account -> %s", r.body()).isEqualTo(201);
        return r.body().get("id").asLong();
    }

    /** Scenario S of the requirement in the current account. */
    void scenarioS() {
        deposit("50000.00", "2026-08-03T10:00");
        open("T1", "STO", 1, "IXQZ", "2026-09-18", "20", "PUT", "120.00", "2026-09-02T10:00");
        close("T2", "BTC", 1, "IXQZ", "2026-09-18", "20", "PUT", "40.00", "2026-09-10T10:00");
        open("T3", "BTO", 2, "QRTL", "2026-10-16", "50", "CALL", "300.00", "2026-09-15T10:00");
        close("T4", "STC", 2, "QRTL", "2026-10-16", "50", "CALL", "180.00", "2026-10-05T10:00");
        open("T5", "STO", 1, "ZVNX", "2026-10-16", "30", "PUT", "90.00", "2026-10-01T10:00");
        open("T6", "STO", 1, "IXQZ", "2026-10-16", "18", "PUT", "75.00", "2026-10-02T10:00");
        expire("T5-EXP", "ZVNX", "2026-10-16", "30", "PUT", 1);
        assign("T6-ASG", "IXQZ", "2026-10-16", "18", "PUT", 1, "2026-10-16", "0.00");
        // T7 is covered by the 100 IXQZ received from T6's assignment (FEAT-039)
        open("T7", "STO", 1, "IXQZ", "2026-11-20", "19", "CALL", "60.00", "2026-11-03T10:00");
        assign("T7-ASG", "IXQZ", "2026-11-20", "19", "CALL", 1, "2026-11-20", "0.00");
        open("T8", "STO", 1, "QRTL", "2026-12-18", "45", "PUT", "150.00", "2026-11-10T10:00");
        open("T9", "STO", 2, "ZVNX", "2027-01-15", "25", "PUT", "200.00", "2026-11-12T10:00");
        open("T10", "BTO", 1, "IXQZ", "2026-12-18", "22", "CALL", "50.00", "2026-11-13T10:00");

        // precondition: the closed-trades page has exactly the 6 rows of the requirement, total +285.00
        JsonNode c = closedAll();
        assertThat(c.get("totalItems").asInt()).as("scenario S: 6 closed rows").isEqualTo(6);
        assertThat(c.get("filteredRealizedPnlTotal").asText()).isEqualTo("285.00");
        List<String> pnls = new ArrayList<>();
        c.get("items").forEach(i -> pnls.add(i.get("type").asText() + " " + i.get("action").asText() + " "
                + i.get("symbol").asText() + " " + i.get("realizedPnl").asText()));
        assertThat(pnls).containsExactlyInAnyOrder("OPTION BTC IXQZ 80.00", "OPTION STC QRTL -120.00",
                "OPTION EXP ZVNX 90.00", "OPTION ASG IXQZ 75.00", "OPTION ASG IXQZ 60.00",
                "STOCK ASSIGN_SELL IXQZ 100.00"); // FEAT-061
    }

    /** Account B of AC 8 in the current account: deposit 10,000.00, STO IXQZ 11-20 15 P 500.00, expired. */
    void scenarioB() {
        deposit("10000.00", "2026-08-03T10:00");
        open(null, "STO", 1, "IXQZ", "2026-11-20", "15", "PUT", "500.00", "2026-11-02T10:00");
        expire(null, "IXQZ", "2026-11-20", "15", "PUT", 1);
    }

    // ================================================================== read helpers

    JsonNode closedAll() {
        Resp r = get(CLOSED + "?page=1&size=100");
        assertThat(r.status()).as("closed-trades -> %s", r.body()).isEqualTo(200);
        return r.body();
    }

    /** GET /api/statistics[?query]; must be 200; full contract shape checked. */
    JsonNode stats(String query) {
        Resp r = get(STATS + (query == null || query.isEmpty() ? "" : "?" + query));
        assertThat(r.status()).as("GET %s?%s -> %s", STATS, query, r.body()).isEqualTo(200);
        assertStatsShape(r.body());
        return r.body();
    }

    /** GET /api/statistics/expiration-weeks; must be 200; shape checked and = option-positions. */
    JsonNode weeks() {
        Resp r = get(WEEKS);
        assertThat(r.status()).as("GET %s -> %s", WEEKS, r.body()).isEqualTo(200);
        assertWeeksShape(r.body());
        assertWeeksMatchPositions(r.body());
        return r.body();
    }

    JsonNode pnlSummary(String query) {
        Resp r = get(SUM + (query == null || query.isEmpty() ? "" : "?" + query));
        assertThat(r.status()).as("GET pnl-summary %s -> %s", query, r.body()).isEqualTo(200);
        return r.body();
    }

    JsonNode positions() {
        Resp r = get(POSITIONS);
        assertThat(r.status()).as("GET positions -> %s", r.body()).isEqualTo(200);
        return r.body();
    }

    /** "month closedCount realizedPnl cumulative" per month. */
    static List<String> realizedMonths(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("monthlyRealized").get("months").forEach(m -> out.add(m.get("month").asText() + " "
                + m.get("closedCount").asInt() + " " + m.get("realizedPnl").asText() + " "
                + m.get("cumulativeRealizedPnl").asText()));
        return out;
    }

    /** "month tradeCount received paid net" per month. */
    static List<String> premiumMonths(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("monthlyPremium").get("months").forEach(m -> out.add(m.get("month").asText() + " "
                + m.get("tradeCount").asInt() + " " + m.get("received").asText() + " " + m.get("paid").asText() + " "
                + m.get("net").asText()));
        return out;
    }

    /** "SYMBOL count pnl | optCount optPnl | stockCount stockPnl" in array order. */
    static List<String> symbols(JsonNode arr) {
        List<String> out = new ArrayList<>();
        arr.forEach(x -> out.add(x.get("symbol").asText() + " " + x.get("closedCount").asInt() + " "
                + x.get("realizedPnl").asText() + " | " + x.get("option").get("closedCount").asInt() + " "
                + x.get("option").get("realizedPnl").asText() + " | " + x.get("stock").get("closedCount").asInt()
                + " " + x.get("stock").get("realizedPnl").asText()));
        return out;
    }

    /** "lower upper count" per bin. */
    static List<String> bins(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("winLoss").get("histogram").get("bins").forEach(b -> out.add(b.get("lower").asText() + " "
                + b.get("upper").asText() + " " + b.get("count").asInt()));
        return out;
    }

    /** "TYPE contracts count percent" for the 4 ending types. */
    static List<String> endings(JsonNode s) {
        List<String> out = new ArrayList<>();
        s.get("endings").get("byType").forEach(e -> out.add(e.get("type").asText() + " " + e.get("contracts").asInt()
                + " " + e.get("count").asInt() + " " + (e.get("percent").isNull() ? "null" : e.get("percent").asText())));
        return out;
    }

    static String text(JsonNode n) {
        return n == null || n.isNull() ? null : n.asText();
    }

    /** "weekStart weekEnd positionCount contracts frozen" per week. */
    static List<String> weekRows(JsonNode w) {
        List<String> out = new ArrayList<>();
        w.get("weeks").forEach(x -> out.add(x.get("weekStart").asText() + " " + x.get("weekEnd").asText() + " "
                + x.get("positionCount").asInt() + " " + x.get("contracts").asInt() + " " + x.get("frozen").asText()));
        return out;
    }

    // ================================================================== contract shape checks

    void assertStatsShape(JsonNode s) {
        for (String f : List.of("range", "startDate", "endDate", "asOfDate", "period", "monthlyRealized",
                "monthlyPremium",
                "bySymbol", "winLoss", "endings")) {
            assertThat(s.has(f)).as("field %s present in %s", f, s).isTrue();
        }
        assertThat(s.get("range").asText()).isIn("LAST_1_MONTH", "LAST_3_MONTHS", "THIS_YEAR", "LAST_12_MONTHS", "ALL",
                "CUSTOM");
        assertThat(s.get("asOfDate").asText()).isEqualTo(LocalDate.parse(s.get("asOfDate").asText()).toString());
        assertThat(s.get("endDate").isTextual()).as("endDate never null").isTrue();
        if (!s.get("startDate").isNull()) {
            assertThat(LocalDate.parse(s.get("startDate").asText()))
                    .isBeforeOrEqualTo(LocalDate.parse(s.get("endDate").asText()));
        } else {
            assertThat(s.get("range").asText()).as("startDate null only without a start: ALL, or CUSTOM with an end only")
                    .isIn("ALL", "CUSTOM");
        }

        // A
        JsonNode a = s.get("monthlyRealized");
        assertThat(a.get("closedCount").isIntegralNumber()).isTrue();
        assertThat(a.get("realizedPnlTotal").isTextual()).isTrue();
        assertThat(a.get("realizedPnlTotal").asText()).matches(MONEY);
        int countSum = 0;
        BigDecimal pnlSum = BigDecimal.ZERO;
        String prevMonth = null;
        for (JsonNode m : a.get("months")) {
            assertThat(m.get("month").asText()).matches("\\d{4}-\\d{2}");
            if (prevMonth != null) {
                assertThat(m.get("month").asText()).as("months ascending, consecutive")
                        .isEqualTo(java.time.YearMonth.parse(prevMonth).plusMonths(1).toString());
            }
            prevMonth = m.get("month").asText();
            assertThat(m.get("realizedPnl").isTextual()).isTrue();
            assertThat(m.get("realizedPnl").asText()).matches(MONEY);
            assertThat(m.get("cumulativeRealizedPnl").asText()).matches(MONEY);
            countSum += m.get("closedCount").asInt();
            pnlSum = pnlSum.add(new BigDecimal(m.get("realizedPnl").asText()));
            assertThat(new BigDecimal(m.get("cumulativeRealizedPnl").asText())).as("cumulative from 0")
                    .isEqualByComparingTo(pnlSum);
        }
        if (a.get("months").size() > 0) {
            assertThat(countSum).isEqualTo(a.get("closedCount").asInt());
            assertThat(pnlSum).isEqualByComparingTo(new BigDecimal(a.get("realizedPnlTotal").asText()));
        }

        // B (same month axis)
        JsonNode b = s.get("monthlyPremium");
        assertThat(b.get("tradeCount").isIntegralNumber()).isTrue();
        assertThat(b.get("received").asText()).matches(UNSIGNED_MONEY);
        assertThat(b.get("paid").asText()).as("paid is non-negative").matches(UNSIGNED_MONEY);
        assertThat(b.get("net").asText()).matches(MONEY);
        assertThat(new BigDecimal(b.get("net").asText())).isEqualByComparingTo(
                new BigDecimal(b.get("received").asText()).subtract(new BigDecimal(b.get("paid").asText())));
        List<String> aMonths = new ArrayList<>();
        a.get("months").forEach(m -> aMonths.add(m.get("month").asText()));
        List<String> bMonths = new ArrayList<>();
        for (JsonNode m : b.get("months")) {
            bMonths.add(m.get("month").asText());
            assertThat(m.get("received").asText()).matches(UNSIGNED_MONEY);
            assertThat(m.get("paid").asText()).matches(UNSIGNED_MONEY);
            assertThat(m.get("net").asText()).matches(MONEY);
            assertThat(new BigDecimal(m.get("net").asText())).isEqualByComparingTo(
                    new BigDecimal(m.get("received").asText()).subtract(new BigDecimal(m.get("paid").asText())));
        }
        assertThat(bMonths).as("A and B share the month axis").isEqualTo(aMonths);

        // C
        int symCount = 0;
        BigDecimal symPnl = BigDecimal.ZERO;
        BigDecimal prev = null;
        String prevSym = null;
        for (JsonNode x : s.get("bySymbol")) {
            assertThat(x.get("realizedPnl").asText()).matches(MONEY);
            assertThat(x.get("option").get("realizedPnl").asText()).matches(MONEY);
            assertThat(x.get("stock").get("realizedPnl").asText()).matches(MONEY);
            assertThat(x.get("closedCount").asInt()).isEqualTo(
                    x.get("option").get("closedCount").asInt() + x.get("stock").get("closedCount").asInt());
            BigDecimal p = new BigDecimal(x.get("realizedPnl").asText());
            assertThat(p).isEqualByComparingTo(new BigDecimal(x.get("option").get("realizedPnl").asText())
                    .add(new BigDecimal(x.get("stock").get("realizedPnl").asText())));
            if (prev != null) {
                assertThat(p.compareTo(prev)).as("sorted by pnl desc").isLessThanOrEqualTo(0);
                if (p.compareTo(prev) == 0) {
                    assertThat(x.get("symbol").asText()).as("tie → symbol asc").isGreaterThan(prevSym);
                }
            }
            prev = p;
            prevSym = x.get("symbol").asText();
            symCount += x.get("closedCount").asInt();
            symPnl = symPnl.add(p);
        }
        assertThat(symCount).as("C counts = A total").isEqualTo(a.get("closedCount").asInt());
        assertThat(symPnl).as("C sum = A total").isEqualByComparingTo(new BigDecimal(a.get("realizedPnlTotal").asText()));

        // D
        JsonNode d = s.get("winLoss");
        int inc = d.get("includedCount").asInt();
        assertThat(inc + d.get("excludedCount").asInt()).as("included + excluded = A count")
                .isEqualTo(a.get("closedCount").asInt());
        assertThat(d.get("winCount").asInt() + d.get("lossCount").asInt() + d.get("breakevenCount").asInt())
                .isEqualTo(inc);
        int exSum = 0;
        List<String> reasons = new ArrayList<>();
        for (JsonNode e : d.get("excluded")) {
            assertThat(e.get("count").asInt()).as("only reasons with count > 0").isPositive();
            reasons.add(e.get("reason").asText());
            exSum += e.get("count").asInt();
        }
        assertThat(exSum).isEqualTo(d.get("excludedCount").asInt());
        List<String> expectedOrder = new ArrayList<>(List.of("ASSIGNMENT", "EXERCISE"));
        expectedOrder.retainAll(reasons);
        assertThat(reasons).as("reasons: ASSIGNMENT, EXERCISE order, no duplicates").isEqualTo(expectedOrder);
        for (String f : List.of("winRatePercent", "averageWin", "averageLoss", "winLossRatio", "largestWin",
                "largestLoss")) {
            assertThat(d.has(f)).as("winLoss.%s present", f).isTrue();
            assertThat(d.get(f).isNull() || d.get(f).isTextual()).as("winLoss.%s string|null", f).isTrue();
        }
        if (!d.get("winRatePercent").isNull()) {
            assertThat(d.get("winRatePercent").asText()).matches(PERCENT);
        }
        if (!d.get("winLossRatio").isNull()) {
            assertThat(d.get("winLossRatio").asText()).matches(RATIO);
        }
        for (String f : List.of("averageWin", "averageLoss", "largestWin", "largestLoss")) {
            if (!d.get(f).isNull()) {
                assertThat(d.get(f).asText()).matches(MONEY);
            }
        }
        JsonNode h = d.get("histogram");
        assertThat(h.has("binWidth")).isTrue();
        if (inc == 0) {
            assertThat(h.get("binWidth").isNull()).isTrue();
            assertThat(h.get("bins")).isEmpty();
        } else {
            assertThat(h.get("binWidth").asText()).matches("\\d+");
            int w = Integer.parseInt(h.get("binWidth").asText());
            assertThat(h.get("bins").size()).as("≤ 10 bins").isBetween(1, 10);
            int binSum = 0;
            Integer prevUpper = null;
            for (JsonNode bin : h.get("bins")) {
                assertThat(bin.get("lower").asText()).matches(INTEGER);
                assertThat(bin.get("upper").asText()).matches(INTEGER);
                int lo = Integer.parseInt(bin.get("lower").asText());
                int up = Integer.parseInt(bin.get("upper").asText());
                assertThat(up - lo).isEqualTo(w);
                if (prevUpper != null) {
                    assertThat(lo).as("bins contiguous").isEqualTo(prevUpper);
                }
                prevUpper = up;
                binSum += bin.get("count").asInt();
            }
            assertThat(binSum).as("bins count = includedCount").isEqualTo(inc);
        }

        // E
        JsonNode e = s.get("endings");
        List<String> types = new ArrayList<>();
        int c = 0;
        int n = 0;
        for (JsonNode t : e.get("byType")) {
            types.add(t.get("type").asText());
            c += t.get("contracts").asInt();
            n += t.get("count").asInt();
            if (e.get("totalContracts").asInt() == 0) {
                assertThat(t.get("percent").isNull()).isTrue();
            } else {
                assertThat(t.get("percent").asText()).matches(PERCENT);
            }
        }
        assertThat(types).containsExactly("CLOSE", "EXPIRE", "ASSIGN", "EXERCISE");
        assertThat(c).isEqualTo(e.get("totalContracts").asInt());
        assertThat(n).isEqualTo(e.get("totalCount").asInt());
    }

    void assertWeeksShape(JsonNode w) {
        for (String f : List.of("asOfDate", "positionCount", "contracts", "frozenTotal", "expiredUnprocessed",
                "weeks")) {
            assertThat(w.has(f)).as("field %s present in %s", f, w).isTrue();
        }
        assertThat(w.get("frozenTotal").asText()).matches(UNSIGNED_MONEY);
        int pc = 0;
        int ct = 0;
        BigDecimal fz = BigDecimal.ZERO;
        JsonNode ex = w.get("expiredUnprocessed");
        if (!ex.isNull()) {
            assertThat(ex.get("positionCount").asInt()).isPositive();
            assertThat(ex.get("frozen").asText()).matches(UNSIGNED_MONEY);
            pc += ex.get("positionCount").asInt();
            ct += ex.get("contracts").asInt();
            fz = fz.add(new BigDecimal(ex.get("frozen").asText()));
        }
        LocalDate prevStart = null;
        LocalDate today = LocalDate.parse(w.get("asOfDate").asText());
        for (JsonNode x : w.get("weeks")) {
            LocalDate start = LocalDate.parse(x.get("weekStart").asText());
            LocalDate end = LocalDate.parse(x.get("weekEnd").asText());
            assertThat(start.getDayOfWeek()).isEqualTo(java.time.DayOfWeek.MONDAY);
            assertThat(end).isEqualTo(start.plusDays(6));
            assertThat(end).as("no week entirely before today").isAfterOrEqualTo(today);
            if (prevStart != null) {
                assertThat(start).isAfter(prevStart);
            }
            prevStart = start;
            assertThat(x.get("positionCount").asInt()).as("only weeks with positions").isPositive();
            assertThat(x.get("frozen").asText()).matches(UNSIGNED_MONEY);
            pc += x.get("positionCount").asInt();
            ct += x.get("contracts").asInt();
            fz = fz.add(new BigDecimal(x.get("frozen").asText()));
        }
        assertThat(pc).isEqualTo(w.get("positionCount").asInt());
        assertThat(ct).isEqualTo(w.get("contracts").asInt());
        assertThat(fz).isEqualByComparingTo(new BigDecimal(w.get("frozenTotal").asText()));
    }

    /** F = 持仓页: asOfDate, positionCount, frozenTotal identical; contracts = Σ position contracts. */
    void assertWeeksMatchPositions(JsonNode w) {
        JsonNode p = positions();
        assertThat(w.get("asOfDate").asText()).isEqualTo(p.get("asOfDate").asText());
        assertThat(w.get("positionCount").asInt()).isEqualTo(p.get("positionCount").asInt());
        assertThat(w.get("frozenTotal").asText()).as("F 合计 = 持仓页冻结合计").isEqualTo(p.get("frozenTotal").asText());
    }

    /** A total / C per symbol = pnl-summary of the same date range (FEAT-008 / 040). */
    void assertMatchesPnlSummary(JsonNode s, String pnlQuery) {
        JsonNode p = pnlSummary(pnlQuery);
        assertThat(s.get("monthlyRealized").get("closedCount").asInt()).as("A count = 盈亏汇总")
                .isEqualTo(p.get("closedCount").asInt());
        assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).as("A total = 盈亏汇总")
                .isEqualTo(p.get("realizedPnlTotal").asText());
        Map<String, String> fromSummary = new LinkedHashMap<>();
        p.get("bySymbol").forEach(x -> fromSummary.put(x.get("symbol").asText(), x.toString()));
        Map<String, String> fromStats = new LinkedHashMap<>();
        s.get("bySymbol").forEach(x -> fromStats.put(x.get("symbol").asText(), x.toString()));
        assertThat(fromStats.keySet()).containsExactlyInAnyOrderElementsOf(fromSummary.keySet());
        for (JsonNode x : p.get("bySymbol")) {
            JsonNode y = null;
            for (JsonNode z : s.get("bySymbol")) {
                if (z.get("symbol").asText().equals(x.get("symbol").asText())) {
                    y = z;
                }
            }
            assertThat(y).isNotNull();
            assertThat(y.get("closedCount").asInt()).isEqualTo(x.get("closedCount").asInt());
            assertThat(y.get("realizedPnl").asText()).isEqualTo(x.get("realizedPnl").asText());
            if (x.has("option")) {
                assertThat(y.get("option").get("closedCount").asInt()).isEqualTo(x.get("option").get("closedCount").asInt());
                assertThat(y.get("option").get("realizedPnl").asText()).isEqualTo(x.get("option").get("realizedPnl").asText());
                assertThat(y.get("stock").get("closedCount").asInt()).isEqualTo(x.get("stock").get("closedCount").asInt());
                assertThat(y.get("stock").get("realizedPnl").asText()).isEqualTo(x.get("stock").get("realizedPnl").asText());
            }
        }
    }

    List<String> details(Resp r) {
        List<String> out = new ArrayList<>();
        r.body().get("details").forEach(d -> out.add(d.get("field").asText() + "=" + d.get("message").asText()));
        return out;
    }

    Resp getAs(String account, String path) {
        String saved = accountId;
        accountId = account;
        try {
            return get(path);
        } finally {
            accountId = saved;
        }
    }

    static final List<String> SCENARIO_S_REALIZED_MONTHS = List.of(
            "2026-09 1 80.00 80.00", "2026-10 3 45.00 125.00", "2026-11 2 160.00 285.00"); // FEAT-061
    static final List<String> SCENARIO_S_PREMIUM_MONTHS = List.of(
            "2026-09 3 120.00 340.00 -220.00", "2026-10 3 345.00 0.00 345.00", "2026-11 4 410.00 50.00 360.00");
    static final List<String> SCENARIO_S_SYMBOLS = List.of(
            "IXQZ 4 315.00 | 3 215.00 | 1 100.00",
            "ZVNX 1 90.00 | 1 90.00 | 0 0.00",
            "QRTL 1 -120.00 | 1 -120.00 | 0 0.00");
    static final List<String> SCENARIO_S_BINS = List.of(
            "-150 -100 1", "-100 -50 0", "-50 0 0", "0 50 0", "50 100 4", "100 150 1"); // FEAT-061: 60, 75, 80, 90 | 100
    static final List<String> SCENARIO_S_ENDINGS = List.of(
            "CLOSE 3 2 50.0", "EXPIRE 1 1 16.7", "ASSIGN 2 2 33.3", "EXERCISE 0 0 0.0");
    static final List<String> SCENARIO_S_WEEKS = List.of(
            "2026-12-14 2026-12-20 2 2 4500.00", "2027-01-11 2027-01-17 1 2 5000.00");

    void assertScenarioSWinLoss(JsonNode s) {
        JsonNode d = s.get("winLoss");
        // FEAT-061 (Q330): the two assignments count (+75.00, +60.00), nothing excluded
        assertThat(d.get("includedCount").asInt()).isEqualTo(6);
        assertThat(d.get("excludedCount").asInt()).isEqualTo(0);
        assertThat(d.get("excluded")).isEmpty();
        assertThat(d.get("winCount").asInt()).isEqualTo(5);
        assertThat(d.get("lossCount").asInt()).isEqualTo(1);
        assertThat(d.get("breakevenCount").asInt()).isEqualTo(0);
        assertThat(text(d.get("winRatePercent"))).isEqualTo("83.3");
        assertThat(text(d.get("averageWin"))).isEqualTo("81.00");
        assertThat(text(d.get("averageLoss"))).isEqualTo("-120.00");
        assertThat(text(d.get("winLossRatio"))).as("81.00 / 120.00 = 0.675 → HALF_UP").isEqualTo("0.68");
        assertThat(text(d.get("largestWin"))).isEqualTo("100.00");
        assertThat(text(d.get("largestLoss"))).isEqualTo("-120.00");
        assertThat(text(d.get("histogram").get("binWidth"))).isEqualTo("50");
        assertThat(bins(s)).containsExactlyElementsOf(SCENARIO_S_BINS);
    }

    // ================================================================== acceptance 1–6 (scenario S, range ALL)

    @Nested
    @DisplayName("验收 1–6：场景 S，范围 = 全部")
    class ScenarioSAll {

        @Test
        @DisplayName("范围回显：range ALL，2026-09-01 ~ 2026-11-24，asOfDate 2026-11-24")
        void rangeEcho() {
            scenarioS();
            JsonNode s = stats("range=ALL");
            assertThat(s.get("range").asText()).isEqualTo("ALL");
            assertThat(s.get("startDate").asText()).isEqualTo("2026-09-01");
            assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
            assertThat(s.get("asOfDate").asText()).isEqualTo("2026-11-24");
        }

        @Test
        @DisplayName("AC1 图 A（FEAT-061）：09 +80（1 笔）、10 +45（3 笔）、11 +160（2 笔）；累计 80 / 125 / 285；总计 285（6 笔）= 盈亏汇总全部")
        void ac1MonthlyRealized() {
            scenarioS();
            JsonNode s = stats("range=ALL");
            assertThat(realizedMonths(s)).containsExactlyElementsOf(SCENARIO_S_REALIZED_MONTHS);
            assertThat(s.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(6);
            assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("285.00");
            assertMatchesPnlSummary(s, "");
            JsonNode p = pnlSummary("");
            assertThat(p.get("closedCount").asInt()).isEqualTo(6);
            assertThat(p.get("realizedPnlTotal").asText()).isEqualTo("285.00");
        }

        @Test
        @DisplayName("AC2 图 B：09 收 120 付 340 净 −220；10 收 345 付 0 净 345；11 收 410 付 50 净 360；合计净 485")
        void ac2MonthlyPremium() {
            scenarioS();
            JsonNode s = stats("range=ALL");
            JsonNode b = s.get("monthlyPremium");
            assertThat(premiumMonths(s)).containsExactlyElementsOf(SCENARIO_S_PREMIUM_MONTHS);
            assertThat(b.get("tradeCount").asInt()).as("EXP / ASG not counted").isEqualTo(10);
            assertThat(b.get("received").asText()).isEqualTo("875.00");
            assertThat(b.get("paid").asText()).isEqualTo("390.00");
            assertThat(b.get("net").asText()).isEqualTo("485.00");
        }

        @Test
        @DisplayName("AC3 图 C（FEAT-061）：IXQZ +315（4 笔，期权 +215 / 股票 +100）、ZVNX +90、QRTL −120；= 盈亏汇总按标的")
        void ac3BySymbol() {
            scenarioS();
            JsonNode s = stats("range=ALL");
            assertThat(symbols(s.get("bySymbol"))).containsExactlyElementsOf(SCENARIO_S_SYMBOLS);
            assertMatchesPnlSummary(s, "");
        }

        @Test
        @DisplayName("AC4 图 D（FEAT-061 / Q330）：计入 6、未计入 0；胜率 83.3；均盈 81；均亏 −120；盈亏比 0.68；最大 100 / −120；直方图组宽 50 共 6 组")
        void ac4WinLoss() {
            scenarioS();
            assertScenarioSWinLoss(stats("range=ALL"));
        }

        @Test
        @DisplayName("AC5 图 E：平仓 3 张（2 笔）50.0、作废 1 张 16.7、指派 2 张 33.3、行权 0 张 0.0；合计 6 张 / 5 笔")
        void ac5Endings() {
            scenarioS();
            JsonNode s = stats("range=ALL");
            assertThat(endings(s)).containsExactlyElementsOf(SCENARIO_S_ENDINGS);
            assertThat(s.get("endings").get("totalContracts").asInt()).isEqualTo(6);
            assertThat(s.get("endings").get("totalCount").asInt()).isEqualTo(5);
        }

        @Test
        @DisplayName("AC6 图 F：12-14~12-20 2 个 / 2 张 / 4,500；01-11~01-17 1 个 / 2 张 / 5,000；合计 9,500 = 持仓页；换范围不变")
        void ac6ExpirationWeeks() {
            scenarioS();
            JsonNode w = weeks();
            assertThat(w.get("asOfDate").asText()).isEqualTo("2026-11-24");
            assertThat(w.get("positionCount").asInt()).isEqualTo(3);
            assertThat(w.get("contracts").asInt()).isEqualTo(4);
            assertThat(w.get("frozenTotal").asText()).isEqualTo("9500.00");
            assertThat(w.get("expiredUnprocessed").isNull()).isTrue();
            assertThat(weekRows(w)).containsExactlyElementsOf(SCENARIO_S_WEEKS);
            assertThat(positions().get("frozenTotal").asText()).isEqualTo("9500.00");

            // F does not depend on the range: requesting /api/statistics with any range changes nothing
            for (String q : List.of("range=ALL", "range=THIS_YEAR", "", "range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31")) {
                stats(q);
                assertThat(weeks()).as("F after %s", q).isEqualTo(w);
            }
        }

        @Test
        @DisplayName("只读：重复请求结果相同，不改现金 / 交易记录")
        void readOnly() {
            scenarioS();
            State before = state();
            JsonNode s1 = stats("range=ALL");
            JsonNode w1 = weeks();
            assertThat(stats("range=ALL")).isEqualTo(s1);
            assertThat(weeks()).isEqualTo(w1);
            assertThat(state()).isEqualTo(before);
        }
    }

    // ================================================================== acceptance 7 (ranges)

    @Nested
    @DisplayName("验收 7：时间范围")
    class Ranges {

        @Test
        @DisplayName("自定义 2026-10-01 ~ 2026-10-31：A 只有 10 月 −30（3 笔）；B 净 345；C ZVNX 90 / IXQZ 0 / QRTL −120；D 计入 2、胜率 50.0、盈亏比 0.75；E 平仓 2 / 作废 1 / 指派 1")
        void custom() {
            scenarioS();
            JsonNode s = stats("range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31");
            assertThat(s.get("range").asText()).isEqualTo("CUSTOM");
            assertThat(s.get("startDate").asText()).isEqualTo("2026-10-01");
            assertThat(s.get("endDate").asText()).isEqualTo("2026-10-31");
            assertThat(s.get("asOfDate").asText()).isEqualTo("2026-11-24");
            assertThat(realizedMonths(s)).containsExactly("2026-10 3 45.00 45.00");
            assertThat(s.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(3);
            assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("45.00");
            assertThat(premiumMonths(s)).containsExactly("2026-10 3 345.00 0.00 345.00");
            assertThat(s.get("monthlyPremium").get("net").asText()).isEqualTo("345.00");
            assertThat(symbols(s.get("bySymbol"))).containsExactly(
                    "ZVNX 1 90.00 | 1 90.00 | 0 0.00",
                    "IXQZ 1 75.00 | 1 75.00 | 0 0.00",
                    "QRTL 1 -120.00 | 1 -120.00 | 0 0.00");
            assertMatchesPnlSummary(s, "startDate=2026-10-01&endDate=2026-10-31");

            JsonNode d = s.get("winLoss");
            // FEAT-061 (Q330): T6's assignment (+75.00) counts
            assertThat(d.get("includedCount").asInt()).isEqualTo(3);
            assertThat(d.get("excludedCount").asInt()).isEqualTo(0);
            assertThat(d.get("excluded")).isEmpty();
            assertThat(d.get("winCount").asInt()).isEqualTo(2);
            assertThat(d.get("lossCount").asInt()).isEqualTo(1);
            assertThat(text(d.get("winRatePercent"))).isEqualTo("66.7");
            assertThat(text(d.get("averageWin"))).isEqualTo("82.50");
            assertThat(text(d.get("averageLoss"))).isEqualTo("-120.00");
            assertThat(text(d.get("winLossRatio"))).isEqualTo("0.69");
            assertThat(text(d.get("largestWin"))).isEqualTo("90.00");
            assertThat(text(d.get("largestLoss"))).isEqualTo("-120.00");
            assertThat(text(d.get("histogram").get("binWidth"))).as("width 20 needs 11 bins → 50").isEqualTo("50");
            assertThat(bins(s)).containsExactly("-150 -100 1", "-100 -50 0", "-50 0 0", "0 50 0", "50 100 2");

            assertThat(endings(s)).containsExactly(
                    "CLOSE 2 1 50.0", "EXPIRE 1 1 25.0", "ASSIGN 1 1 25.0", "EXERCISE 0 0 0.0");
            assertThat(s.get("endings").get("totalContracts").asInt()).isEqualTo(4);
            assertThat(s.get("endings").get("totalCount").asInt()).isEqualTo(3);
        }

        @Test
        @DisplayName("默认 = 近 12 个月：2025-12-01 ~ 2026-11-24，12 个月，2025-12 ~ 2026-08 为 0，累计终值 285；B–E 同全部")
        void defaultLast12Months() {
            scenarioS();
            JsonNode all = stats("range=ALL");
            for (String q : List.of("", "range=LAST_12_MONTHS", "range=")) {
                JsonNode s = stats(q);
                assertThat(s.get("range").asText()).as(q).isEqualTo("LAST_12_MONTHS");
                assertThat(s.get("startDate").asText()).isEqualTo("2025-12-01");
                assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
                assertThat(s.get("asOfDate").asText()).isEqualTo("2026-11-24");
                List<String> expected = new ArrayList<>();
                for (String m : List.of("2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
                        "2026-07", "2026-08")) {
                    expected.add(m + " 0 0.00 0.00");
                }
                expected.addAll(SCENARIO_S_REALIZED_MONTHS);
                assertThat(realizedMonths(s)).as(q).containsExactlyElementsOf(expected);
                assertThat(s.get("monthlyPremium").get("months").size()).isEqualTo(12);
                assertThat(premiumMonths(s).subList(9, 12)).containsExactlyElementsOf(SCENARIO_S_PREMIUM_MONTHS);
                for (String m : premiumMonths(s).subList(0, 9)) {
                    assertThat(m).endsWith(" 0 0.00 0.00 0.00");
                }
                assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("285.00");
                assertThat(s.get("monthlyPremium").get("net").asText()).isEqualTo("485.00");
                assertThat(s.get("bySymbol")).isEqualTo(all.get("bySymbol"));
                assertThat(s.get("winLoss")).isEqualTo(all.get("winLoss"));
                assertThat(s.get("endings")).isEqualTo(all.get("endings"));
                assertMatchesPnlSummary(s, "startDate=2025-12-01&endDate=2026-11-24");
            }
        }

        @Test
        @DisplayName("今年：2026-01-01 ~ 2026-11-24，11 个月，数字同全部")
        void thisYear() {
            scenarioS();
            JsonNode all = stats("range=ALL");
            JsonNode s = stats("range=THIS_YEAR");
            assertThat(s.get("range").asText()).isEqualTo("THIS_YEAR");
            assertThat(s.get("startDate").asText()).isEqualTo("2026-01-01");
            assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
            assertThat(s.get("monthlyRealized").get("months").size()).isEqualTo(11);
            assertThat(s.get("monthlyRealized").get("months").get(0).get("month").asText()).isEqualTo("2026-01");
            assertThat(realizedMonths(s).subList(8, 11)).containsExactlyElementsOf(SCENARIO_S_REALIZED_MONTHS);
            assertThat(s.get("monthlyPremium").get("months").size()).isEqualTo(11);
            assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("285.00");
            assertThat(s.get("bySymbol")).isEqualTo(all.get("bySymbol"));
            assertThat(s.get("winLoss")).isEqualTo(all.get("winLoss"));
            assertThat(s.get("endings")).isEqualTo(all.get("endings"));
        }

        @Test
        @DisplayName("自定义可晚于今天，两端包含：2026-11-20 ~ 2026-12-31 → 11 / 12 两个月，T7 指派当天计入")
        void customInclusiveAndFuture() {
            scenarioS();
            JsonNode s = stats("range=CUSTOM&startDate=2026-11-20&endDate=2026-12-31");
            assertThat(s.get("endDate").asText()).isEqualTo("2026-12-31");
            assertThat(realizedMonths(s)).containsExactly("2026-11 2 160.00 160.00", "2026-12 0 0.00 160.00");
            assertThat(s.get("monthlyPremium").get("tradeCount").asInt()).as("no BTO/STO/BTC/STC on/after 11-20")
                    .isEqualTo(0);
            assertMatchesPnlSummary(s, "startDate=2026-11-20&endDate=2026-12-31");
            // the single day 2026-10-16 (EXP + ASG at 16:00) is inclusive
            JsonNode d = stats("range=CUSTOM&startDate=2026-10-16&endDate=2026-10-16");
            assertThat(realizedMonths(d)).containsExactly("2026-10 2 165.00 165.00"); // EXP +90.00 + ASG +75.00 (FEAT-061)
            assertThat(endings(d)).containsExactly("CLOSE 0 0 0.0", "EXPIRE 1 1 50.0", "ASSIGN 1 1 50.0",
                    "EXERCISE 0 0 0.0");
        }

        @Test
        @DisplayName("开始晚于结束 → 400 VALIDATION_ERROR endDate 开始日期不能晚于结束日期")
        void startAfterEnd() {
            scenarioS();
            Resp r = get(STATS + "?range=CUSTOM&startDate=2026-11-07&endDate=2026-11-06");
            assertErrorShape(r, 400, "VALIDATION_ERROR", STATS);
            assertThat(details(r)).containsExactly("endDate=开始日期不能晚于结束日期");
        }

        @Test
        @DisplayName("参数错误：range 非法 / 小写 → BAD_REQUEST range；日期格式错 / 不存在 → BAD_REQUEST 该字段")
        void badRequests() {
            for (String q : List.of("range=FOO", "range=all", "range=custom")) {
                Resp r = get(STATS + "?" + q);
                assertErrorShape(r, 400, "BAD_REQUEST", STATS);
                assertThat(details(r)).as(q).containsExactly("range=范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM");
            }
            Resp r1 = get(STATS + "?range=CUSTOM&startDate=2026-02-30&endDate=2026-03-01");
            assertErrorShape(r1, 400, "BAD_REQUEST", STATS);
            assertThat(details(r1)).containsExactly("startDate=日期格式不正确（YYYY-MM-DD）");
            Resp r2 = get(STATS + "?range=CUSTOM&startDate=2026-10-01&endDate=2026/10/31");
            assertErrorShape(r2, 400, "BAD_REQUEST", STATS);
            assertThat(details(r2)).containsExactly("endDate=日期格式不正确（YYYY-MM-DD）");
            Resp r3 = get(STATS + "?range=CUSTOM&startDate=abc&endDate=2026-13-01");
            assertErrorShape(r3, 400, "BAD_REQUEST", STATS);
            assertThat(details(r3)).containsExactlyInAnyOrder("startDate=日期格式不正确（YYYY-MM-DD）",
                    "endDate=日期格式不正确（YYYY-MM-DD）");
            // BAD_REQUEST first: a bad date beats "start after end" / missing date
            Resp r4 = get(STATS + "?range=CUSTOM&startDate=2026-02-30");
            assertErrorShape(r4, 400, "BAD_REQUEST", STATS);
        }

        @Test
        @DisplayName("自定义两端都没填 / 非自定义带日期 → VALIDATION_ERROR；只填一端可以（FEAT-069）")
        void validationErrors() {
            JsonNode until = stats("range=CUSTOM&endDate=2026-10-31");
            assertThat(until.get("startDate").isNull()).as("no record yet").isTrue();
            assertThat(until.get("endDate").asText()).isEqualTo("2026-10-31");
            JsonNode since = stats("range=CUSTOM&startDate=2026-10-01");
            assertThat(since.get("startDate").asText()).isEqualTo("2026-10-01");
            assertThat(since.get("endDate")).isEqualTo(since.get("asOfDate"));
            Resp r3 = get(STATS + "?range=CUSTOM");
            assertErrorShape(r3, 400, "VALIDATION_ERROR", STATS);
            assertThat(details(r3)).containsExactly("startDate=自定义范围至少要填开始日期或结束日期");
            for (String q : List.of("range=ALL&startDate=2026-10-01", "startDate=2026-10-01&endDate=2026-10-31",
                    "range=THIS_YEAR&endDate=2026-10-31", "range=LAST_12_MONTHS&startDate=2026-10-01&endDate=2026-10-31")) {
                Resp r = get(STATS + "?" + q);
                assertErrorShape(r, 400, "VALIDATION_ERROR", STATS);
                assertThat(details(r)).as(q).containsExactly("range=只有自定义范围可以指定开始 / 结束日期");
            }
            // empty date params with a preset range are ignored (only non-empty ones are an error)
            assertThat(stats("range=ALL&startDate=&endDate=").get("range").asText()).isEqualTo("ALL");
        }
    }

    // ================================================================== acceptance 8 (accounts)

    @Nested
    @DisplayName("验收 8：账户独立、全部账户、账户错误")
    class Accounts {

        @Test
        @DisplayName("账户 B 的数据不影响账户 A；B：图 A 只有 2026-11 +500（1 笔），图 F 无持仓")
        void independent() {
            scenarioS();
            JsonNode aBefore = stats("range=ALL");
            JsonNode wBefore = weeks();
            JsonNode defaultBefore = stats("");

            long b = newAccount("乙账户");
            accountId = String.valueOf(b);
            scenarioB();

            JsonNode bAll = stats("range=ALL");
            assertThat(bAll.get("startDate").asText()).isEqualTo("2026-11-01");
            assertThat(realizedMonths(bAll)).containsExactly("2026-11 1 500.00 500.00");
            assertThat(symbols(bAll.get("bySymbol"))).containsExactly("IXQZ 1 500.00 | 1 500.00 | 0 0.00");
            assertThat(endings(bAll)).containsExactly("CLOSE 0 0 0.0", "EXPIRE 1 1 100.0", "ASSIGN 0 0 0.0",
                    "EXERCISE 0 0 0.0");
            assertThat(bAll.get("winLoss").get("includedCount").asInt()).isEqualTo(1);
            assertThat(text(bAll.get("winLoss").get("winRatePercent"))).isEqualTo("100.0");
            assertThat(bAll.get("winLoss").get("averageLoss").isNull()).isTrue();
            assertThat(bAll.get("winLoss").get("winLossRatio").isNull()).isTrue();
            assertThat(premiumMonths(bAll)).containsExactly("2026-11 1 500.00 0.00 500.00");
            JsonNode bDefault = stats("");
            List<String> months = realizedMonths(bDefault);
            assertThat(months).hasSize(12);
            assertThat(months.get(11)).isEqualTo("2026-11 1 500.00 500.00");
            for (String m : months.subList(0, 11)) {
                assertThat(m).endsWith(" 0 0.00 0.00");
            }
            assertMatchesPnlSummary(bAll, "");
            JsonNode bw = weeks();
            assertThat(bw.get("positionCount").asInt()).isEqualTo(0);
            assertThat(bw.get("contracts").asInt()).isEqualTo(0);
            assertThat(bw.get("frozenTotal").asText()).isEqualTo("0.00");
            assertThat(bw.get("expiredUnprocessed").isNull()).isTrue();
            assertThat(bw.get("weeks")).isEmpty();

            accountId = "1";
            assertThat(stats("range=ALL")).isEqualTo(aBefore);
            assertThat(stats("")).isEqualTo(defaultBefore);
            assertThat(weeks()).isEqualTo(wBefore);
        }

        @Test
        @DisplayName("X-Account-Id: ALL → 两个接口都 400 ALL_ACCOUNTS_NOT_SUPPORTED（带参数也一样）")
        void allAccountsRejected() {
            scenarioS();
            long b = newAccount("乙账户");
            accountId = String.valueOf(b);
            scenarioB();
            for (String path : List.of(STATS, STATS + "?range=ALL",
                    STATS + "?range=CUSTOM&startDate=2026-10-01&endDate=2026-10-31", WEEKS)) {
                for (String all : List.of("ALL", "all")) {
                    Resp r = getAs(all, path);
                    String bare = path.contains("?") ? path.substring(0, path.indexOf('?')) : path;
                    assertErrorShape(r, 400, "ALL_ACCOUNTS_NOT_SUPPORTED", bare);
                    assertThat(r.body().get("message").asText()).isEqualTo("此接口暂不支持全部账户，请选择一个账户");
                }
            }
        }

        @Test
        @DisplayName("账户错误同 FEAT-033：缺 → ACCOUNT_REQUIRED；非整数 → BAD_REQUEST；不存在 → 404 ACCOUNT_NOT_FOUND")
        void accountErrors() {
            for (String path : List.of(STATS, WEEKS)) {
                assertErrorShape(getAs(null, path), 400, "ACCOUNT_REQUIRED", path);
                assertErrorShape(getAs("abc", path), 400, "BAD_REQUEST", path);
                assertErrorShape(getAs("99", path), 404, "ACCOUNT_NOT_FOUND", path);
            }
        }
    }

    // ================================================================== acceptance 9 (changes)

    @Test
    @DisplayName("验收 9：删除 T5 的到期作废后重新请求（FEAT-061）：A 10 月 −45（2 笔），累计 80 / 35 / 195；D 计入 5、胜率 80.0、均盈 78.75；E 作废 0；F 已过期组 1 / 1 / 3,000，合计 12,500")
    void ac9AfterDeletingExpiration() {
        scenarioS();
        stats("range=ALL");
        weeks();

        deleteTrade(ids.get("T5-EXP"));

        JsonNode s = stats("range=ALL");
        assertThat(realizedMonths(s)).containsExactly(
                "2026-09 1 80.00 80.00", "2026-10 2 -45.00 35.00", "2026-11 2 160.00 195.00");
        assertThat(s.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(5);
        assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("195.00");
        assertMatchesPnlSummary(s, "");
        // B unchanged: EXP is not a premium trade
        assertThat(premiumMonths(s)).containsExactlyElementsOf(SCENARIO_S_PREMIUM_MONTHS);
        assertThat(symbols(s.get("bySymbol"))).containsExactly(
                "IXQZ 4 315.00 | 3 215.00 | 1 100.00",
                "QRTL 1 -120.00 | 1 -120.00 | 0 0.00");

        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(5);
        assertThat(d.get("excludedCount").asInt()).isEqualTo(0);
        assertThat(d.get("winCount").asInt()).isEqualTo(4);
        assertThat(d.get("lossCount").asInt()).isEqualTo(1);
        assertThat(text(d.get("winRatePercent"))).isEqualTo("80.0");
        assertThat(text(d.get("averageWin"))).isEqualTo("78.75");
        assertThat(text(d.get("averageLoss"))).isEqualTo("-120.00");
        assertThat(text(d.get("winLossRatio"))).as("78.75 / 120.00 = 0.65625").isEqualTo("0.66");
        assertThat(bins(s)).containsExactly(
                "-150 -100 1", "-100 -50 0", "-50 0 0", "0 50 0", "50 100 3", "100 150 1");

        assertThat(endings(s)).containsExactly(
                "CLOSE 3 2 60.0", "EXPIRE 0 0 0.0", "ASSIGN 2 2 40.0", "EXERCISE 0 0 0.0");

        JsonNode w = weeks();
        assertThat(w.get("positionCount").asInt()).isEqualTo(4);
        assertThat(w.get("contracts").asInt()).isEqualTo(5);
        assertThat(w.get("frozenTotal").asText()).isEqualTo("12500.00");
        JsonNode ex = w.get("expiredUnprocessed");
        assertThat(ex.isNull()).isFalse();
        assertThat(ex.get("positionCount").asInt()).isEqualTo(1);
        assertThat(ex.get("contracts").asInt()).isEqualTo(1);
        assertThat(ex.get("frozen").asText()).isEqualTo("3000.00");
        assertThat(weekRows(w)).containsExactlyElementsOf(SCENARIO_S_WEEKS);

        // expire it again → back to the scenario S numbers
        expire("T5-EXP2", "ZVNX", "2026-10-16", "30", "PUT", 1);
        JsonNode again = stats("range=ALL");
        assertThat(realizedMonths(again)).containsExactlyElementsOf(SCENARIO_S_REALIZED_MONTHS);
        assertScenarioSWinLoss(again);
        assertThat(endings(again)).containsExactlyElementsOf(SCENARIO_S_ENDINGS);
        assertThat(weeks().get("frozenTotal").asText()).isEqualTo("9500.00");
    }

    @Test
    @DisplayName("修改平仓净额后重新请求即得新值（T2 BTC 40 → 120：09 月 0.00，持平计入分母）")
    void editCloseChangesNumbers() {
        scenarioS();
        ObjectNode n = json.createObjectNode();
        n.put("contracts", 1);
        n.put("netAmount", "120.00");
        n.put("tradedAtLocal", "2026-09-10T10:00");
        n.putNull("note");
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + ids.get("T2"), n.toString(), MediaType.APPLICATION_JSON);
        assertThat(r.status()).as("PUT T2 -> %s", r.body()).isEqualTo(200);

        JsonNode s = stats("range=ALL");
        assertThat(realizedMonths(s)).containsExactly(
                "2026-09 1 0.00 0.00", "2026-10 3 45.00 45.00", "2026-11 2 160.00 205.00");
        assertThat(premiumMonths(s).get(0)).isEqualTo("2026-09 3 120.00 420.00 -300.00");
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(6);
        assertThat(d.get("winCount").asInt()).isEqualTo(4);
        assertThat(d.get("lossCount").asInt()).isEqualTo(1);
        assertThat(d.get("breakevenCount").asInt()).isEqualTo(1);
        assertThat(text(d.get("winRatePercent"))).as("4 / 6, breakeven in denominator").isEqualTo("66.7");
        assertThat(text(d.get("averageWin"))).isEqualTo("81.25");
        // breakeven 0.00 falls into [0, width)
        assertThat(bins(s)).contains("0 50 1");
        assertMatchesPnlSummary(s, "");
    }

    // ================================================================== acceptance 10 (empty)

    @Test
    @DisplayName("验收 10：新账户只有入金 → A–E 空（12 个 0 月份）、D 计入 0 其余 null、E percent null；F 无持仓；ALL 范围 startDate null、months []")
    void ac10Empty() {
        deposit("50000.00", "2026-08-03T10:00");
        JsonNode s = stats("");
        assertThat(s.get("range").asText()).isEqualTo("LAST_12_MONTHS");
        assertThat(s.get("startDate").asText()).isEqualTo("2025-12-01");
        assertThat(s.get("endDate").asText()).isEqualTo("2026-11-24");
        assertThat(s.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(0);
        assertThat(s.get("monthlyRealized").get("realizedPnlTotal").asText()).isEqualTo("0.00");
        assertThat(realizedMonths(s)).hasSize(12).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00"));
        JsonNode b = s.get("monthlyPremium");
        assertThat(b.get("tradeCount").asInt()).isEqualTo(0);
        assertThat(List.of(b.get("received").asText(), b.get("paid").asText(), b.get("net").asText()))
                .containsExactly("0.00", "0.00", "0.00");
        assertThat(premiumMonths(s)).hasSize(12).allSatisfy(m -> assertThat(m).endsWith(" 0 0.00 0.00 0.00"));
        assertThat(s.get("bySymbol")).isEmpty();
        JsonNode d = s.get("winLoss");
        assertThat(d.get("includedCount").asInt()).isEqualTo(0);
        assertThat(d.get("excludedCount").asInt()).isEqualTo(0);
        assertThat(d.get("excluded")).isEmpty();
        assertThat(List.of(d.get("winCount").asInt(), d.get("lossCount").asInt(), d.get("breakevenCount").asInt()))
                .containsExactly(0, 0, 0);
        for (String f : List.of("winRatePercent", "averageWin", "averageLoss", "winLossRatio", "largestWin",
                "largestLoss")) {
            assertThat(d.get(f).isNull()).as("winLoss.%s null", f).isTrue();
        }
        assertThat(d.get("histogram").get("binWidth").isNull()).isTrue();
        assertThat(d.get("histogram").get("bins")).isEmpty();
        assertThat(endings(s)).containsExactly("CLOSE 0 0 null", "EXPIRE 0 0 null", "ASSIGN 0 0 null",
                "EXERCISE 0 0 null");
        assertThat(s.get("endings").get("totalContracts").asInt()).isEqualTo(0);

        JsonNode all = stats("range=ALL");
        assertThat(all.get("startDate").isNull()).isTrue();
        assertThat(all.get("endDate").asText()).isEqualTo("2026-11-24");
        assertThat(all.get("monthlyRealized").get("months")).isEmpty();
        assertThat(all.get("monthlyPremium").get("months")).isEmpty();

        JsonNode w = weeks();
        assertThat(w.get("asOfDate").asText()).isEqualTo("2026-11-24");
        assertThat(w.get("positionCount").asInt()).isEqualTo(0);
        assertThat(w.get("contracts").asInt()).isEqualTo(0);
        assertThat(w.get("frozenTotal").asText()).isEqualTo("0.00");
        assertThat(w.get("expiredUnprocessed").isNull()).isTrue();
        assertThat(w.get("weeks")).isEmpty();
    }

    // ================================================================== boundaries

    @Nested
    @DisplayName("边界情况")
    class Boundaries {

        @Test
        @DisplayName("深夜平仓跨月：美东 10-31 23:30（= UTC 11-01）归 10 月；净权利金按成交时间同样归 10 月")
        void lateNightCrossMonth() {
            deposit("50000.00", "2026-08-03T10:00");
            open(null, "STO", 1, "QRTL", "2026-12-18", "40", "PUT", "100.00", "2026-10-30T10:00");
            close(null, "BTC", 1, "QRTL", "2026-12-18", "40", "PUT", "30.00", "2026-10-31T23:30");
            JsonNode s = stats("range=ALL");
            assertThat(s.get("startDate").asText()).isEqualTo("2026-10-01");
            assertThat(realizedMonths(s)).containsExactly("2026-10 1 70.00 70.00", "2026-11 0 0.00 70.00");
            assertThat(premiumMonths(s)).containsExactly("2026-10 2 100.00 30.00 70.00", "2026-11 0 0.00 0.00 0.00");
            JsonNode oct = stats("range=CUSTOM&startDate=2026-10-31&endDate=2026-10-31");
            assertThat(oct.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(1);
            JsonNode nov = stats("range=CUSTOM&startDate=2026-11-01&endDate=2026-11-01");
            assertThat(nov.get("monthlyRealized").get("closedCount").asInt()).isEqualTo(0);
            assertThat(nov.get("monthlyPremium").get("tradeCount").asInt()).isEqualTo(0);
        }

        @Test
        @DisplayName("一笔平仓覆盖多个开仓批次：已平仓页一行 = 1 笔（D 计入 1）；E 张数 3、笔数 1")
        void closeCoversSeveralLots() {
            deposit("50000.00", "2026-08-03T10:00");
            open(null, "STO", 1, "ZVNX", "2026-12-18", "20", "PUT", "100.00", "2026-11-02T10:00");
            open(null, "STO", 2, "ZVNX", "2026-12-18", "20", "PUT", "180.00", "2026-11-03T10:00");
            close(null, "BTC", 3, "ZVNX", "2026-12-18", "20", "PUT", "60.00", "2026-11-05T10:00");
            JsonNode s = stats("range=ALL");
            assertThat(realizedMonths(s)).containsExactly("2026-11 1 220.00 220.00");
            assertThat(s.get("winLoss").get("includedCount").asInt()).isEqualTo(1);
            assertThat(text(s.get("winLoss").get("largestWin"))).isEqualTo("220.00");
            assertThat(endings(s)).containsExactly("CLOSE 3 1 100.0", "EXPIRE 0 0 0.0", "ASSIGN 0 0 0.0",
                    "EXERCISE 0 0 0.0");
            assertThat(s.get("monthlyPremium").get("tradeCount").asInt()).isEqualTo(3);
            assertThat(s.get("monthlyPremium").get("net").asText()).isEqualTo("220.00");
        }

        @Test
        @DisplayName("多头期权作废：已实现 = −开仓净额，D 亏损、E 作废；B 只算 BTO 付出")
        void longExpiredWorthless() {
            deposit("50000.00", "2026-08-03T10:00");
            open(null, "BTO", 1, "QRTL", "2026-11-20", "60", "CALL", "45.00", "2026-11-02T10:00");
            expire(null, "QRTL", "2026-11-20", "60", "CALL", 1);
            JsonNode s = stats("range=ALL");
            assertThat(realizedMonths(s)).containsExactly("2026-11 1 -45.00 -45.00");
            JsonNode d = s.get("winLoss");
            assertThat(d.get("lossCount").asInt()).isEqualTo(1);
            assertThat(text(d.get("winRatePercent"))).isEqualTo("0.0");
            assertThat(d.get("averageWin").isNull()).isTrue();
            assertThat(text(d.get("averageLoss"))).isEqualTo("-45.00");
            assertThat(d.get("winLossRatio").isNull()).isTrue();
            assertThat(d.get("largestWin").isNull()).isTrue();
            assertThat(text(d.get("largestLoss"))).isEqualTo("-45.00");
            assertThat(text(d.get("histogram").get("binWidth"))).isEqualTo("10");
            assertThat(bins(s)).containsExactly("-50 -40 1");
            assertThat(endings(s)).containsExactly("CLOSE 0 0 0.0", "EXPIRE 1 1 100.0", "ASSIGN 0 0 0.0",
                    "EXERCISE 0 0 0.0");
            assertThat(premiumMonths(s)).containsExactly("2026-11 1 0.00 45.00 -45.00");
        }

        @Test
        @DisplayName("行权（FEAT-061 / Q330）：EXR 期权行 −50.00 进图 A，也进 D（负场，未计入 0）；E 行权 1 张 100.0")
        void exerciseExcludedFromWinLoss() {
            deposit("50000.00", "2026-08-03T10:00");
            open(null, "BTO", 1, "QRTL", "2026-11-20", "10", "CALL", "50.00", "2026-11-02T10:00");
            exercise("QRTL", "2026-11-20", "10", "CALL", 1, "2026-11-20", "0.00");
            JsonNode s = stats("range=ALL");
            assertThat(realizedMonths(s)).containsExactly("2026-11 1 -50.00 -50.00");
            JsonNode d = s.get("winLoss");
            assertThat(d.get("includedCount").asInt()).isEqualTo(1);
            assertThat(d.get("excludedCount").asInt()).isEqualTo(0);
            assertThat(d.get("excluded")).isEmpty();
            assertThat(d.get("lossCount").asInt()).isEqualTo(1);
            assertThat(text(d.get("winRatePercent"))).isEqualTo("0.0");
            assertThat(text(d.get("largestLoss"))).isEqualTo("-50.00");
            assertThat(bins(s)).containsExactly("-50 -40 1");
            assertThat(endings(s)).containsExactly("CLOSE 0 0 0.0", "EXPIRE 0 0 0.0", "ASSIGN 0 0 0.0",
                    "EXERCISE 1 1 100.0");
            assertThat(symbols(s.get("bySymbol"))).containsExactly("QRTL 1 -50.00 | 1 -50.00 | 0 0.00");
            assertThat(premiumMonths(s)).as("EXR not a premium trade").containsExactly("2026-11 1 0.00 50.00 -50.00");
        }

        @Test
        @DisplayName("图 C 盈亏相同按标的字母序；直方图组宽随范围选 1-2-5 序列最小值")
        void tieOrderAndBinWidth() {
            deposit("50000.00", "2026-08-03T10:00");
            open(null, "STO", 1, "ZVNX", "2026-12-18", "20", "PUT", "100.00", "2026-11-02T10:00");
            close(null, "BTC", 1, "ZVNX", "2026-12-18", "20", "PUT", "60.00", "2026-11-03T10:00");
            open(null, "STO", 1, "IXQZ", "2026-12-18", "20", "PUT", "100.00", "2026-11-02T10:00");
            close(null, "BTC", 1, "IXQZ", "2026-12-18", "20", "PUT", "60.00", "2026-11-03T10:00");
            JsonNode s = stats("range=ALL");
            assertThat(symbols(s.get("bySymbol"))).containsExactly("IXQZ 1 40.00 | 1 40.00 | 0 0.00",
                    "ZVNX 1 40.00 | 1 40.00 | 0 0.00");
            assertThat(text(s.get("winLoss").get("histogram").get("binWidth"))).isEqualTo("10");
            assertThat(bins(s)).containsExactly("40 50 2");
            // add a loss of −950.00 → range −950 … 40: width 100 gives ⌊40/100⌋ − ⌊−950/100⌋ + 1 = 0 + 10 + 1 = 11 > 10 → 200
            open(null, "BTO", 1, "QRTL", "2026-12-18", "50", "CALL", "1000.00", "2026-11-04T10:00");
            close(null, "STC", 1, "QRTL", "2026-12-18", "50", "CALL", "50.00", "2026-11-05T10:00");
            JsonNode t = stats("range=ALL");
            assertThat(text(t.get("winLoss").get("histogram").get("binWidth"))).isEqualTo("200");
            assertThat(bins(t)).containsExactly("-1000 -800 1", "-800 -600 0", "-600 -400 0", "-400 -200 0",
                    "-200 0 0", "0 200 2");
        }

        @Test
        @DisplayName("图 F：今天到期在本周组；本周早些天已过期在已过期组；周末到期按该日所在周；只有多头的周冻结 0.00")
        void weekGrouping() {
            deposit("50000.00", "2026-08-03T10:00");
            // expires today (Tue 11-24) → week 11-23 ~ 11-29
            open(null, "STO", 1, "QRTL", "2026-11-24", "10", "PUT", "20.00", "2026-11-10T10:00");
            // expired Mon 11-23 (this week, before today) → expired group
            open(null, "STO", 1, "ZVNX", "2026-11-23", "10", "PUT", "20.00", "2026-11-10T10:00");
            // long call only, Fri 12-04 → week 11-30 ~ 12-06, frozen 0.00
            open(null, "BTO", 3, "IXQZ", "2026-12-04", "30", "CALL", "60.00", "2026-11-10T10:00");
            // stored expiration on Sat 2026-12-12 (entered before FEAT-009) → week 12-07 ~ 12-13
            long sat = open(null, "STO", 1, "IXQZ", "2026-12-11", "8", "PUT", "20.00", "2026-11-10T10:00");
            moveExpiration(sat, "2026-12-12");

            JsonNode w = weeks();
            assertThat(w.get("asOfDate").asText()).isEqualTo("2026-11-24");
            assertThat(w.get("positionCount").asInt()).isEqualTo(4);
            assertThat(w.get("contracts").asInt()).isEqualTo(6);
            assertThat(w.get("frozenTotal").asText()).isEqualTo("2800.00");
            JsonNode ex = w.get("expiredUnprocessed");
            assertThat(ex.get("positionCount").asInt()).isEqualTo(1);
            assertThat(ex.get("contracts").asInt()).isEqualTo(1);
            assertThat(ex.get("frozen").asText()).isEqualTo("1000.00");
            assertThat(weekRows(w)).containsExactly(
                    "2026-11-23 2026-11-29 1 1 1000.00",
                    "2026-11-30 2026-12-06 1 3 0.00",
                    "2026-12-07 2026-12-13 1 1 800.00");
            // expired-unprocessed positions have not ended: not in E
            assertThat(stats("range=ALL").get("endings").get("totalContracts").asInt()).isEqualTo(0);
        }
    }
}
