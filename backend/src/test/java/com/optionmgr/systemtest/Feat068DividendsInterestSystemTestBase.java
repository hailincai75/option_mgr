package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-068 股息、利息计入盈利 and FEAT-070 按标的显示股息 (requirements
 * docs/requirements/FEAT-068-*.md, FEAT-070-*.md; contracts docs/api/FEAT-068.md, FEAT-070.md; decisions Q368–Q371).
 *
 * <p>Fictional tickers and accounts, multiplier 100, December = EST; every trading day recorded at 16:20; now
 * 2026-12-29 10:05, quotes just refreshed, ZEXA 51.00:
 * <pre>
 *  H 测试甲 (1)  12-14 deposit 10,000.00 (#1); BUY 100 ZEXA 5,000.00; STO ZEXA 2027-01-15 55C 149.35
 *               12-21 11:00 X = deposit 45.00 "分红" (#2); 12-22 interest 3.20 (#3); 12-23 fee 25.00 (#4); 12-28 BTC 55C 80.65
 *    测试乙 (2)  12-14 deposit 2,000.00; 12-22 interest 1.80
 *  J 测试甲      as H with X a dividend of ZEXA, plus 12-16 BUY 50 QRTV 1,000.00, 12-17 SELL 50 for 1,030.00;
 *               12-24 dividends QRTV 12.00, MNOX 8.00 (never held), without a symbol 5.00
 *    测试乙      as H, plus 12-24 dividend ZEXA 2.00
 *  closes       12-18 50.00 / 1.40, 12-21 49.50 / 1.20, 12-28 51.00
 * </pre>
 *
 * <p>Every {@code history(…)} and {@code summary(…)} is checked by the FEAT-066 / 067 / 069 bases: 股息 and 利息 rows =
 * ledger rows = P&L summary, no 未归类差额, 净投入 = DEPOSIT + WITHDRAWAL rows, 累计盈亏 equations, {@code symbolTable}.
 */
abstract class Feat068DividendsInterestSystemTestBase extends Feat069PnlAnalysisSystemTestBase {

    static final String X_AT_H = "2026-12-21T11:00";
    static final String X_REMARK = "分红";
    static final String R1828 = custom("2026-12-18", "2026-12-28");
    static final String R2128 = custom("2026-12-21", "2026-12-28");
    static final String LAST = "2026-12-28";

    // =========================================================================================== transfers

    /** {@code symbol} null = JSON null; use {@link #transferJson} alone for "absent". */
    ObjectNode withSymbol(ObjectNode body, String symbol) {
        if (symbol == null) {
            body.putNull("symbol");
        } else {
            body.put("symbol", symbol);
        }
        return body;
    }

    JsonNode okPost(ObjectNode body) {
        Resp r = post(TRANSFERS, body.toString());
        assertThat(r.status()).as("POST %s -> %s", body, r.body()).isEqualTo(201);
        return r.body();
    }

    Resp putBody(long id, ObjectNode body) {
        return exchange(HttpMethod.PUT, TRANSFERS + "/" + id, body.toString());
    }

    JsonNode okPutBody(long id, ObjectNode body) {
        Resp r = putBody(id, body);
        assertThat(r.status()).as("PUT %d %s -> %s", id, body, r.body()).isEqualTo(200);
        assertThat(r.body().get("id").asLong()).isEqualTo(id);
        return r.body();
    }

    /** {@code symbol} null = without one. */
    long dividend(String symbol, String amount, String at) {
        return okPost(withSymbol(transferJson("DIVIDEND", amount, at, null), symbol)).get("id").asLong();
    }

    long interest(String amount, String at) {
        return okTransfer("INTEREST", amount, at, null);
    }

    /** What the user does in acceptance 1. */
    JsonNode convertXToDividend() {
        return okPutBody(x(), withSymbol(transferJson("DIVIDEND", "45.00", X_AT_H, X_REMARK), "ZEXA"));
    }

    // =========================================================================================== scenarios

    private void closeJ(String date, String zexa, String mark55C) {
        String at = date + "T16:15";
        sources().cboe("ZEXA", zexaQuoted(zexa, mark55C, at)).cboe("QRTV", quoted("QRTV", "20.00", at)).apply();
        close(date);
    }

    private void scenario(boolean j) {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, JIA_NAME);
        accountId = JIA;
        depositId("10000.00", "2026-12-14T09:35");
        buyId("ZEXA", 100, "5000.00", "2026-12-14T09:40");
        open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-12-14T10:00");
        closeJ("2026-12-14", "50.00", "1.40");
        closeJ("2026-12-15", "50.00", "1.40");
        if (j) {
            setNow("2026-12-16T10:05");
            buyId("QRTV", 50, "1000.00", "2026-12-16T10:00");
        }
        closeJ("2026-12-16", "50.00", "1.40");
        if (j) {
            setNow("2026-12-17T10:05");
            sellSharesId("QRTV", 50, "1030.00", "2026-12-17T10:00");
        }
        closeJ("2026-12-17", "50.00", "1.40");
        closeJ("2026-12-18", "50.00", "1.40");
        setNow("2026-12-21T11:05");
        ids.put("X", j ? dividend("ZEXA", "45.00", X_AT_H) : okTransfer("DEPOSIT", "45.00", X_AT_H, X_REMARK));
        closeJ("2026-12-21", "49.50", "1.20");
        setNow("2026-12-22T10:05");
        ids.put("INT", interest("3.20", "2026-12-22T10:00"));
        closeJ("2026-12-22", "49.50", "1.20");
        setNow("2026-12-23T10:05");
        ids.put("FEE", fee("25.00", "2026-12-23T10:00"));
        closeJ("2026-12-23", "49.50", "1.20");
        setNow("2026-12-24T10:05");
        if (j) {
            ids.put("D-QRTV", dividend("QRTV", "12.00", "2026-12-24T10:00"));
            ids.put("D-MNOX", dividend(MNOX, "8.00", "2026-12-24T10:00"));
            ids.put("D-NONE", dividend(null, "5.00", "2026-12-24T10:00"));
        }
        closeJ("2026-12-24", "49.50", "1.20");
        setNow("2026-12-28T10:05");
        closeId("BTC", "ZEXA", EXP, "55", "CALL", "80.65", "2026-12-28T10:00");
        closeJ(LAST, "51.00", null);
        setNow(NOW_G);
        sources().cboe("ZEXA", zexaQuoted("51.00", null, NOW_G)).apply();
        refresh();
    }

    /** 测试甲 of scenario H, X still a deposit; clock 12-29 10:05, API account 甲. */
    void scenarioHAsDeposit() {
        scenario(false);
    }

    /** 测试甲 of scenario H, X already changed to a dividend of ZEXA (start of acceptance 2–8). */
    void scenarioH() {
        scenario(false);
        convertXToDividend();
    }

    /** 测试甲 and 测试乙 of scenario J. */
    void scenarioJ() {
        scenario(true);
        yi(true);
    }

    /** 测试乙, entered now; restores the API account. */
    void yi(boolean j) {
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accounts.add(YI);
        accountId = YI;
        depositId("2000.00", "2026-12-14T09:40");
        interest("1.80", "2026-12-22T10:00");
        if (j) {
            dividend("ZEXA", "2.00", "2026-12-24T10:00");
        }
        accountId = JIA;
    }

    // =========================================================================================== reading

    /** "dividends interest accountFees" of an object with these fields. */
    static String income3(JsonNode n) {
        return text(n.get("dividends")) + " " + text(n.get("interest")) + " " + text(n.get("accountFees"));
    }

    /** "date total net cum" of the points on these days. */
    static List<String> netAndPnl(JsonNode h, String... days) {
        List<String> out = new ArrayList<>();
        for (String d : days) {
            JsonNode p = point(h, d);
            out.add(d + " " + p.get("totalValue").asText() + " " + p.get("netInvested").asText() + " "
                    + p.get("cumulativePnl").asText());
        }
        return out;
    }

    /** 累计盈亏 of the card. */
    String cumulative(String account) {
        return summary(account, "?range=ALL").get("allTime").get("total").get("pnl").asText();
    }

    /** "symbol count realized dividends" per row of {@code symbolTable}. */
    static List<String> table(JsonNode p) {
        List<String> out = new ArrayList<>();
        p.get("symbolTable").forEach(r -> out.add(text(r.get("symbol")) + " " + r.get("closedCount").asInt() + " "
                + r.get("realizedPnl").asText() + " " + text(r.get("dividends"))));
        return out;
    }

    /** "account symbol realized dividends unrealized total" per strategy card. */
    List<String> cards(String account) {
        List<String> out = new ArrayList<>();
        okAs(account, UNDERLYING).get("groups").forEach(g -> out.add(g.get("accountId").asLong() + " "
                + g.get("symbol").asText() + " " + g.get("realized").get("realizedPnl").asText() + " "
                + text(g.get("dividends")) + " " + text(g.get("unrealizedPnl")) + " " + g.get("totalPnl").asText()));
        return out;
    }

    /** Every read that shows trades or stock cost, without the fields that are meant to show the income. */
    Map<String, JsonNode> tradeFigures(String account) {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String p : List.of(CLOSED + "?size=100", STATISTICS + "?range=ALL", STATISTICS + "?range=THIS_YEAR", WEEKS,
                OPTION_POSITIONS, STOCK_POSITIONS, UNREALIZED, GREEKS, TRADES + "?size=100", STOCK_TRADES + "?size=100",
                "/api/option-rolls/chains")) {
            out.put(p, okAs(account, p));
        }
        for (String q : List.of("?range=ALL", R1828, days("2026-12-21", "2026-12-22"))) {
            JsonNode p = okAs(account, PNL + q);
            out.put(PNL + q, realizedPart(p));
            for (String f : List.of("monthSeries", "symbolRanking", "unrealized", "realizedPlusUnrealized")) {
                out.put(PNL + q + " " + f, p.get(f));
            }
        }
        JsonNode d = okAs(account, DASHBOARD);
        for (String f : List.of("realizedPnl", "currentMonthRealizedPnl", "positions", "stockPositions")) {
            out.put("home " + f, d.get(f));
        }
        int i = 0;
        for (JsonNode g : okAs(account, UNDERLYING).get("groups")) {
            ObjectNode c = g.deepCopy();
            c.remove(List.of("dividends", "totalPnl"));
            out.put("card " + i++, c);
        }
        return out;
    }
}
