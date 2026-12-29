package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-064 账户总值历史曲线 (requirement
 * docs/requirements/FEAT-064-account-value-history.md, contract docs/api/FEAT-064.md, decisions Q343–Q349).
 *
 * <p>Reuses the FEAT-062 / 028 / 035 / 016 QA bases (profiles {@code test} + {@code e2e}, random port — never 8080,
 * in-memory H2, fake quote sources, settable clock, reset before / after every test). "16:20 记录" = {@code tick} at
 * 16:20; "应用启动 / 定时补记" = {@code catch-up}; "应用没运行" = the clock moves without either call.
 *
 * <p>Requirement scenario V (fictional ticker ZEXA, multiplier 100; December = EST):
 * <pre>
 *  测试甲 (account 1)  12-14 deposit 20,000.00; 转入 100 ZEXA cost 4,800.00; 10:00 STO 1 ZEXA 2027-01-15 55C 149.35;
 *                      12-16 11:00 deposit 5,000.00
 *  测试乙 (account 2)  12-14 deposit 3,000.00
 *  closes (16:20)      12-14 50.00 / 1.50   12-15 51.00 / 1.80   12-16 49.00 / 1.00
 * </pre>
 * Fake CBOE options are quoted mark ± 0.05, so the mid price is the mark of the table. Expected amounts are literals
 * from the requirement or worked out by hand in the comments.
 */
abstract class Feat064ValueHistorySystemTestBase extends Feat062SplitOptionSystemTestBase {

    static final String HISTORY = "/api/account-value-history";
    static final String CATCH_UP = "/api/test-support/market-data/catch-up";
    static final String JIA = "1";
    static final String YI = "2";
    static final String JIA_NAME = "测试甲";
    static final String YI_NAME = "测试乙";

    static final String OCC_55C = "ZEXA270115C00055000";
    static final String L_55C = "ZEXA 2027-01-15 55C";
    static final String OCC_40P = "QRTV270115P00040000";
    static final String L_40P = "QRTV 2027-01-15 40P";
    static final String NO_RECORD = "当天没有收盘记录";

    /** date status total cash stock option netInvested cumulativePnl — the requirement table of 测试甲. */
    static final String V14 = "2026-12-14 OK 24999.35 20149.35 5000.00 -150.00 24800.00 199.35";
    static final String V15 = "2026-12-15 OK 25069.35 20149.35 5100.00 -180.00 24800.00 269.35";
    static final String V16 = "2026-12-16 OK 29949.35 25149.35 4900.00 -100.00 29800.00 149.35";

    static final List<String> BODY_FIELDS = List.of("asOfDate", "range", "startDate", "endDate", "period",
            "firstValuedDate", "lastValuedDate", "summary", "points");
    static final List<String> SUMMARY_FIELDS = List.of("valuedCount", "estimatedCount", "gapCount", "latest",
            "rangePnl", "rangePnlFromDate", "rangePnlToDate", "breakdown");
    static final List<String> LATEST_FIELDS = List.of("date", "status", "totalValue", "netInvested", "cumulativePnl");
    static final List<String> POINT_FIELDS = List.of("date", "status", "totalValue", "cash", "stockMarketValue",
            "optionMarketValue", "netInvested", "cumulativePnl", "reasons");
    static final List<String> REASON_FIELDS = List.of("code", "accountId", "accountName", "holding", "priceDate",
            "message");
    static final List<String> HOLDING_FIELDS = List.of("type", "symbol", "expirationDate", "strike", "optionType",
            "label");

    // =========================================================================================== scenario V

    /** Scenario V up to and including the 12-14 close; clock 2026-12-14 16:20, API account 甲. */
    void scenarioDay1() {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, JIA_NAME);
        accountId = JIA;
        depositId("20000.00", "2026-12-14T09:35");
        transferInId("ZEXA", 100, "4800.00", "2026-12-14");
        ids.put("55C", open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-12-14T10:00"));
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("3000.00", "2026-12-14T09:40");
        accountId = JIA;
        zexaClose("2026-12-14", "50.00", "1.50");
    }

    /** Whole scenario V; clock 2026-12-16 16:20, API account 甲. */
    void scenarioV() {
        scenarioDay1();
        zexaClose("2026-12-15", "51.00", "1.80");
        setNow("2026-12-16T11:05");
        depositId("5000.00", "2026-12-16T11:00");
        zexaClose("2026-12-16", "49.00", "1.00");
    }

    // =========================================================================================== quotes

    /** A chain entry quoted mark ± 0.05. */
    ObjectNode mk(String occ, String mark) {
        return option(occ, "bid", d(mark).subtract(d("0.05")).toPlainString(),
                "ask", d(mark).add(d("0.05")).toPlainString());
    }

    /** Successful CBOE body of {@code symbol}; quote time = the New York local {@code at} "yyyy-MM-ddTHH:mm". */
    ObjectNode quoted(String symbol, String price, String at, ObjectNode... options) {
        return ok(cboeBody(symbol, price, at.replace('T', ' ') + ":00", List.of(options)));
    }

    /** ZEXA {@code price}, 55C {@code mark} (null = not in the chain), quote time {@code at}. */
    ObjectNode zexaQuoted(String price, String mark, String at) {
        return mark == null ? quoted("ZEXA", price, at) : quoted("ZEXA", price, at, mk(OCC_55C, mark));
    }

    void zexaSource(String price, String mark, String at) {
        sources().cboe("ZEXA", zexaQuoted(price, mark, at)).apply();
    }

    /** The 16:20 run of {@code date} with the sources set before. */
    void close(String date) {
        tickAt(date + "T16:20", "CLOSE");
    }

    /** Sources (ZEXA only, quoted 16:15 of the day) + the 16:20 run. */
    void zexaClose(String date, String price, String mark) {
        zexaSource(price, mark, date + "T16:15");
        close(date);
    }

    /** {@code POST catch-up} at the current clock, contract shape asserted. */
    JsonNode catchUp() {
        Resp r = noAccount(() -> post(CATCH_UP, null));
        assertThat(r.status()).as("POST %s -> %s", CATCH_UP, r.body()).isEqualTo(200);
        JsonNode b = r.body();
        assertThat(fieldNames(b)).containsExactlyInAnyOrder("ran", "date", "skipReason", "results", "status");
        assertStatusShape(b.get("status"));
        assertResultsShape(b.get("results"));
        if (b.get("ran").asBoolean()) {
            assertThat(b.get("skipReason").isNull()).isTrue();
        } else {
            assertThat(b.get("results")).isEmpty();
            assertThat(b.get("skipReason").asText()).isIn("OUTSIDE_WINDOW", "NOTHING_MISSING");
            assertThat(b.get("date").isNull()).as("date null iff outside the window: %s", b)
                    .isEqualTo(b.get("skipReason").asText().equals("OUTSIDE_WINDOW"));
        }
        return b;
    }

    /** Clock to {@code at}, catch-up, "ran date skipReason". */
    String catchUpAt(String at) {
        setNow(at);
        JsonNode b = catchUp();
        return b.get("ran").asBoolean() + " " + text(b.get("date")) + " " + text(b.get("skipReason"));
    }

    static String ran(String date) {
        return "true " + date + " null";
    }

    static final String OUTSIDE = "false null OUTSIDE_WINDOW";

    static String nothingMissing(String date) {
        return "false " + date + " NOTHING_MISSING";
    }

    // =========================================================================================== history

    /** GET the history of {@code account} (or ALL) with {@code query} ("" or "?…"); shape and invariants asserted. */
    JsonNode history(String account, String query) {
        JsonNode h = okAs(account, HISTORY + query);
        assertHistoryShape(h, account);
        return h;
    }

    JsonNode history(String account) {
        return history(account, "");
    }

    static String custom(String start, String end) {
        return "?range=CUSTOM&startDate=" + start + "&endDate=" + end;
    }

    /** "date status total cash stock option net cum". */
    static String line(JsonNode p) {
        return p.get("date").asText() + " " + p.get("status").asText() + " " + text(p.get("totalValue")) + " "
                + text(p.get("cash")) + " " + text(p.get("stockMarketValue")) + " " + text(p.get("optionMarketValue"))
                + " " + text(p.get("netInvested")) + " " + text(p.get("cumulativePnl"));
    }

    static List<String> lines(JsonNode h) {
        List<String> out = new ArrayList<>();
        h.get("points").forEach(p -> out.add(line(p)));
        return out;
    }

    static List<String> dates(JsonNode h) {
        List<String> out = new ArrayList<>();
        h.get("points").forEach(p -> out.add(p.get("date").asText()));
        return out;
    }

    static JsonNode point(JsonNode h, String date) {
        for (JsonNode p : h.get("points")) {
            if (p.get("date").asText().equals(date)) {
                return p;
            }
        }
        throw new AssertionError("no point " + date + " in " + h);
    }

    String lineAt(String account, String date) {
        return line(point(history(account), date));
    }

    /** "code accountId accountName priceDate: message" per reason. */
    static List<String> reasons(JsonNode p) {
        List<String> out = new ArrayList<>();
        p.get("reasons").forEach(r -> out.add(r.get("code").asText() + " " + r.get("accountId").asLong() + " "
                + r.get("accountName").asText() + " " + text(r.get("priceDate")) + ": " + r.get("message").asText()));
        return out;
    }

    List<String> reasonsAt(String account, String date) {
        return reasons(point(history(account), date));
    }

    /** "valued/estimated/gap rangePnl from to". */
    static String summary(JsonNode h) {
        JsonNode s = h.get("summary");
        return s.get("valuedCount").asInt() + "/" + s.get("estimatedCount").asInt() + "/" + s.get("gapCount").asInt()
                + " " + text(s.get("rangePnl")) + " " + text(s.get("rangePnlFromDate")) + " "
                + text(s.get("rangePnlToDate"));
    }

    private static void money(JsonNode n, String what) {
        assertThat(n.isTextual()).as("%s is a string: %s", what, n).isTrue();
        assertThat(n.asText()).as(what).matches("-?\\d+\\.\\d{2}");
    }

    static BigDecimal amount(JsonNode n) {
        return new BigDecimal(n.asText());
    }

    /** Field sets, money format, status ↔ null rules, order, and the sums the contract defines. */
    void assertHistoryShape(JsonNode h, String account) {
        assertThat(fieldNames(h)).containsExactlyInAnyOrderElementsOf(BODY_FIELDS);
        for (String f : List.of("asOfDate", "range", "startDate", "endDate")) { // FEAT-069: the same dates again
            assertThat(h.get("period").get(f)).as("period.%s", f).isEqualTo(h.get(f));
        }
        JsonNode s = h.get("summary");
        assertThat(fieldNames(s)).containsExactlyInAnyOrderElementsOf(SUMMARY_FIELDS);
        assertThat(dates(h)).as("dates ascending, unique").isSorted().doesNotHaveDuplicates();
        List<JsonNode> valued = new ArrayList<>();
        int estimated = 0;
        int gaps = 0;
        for (JsonNode p : h.get("points")) {
            assertThat(fieldNames(p)).containsExactlyInAnyOrderElementsOf(POINT_FIELDS);
            money(p.get("cash"), "cash");
            money(p.get("netInvested"), "netInvested");
            String status = p.get("status").asText();
            assertThat(status).isIn("OK", "ESTIMATED", "GAP");
            if (status.equals("GAP")) {
                gaps++;
                for (String f : List.of("totalValue", "stockMarketValue", "optionMarketValue", "cumulativePnl")) {
                    assertThat(p.get(f).isNull()).as("%s null on a gap: %s", f, p).isTrue();
                }
            } else {
                valued.add(p);
                estimated += status.equals("ESTIMATED") ? 1 : 0;
                for (String f : List.of("totalValue", "stockMarketValue", "optionMarketValue", "cumulativePnl")) {
                    money(p.get(f), f);
                }
                assertThat(amount(p.get("totalValue"))).as("total = cash + stock + option: %s", p).isEqualByComparingTo(
                        amount(p.get("cash")).add(amount(p.get("stockMarketValue"))).add(amount(p.get("optionMarketValue"))));
                assertThat(amount(p.get("cumulativePnl"))).as("cum = total − net: %s", p)
                        .isEqualByComparingTo(amount(p.get("totalValue")).subtract(amount(p.get("netInvested"))));
            }
            assertThat(p.get("reasons").isEmpty()).as("reasons empty iff OK: %s", p).isEqualTo(status.equals("OK"));
            for (JsonNode r : p.get("reasons")) {
                assertReasonShape(r, p, account);
            }
        }
        assertThat(s.get("valuedCount").asInt()).isEqualTo(valued.size());
        assertThat(s.get("estimatedCount").asInt()).isEqualTo(estimated);
        assertThat(s.get("gapCount").asInt()).isEqualTo(gaps);
        if (valued.isEmpty()) {
            assertThat(s.get("latest").isNull()).isTrue();
        } else {
            JsonNode last = valued.get(valued.size() - 1);
            assertThat(fieldNames(s.get("latest"))).containsExactlyInAnyOrderElementsOf(LATEST_FIELDS);
            for (String f : LATEST_FIELDS) {
                assertThat(s.get("latest").get(f)).as("latest.%s = last valued point", f).isEqualTo(last.get(f));
            }
        }
        if (valued.size() < 2) {
            assertThat(summary(h)).endsWith("null null null");
        } else {
            money(s.get("rangePnl"), "rangePnl");
            JsonNode first = valued.get(0);
            JsonNode last = valued.get(valued.size() - 1);
            assertThat(amount(s.get("rangePnl"))).isEqualByComparingTo(
                    amount(last.get("cumulativePnl")).subtract(amount(first.get("cumulativePnl"))));
            assertThat(s.get("rangePnlFromDate")).isEqualTo(first.get("date"));
            assertThat(s.get("rangePnlToDate")).isEqualTo(last.get("date"));
        }
    }

    private void assertReasonShape(JsonNode r, JsonNode p, String account) {
        assertThat(fieldNames(r)).containsExactlyInAnyOrderElementsOf(REASON_FIELDS);
        assertThat(r.get("accountId").isIntegralNumber()).isTrue();
        if (!account.equals(ALL)) {
            assertThat(r.get("accountId").asText()).isEqualTo(account);
        }
        String code = r.get("code").asText();
        if (p.get("status").asText().equals("ESTIMATED")) {
            assertThat(code).isEqualTo("ESTIMATED_PRICE");
            assertThat(r.get("priceDate").asText()).as("priceDate before the point").isLessThan(p.get("date").asText());
        } else {
            assertThat(code).isIn("NO_CLOSE_RECORD", "NO_PRICE", "EXPIRED_UNPROCESSED");
            assertThat(r.get("priceDate").isNull()).isTrue();
        }
        assertThat(r.get("message").asText()).as("no account name in message")
                .doesNotContain(r.get("accountName").asText());
        JsonNode holding = r.get("holding");
        assertThat(holding.isNull()).isEqualTo(code.equals("NO_CLOSE_RECORD"));
        if (!holding.isNull()) {
            assertThat(fieldNames(holding)).containsExactlyInAnyOrderElementsOf(HOLDING_FIELDS);
            boolean stock = holding.get("type").asText().equals("STOCK");
            for (String f : List.of("expirationDate", "strike", "optionType")) {
                assertThat(holding.get(f).isNull()).as("%s null iff STOCK: %s", f, holding).isEqualTo(stock);
            }
        }
    }

    // =========================================================================================== writes

    /** Account 3 "测试丙"; becomes the API account. */
    void accountBing() {
        assertThat(createAccount("测试丙")).isEqualTo("3");
        accountId = "3";
    }

    void withdraw(String amount, String at) {
        ObjectNode n = json.createObjectNode();
        n.put("type", "WITHDRAWAL");
        n.put("amount", amount);
        n.put("occurredAtLocal", at);
        n.putNull("remark");
        Resp r = post(TRANSFERS, n.toString());
        assertThat(r.status()).as("withdraw %s -> %s", amount, r.body()).isEqualTo(201);
    }

    void deleteOption(long id) {
        Resp r = exchange(HttpMethod.DELETE, TRADES + "/" + id, null);
        assertThat(r.status()).as("DELETE trade %d -> %s", id, r.body()).isIn(200, 204);
    }

    /** total of {@code realizedPlusUnrealized} on the P&L page (FEAT-063). */
    String pnlTotal(String account) {
        return okAs(account, PNL).get("realizedPlusUnrealized").get("total").asText();
    }

    /** Contract "一致性": newest OK point = P&L page total, cash = cash summary (nothing recorded after it). */
    void assertMatchesPnlPage(String account) {
        JsonNode h = history(account);
        JsonNode last = h.get("points").get(h.get("points").size() - 1);
        assertThat(last.get("status").asText()).isEqualTo("OK");
        assertThat(last.get("cumulativePnl").asText()).as("cumulativePnl = 已实现 + 当前未实现 of %s", account)
                .isEqualTo(pnlTotal(account));
        assertThat(last.get("cash").asText()).isEqualTo(okAs(account, CASH_SUMMARY).get("totalCash").asText());
    }
}
