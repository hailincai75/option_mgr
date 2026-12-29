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
 * Shared helpers of the QA system tests for FEAT-067 账户费用计入盈亏 (requirement
 * docs/requirements/FEAT-067-account-fees-as-loss.md, contract docs/api/FEAT-067.md, decisions Q360–Q362).
 *
 * <p>Requirement scenario F (fictional tickers, multiplier 100, December = EST; closes recorded at 16:20):
 * <pre>
 *  测试甲 (account 1)  12-14 deposit 10,000.00 (transfer 1); BUY 100 ZEXA 5,000.00; STO ZEXA 2027-01-15 55C 149.35
 *                      12-15 withdraw 1,000.00 (transfer 2); 11:00 X = withdraw 25.00 "合股手续费" (transfer 3)
 *                      12-16 BTC 55C 80.65             closes 50.50 / 1.50, 49.00 / 1.60, 51.00
 *  测试乙 (account 2)  12-14 deposit 2,000.00; 12-16 fee 10.00
 *  测试丙              12-14 deposit 2,000.00; BUY 100 MNOX 1,000.00; 12-16 8 : 1 (12 shares, fraction cost 40.00);
 *                      12-16 11:00 fee 15.00; 12-18 fraction cash 41.00   closes 12-15 10.50, 12-16 82.00, 12-18 83.00
 *  测试丁              12-14 deposit 5,000.00; STO QRTV 2027-01-15 40P 119.35 (frozen 4,000.00)
 * </pre>
 *
 * <p>Every {@link #history(String, String)} is checked by {@link Feat066RangePnlBreakdownSystemTestBase} (rows add up to
 * {@code total.pnl}, {@code unclassified} null, {@code accountFees} = ledger = P&L summary) and here: 净投入 of each
 * point = DEPOSIT + WITHDRAWAL ledger rows up to that date — never a FEE, DIVIDEND or INTEREST — and cash = all rows. No test of this feature
 * records a stock transfer in, the other part of 净投入.
 */
abstract class Feat067AccountFeesSystemTestBase extends Feat066RangePnlBreakdownSystemTestBase {

    static final String STATISTICS = "/api/statistics";
    static final String REMARK = "合股手续费";
    static final String X_AT = "2026-12-15T11:00";

    static final String R1416 = custom("2026-12-14", "2026-12-16");
    static final String R1516 = custom("2026-12-15", "2026-12-16");
    static final String R1518 = custom("2026-12-15", "2026-12-18");
    static final String R1618 = custom("2026-12-16", "2026-12-18");

    /** The requirement table of 测试甲: X as a withdrawal / as a fee. */
    static final String D14 = "2026-12-14 OK 10049.35 5149.35 5050.00 -150.00 10000.00 49.35";
    static final String D15_OUT = "2026-12-15 OK 8864.35 4124.35 4900.00 -160.00 8975.00 -110.65";
    static final String D16_OUT = "2026-12-16 OK 9143.70 4043.70 5100.00 0.00 8975.00 168.70";
    static final String D15_FEE = "2026-12-15 OK 8864.35 4124.35 4900.00 -160.00 9000.00 -135.65";
    static final String D16_FEE = "2026-12-16 OK 9143.70 4043.70 5100.00 0.00 9000.00 143.70";

    // =========================================================================================== transfers

    Resp postTransfer(String type, String amount, String at, String remark) {
        return post(TRANSFERS, transferJson(type, amount, at, remark).toString());
    }

    Resp putTransfer(long id, String type, String amount, String at, String remark) {
        return exchange(HttpMethod.PUT, TRANSFERS + "/" + id, transferJson(type, amount, at, remark).toString());
    }

    ObjectNode transferJson(String type, String amount, String at, String remark) {
        ObjectNode n = json.createObjectNode();
        n.put("type", type);
        n.put("amount", amount);
        n.put("occurredAtLocal", at);
        n.put("remark", remark);
        return n;
    }

    long okTransfer(String type, String amount, String at, String remark) {
        Resp r = postTransfer(type, amount, at, remark);
        assertThat(r.status()).as("%s %s -> %s", type, amount, r.body()).isEqualTo(201);
        assertThat(r.body().get("type").asText()).isEqualTo(type);
        assertThat(r.body().get("amount").asText()).as("the entered amount stays positive").isEqualTo(amount);
        return r.body().get("id").asLong();
    }

    long fee(String amount, String at) {
        return okTransfer("FEE", amount, at, null);
    }

    JsonNode okPut(long id, String type, String amount, String at, String remark) {
        Resp r = putTransfer(id, type, amount, at, remark);
        assertThat(r.status()).as("PUT transfer %d %s %s -> %s", id, type, amount, r.body()).isEqualTo(200);
        assertThat(r.body().get("id").asLong()).isEqualTo(id);
        return r.body();
    }

    void okDelete(long id) {
        Resp r = exchange(HttpMethod.DELETE, TRANSFERS + "/" + id, null);
        assertThat(r.status()).as("DELETE transfer %d -> %s", id, r.body()).isEqualTo(204);
    }

    long x() {
        return ids.get("X");
    }

    // =========================================================================================== scenario F

    /** 测试甲 with X as {@code typeOfX}; clock 12-16 17:00, API account 甲. */
    void jiaF(String typeOfX) {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, JIA_NAME);
        accountId = JIA;
        depositId("10000.00", "2026-12-14T09:35");
        buyId("ZEXA", 100, "5000.00", "2026-12-14T09:40");
        open("STO", "ZEXA", EXP, "55", "CALL", "149.35", "2026-12-14T10:00");
        zexaClose("2026-12-14", "50.50", "1.50");
        setNow("2026-12-15T11:05");
        okTransfer("WITHDRAWAL", "1000.00", "2026-12-15T10:00", null);
        ids.put("X", okTransfer(typeOfX, "25.00", X_AT, REMARK));
        zexaClose("2026-12-15", "49.00", "1.60");
        setNow("2026-12-16T11:05");
        closeId("BTC", "ZEXA", EXP, "55", "CALL", "80.65", "2026-12-16T11:00");
        zexaClose("2026-12-16", "51.00", null);
        setNow("2026-12-16T17:00");
    }

    /** What the user does in acceptance 1: only the type of X changes. */
    JsonNode convertX() {
        return okPut(x(), "FEE", "25.00", X_AT, REMARK);
    }

    /** 测试甲 with X entered as a withdrawal and changed to a fee. */
    void jiaConverted() {
        jiaF("WITHDRAWAL");
        convertX();
    }

    /** 测试乙, entered at the current clock (≥ 12-16 12:00); restores the API account. */
    void yiF() {
        String saved = accountId;
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("2000.00", "2026-12-14T09:40");
        fee("10.00", "2026-12-16T12:00");
        accountId = saved;
    }

    void mnoxClose(String date, String price) {
        sources().cboe(MNOX, quoted(MNOX, price, date + "T16:15")).apply();
        close(date);
    }

    /** 测试丙 as account 1 through the 12-18 close, the fraction cash not entered yet; clock 12-18 16:30. */
    void bingF() {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, BING_NAME);
        accountId = JIA;
        depositId("2000.00", "2026-12-14T09:35");
        buyId(MNOX, 100, "1000.00", "2026-12-14T09:40");
        mnoxClose("2026-12-15", "10.50");
        setNow("2026-12-16T11:05");
        ObjectNode b = splitBodyWith("2026-12-16", 8, 1);
        b.put("symbol", MNOX);
        Resp r = post(SPLITS, b.toString());
        assertThat(r.status()).as("8 : 1 MNOX -> %s", r.body()).isEqualTo(201);
        st.put("SPLIT", r.body().get("id").asLong());
        fee("15.00", "2026-12-16T11:00");
        mnoxClose("2026-12-16", "82.00");
        mnoxClose("2026-12-18", "83.00");
        setNow("2026-12-18T16:30");
    }

    /** 测试丁 as account 1; clock 12-14 11:05. */
    void ding() {
        setNow("2026-12-14T11:05");
        accountId = JIA;
        depositId("5000.00", "2026-12-14T09:35");
        open("STO", "QRTV", EXP, "40", "PUT", "119.35", "2026-12-14T10:00");
        assertThat(cashLine(JIA)).isEqualTo("5119.35 4000.00 1119.35");
    }

    // =========================================================================================== reading

    static String accountFees(JsonNode h) {
        return text(breakdown(h).get("accountFees"));
    }

    /** {@link #assertRows} plus the 费用 row. */
    static void assertRows(JsonNode h, String rangePnl, String stock, String option, String total, String fees,
                           String pending) {
        assertRows(h, rangePnl, stock, option, total, pending);
        assertThat(accountFees(h)).as("费用").isEqualTo(fees);
    }

    JsonNode pnl(String account, String query) {
        JsonNode p = okAs(account, PNL + query);
        assertPnlUnrealizedConsistent(account, p);
        return p;
    }

    /** "count realized fees combined afterFees" of the P&L page. */
    String pnlLine(String account, String query) {
        JsonNode p = pnl(account, query);
        JsonNode both = p.get("realizedPlusUnrealized");
        return p.get("closedCount").asInt() + " " + p.get("realizedPnlTotal").asText() + " "
                + text(p.get("accountFees")) + " " + (both.isNull() ? null : both.get("total").asText()) + " "
                + text(p.get("realizedPlusUnrealizedAfterFees"));
    }

    static String days(String from, String to) {
        return "?startDate=" + from + "&endDate=" + to;
    }

    /** "realized (n) month (n) fees: total month" of the dashboard, or "… fees: null". */
    String dashLine(String account) {
        JsonNode d = okAs(account, DASHBOARD);
        assertThat(fieldNames(d)).contains("accountFees");
        JsonNode f = d.get("accountFees");
        if (!f.isNull()) {
            assertThat(fieldNames(f)).containsExactlyInAnyOrder("total", "currentMonth");
        }
        return dashPnl(d.get("realizedPnl")) + " " + dashPnl(d.get("currentMonthRealizedPnl")) + " fees: "
                + (f.isNull() ? null : f.get("total").asText() + " " + f.get("currentMonth").asText());
    }

    /** "total frozen available". */
    String cashLine(String account) {
        JsonNode c = okAs(account, CASH_SUMMARY);
        return c.get("totalCash").asText() + " " + c.get("frozenCash").asText() + " " + c.get("availableCash").asText();
    }

    /** The transfer's ledger row (any of the five types, FEAT-068). */
    JsonNode transferRow(String account, long id) {
        for (JsonNode e : okAs(account, LEDGER + "?size=100").get("items")) {
            if (e.get("sourceId").asLong() == id
                    && List.of("DEPOSIT", "WITHDRAWAL", "FEE", "DIVIDEND", "INTEREST").contains(e.get("sourceType").asText())) {
                return e;
            }
        }
        throw new AssertionError("no ledger row of transfer " + id);
    }

    JsonNode transferAudits(String account, long id) {
        return okAs(account, AUDIT + "?objectType=CASH_TRANSFER&objectId=" + id).get("items");
    }

    /** 扣除费用后合计 (or the combined total without fees) = 累计盈亏 of the last point of 账户表现. */
    void assertPnlPageEqualsHistory(String account) {
        JsonNode p = pnl(account, "");
        // without fees the after-fees total is null and the combined total leaves dividends and interest out (FEAT-068)
        BigDecimal shown = p.get("realizedPlusUnrealizedAfterFees").isNull()
                ? amount(p.get("realizedPlusUnrealized").get("total")).add(income(p))
                : amount(p.get("realizedPlusUnrealizedAfterFees"));
        assertThat(p.get("allTime").get("total").get("pnl").asText()).as("累计盈亏 of the card")
                .isEqualTo(shown.toPlainString());
        assertThat(shown.toPlainString()).as("盈亏汇总 = 账户表现 of %s", account)
                .isEqualTo(history(account).get("summary").get("latest").get("cumulativePnl").asText());
    }

    // =========================================================================================== invariants

    @Override
    void assertHistoryShape(JsonNode h, String account) {
        super.assertHistoryShape(h, account);
        JsonNode rows = okAs(account, LEDGER + "?size=100").get("items");
        for (JsonNode p : h.get("points")) {
            LocalDate day = LocalDate.parse(p.get("date").asText());
            BigDecimal net = BigDecimal.ZERO;
            BigDecimal cash = BigDecimal.ZERO;
            for (JsonNode e : rows) {
                if (Instant.parse(e.get("occurredAt").asText()).atZone(NY).toLocalDate().isAfter(day)) {
                    continue;
                }
                cash = cash.add(amount(e.get("amount")));
                if (List.of("DEPOSIT", "WITHDRAWAL").contains(e.get("sourceType").asText())) {
                    net = net.add(amount(e.get("amount")));
                }
            }
            assertThat(amount(p.get("netInvested"))).as("净投入 of %s without fees", day).isEqualByComparingTo(net);
            assertThat(amount(p.get("cash"))).as("cash of %s", day).isEqualByComparingTo(cash);
        }
    }
}
