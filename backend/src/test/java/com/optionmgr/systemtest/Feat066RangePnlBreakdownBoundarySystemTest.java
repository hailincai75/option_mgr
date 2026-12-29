package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA boundary tests for FEAT-066 (requirement "规则" / "边界情况", contract "计算规则"): records after the close, on
 * weekends, day trades, several lots, expiration, exercise, call assignment, splits, deliverable cash, 全部账户 and
 * invalid input. Amounts are worked out by hand in the comments; every response is also checked by {@link
 * Feat066RangePnlBreakdownSystemTestBase#assertHistoryShape}. Fictional tickers only.
 */
@DisplayName("FEAT-066 区间盈亏拆分：边界情况")
class Feat066RangePnlBreakdownBoundarySystemTest extends Feat066RangePnlBreakdownSystemTestBase {

    static final String R1415 = custom("2026-12-14", "2026-12-15");
    static final String R1516 = custom("2026-12-15", "2026-12-16");
    static final String R1618 = custom("2026-12-16", "2026-12-18");

    /** Account 1 on 12-14 10:05 with {@code cash} deposited. */
    void account(String cash) {
        setNow("2026-12-14T10:05");
        renameAccount(JIA, JIA_NAME);
        accountId = JIA;
        depositId(cash, "2026-12-14T09:35");
    }

    /** One symbol quoted at 16:15 and the 16:20 record of the day. */
    void closeOne(String date, String symbol, String price, ObjectNode... options) {
        sources().cboe(symbol, quoted(symbol, price, date + "T16:15", options)).apply();
        close(date);
    }

    // ============================================================================================== 区间内的记录

    @Test
    @DisplayName("区间内没有交易 12-15 ~ 12-16：已实现 0.00，+150.00 全部来自未实现")
    void noTrades() {
        jia();
        JsonNode h = history(JIA, R1516);
        assertRows(h, "150.00", "0.00 200.00 (-100.00 -> 100.00) 200.00", "0.00 -50.00 (-40.65 -> -90.65) -50.00",
                "0.00 150.00 (-140.65 -> 9.35) 150.00", null);
        assertThat(change(h)).isEqualTo("150.00 0.00 150.00");
    }

    @Test
    @DisplayName("期末日 16:20 之后的平仓算在以它为期末的区间，不算在以它为期初的区间")
    void closeAfterTheCloseOfTheLastDay() {
        jiaDay14();
        close14();
        setNow("2026-12-15T12:00");
        withdraw("2000.00", "2026-12-15T10:00");
        sources().cboe("ZEXA", quoted("ZEXA", "49.00", "2026-12-15T16:15", mk(OCC_55C, "0.80")))
                .cboe("QRTV", quoted("QRTV", "39.50", "2026-12-15T16:15", mk(OCC_W40P, "1.60"))).apply();
        close("2026-12-15");
        // 55C still held: 149.35 − 80.00 = 69.35; 40P 119.35 − 160.00 = −40.65
        assertRows(history(JIA, R1415), "-120.00", "0.00 -150.00 (50.00 -> -100.00) -150.00",
                "0.00 30.00 (-1.30 -> 28.70) 30.00", "0.00 -120.00 (48.70 -> -71.30) -120.00", null);
        setNow("2026-12-15T18:05");
        closeId("BTC", "ZEXA", EXP, "55", "CALL", "80.65", "2026-12-15T18:00");
        assertRows(history(JIA, R1415), "-120.65", "0.00 -150.00 (50.00 -> -100.00) -150.00",
                "68.70 -39.35 (-1.30 -> -40.65) 29.35", "68.70 -189.35 (48.70 -> -140.65) -120.65", null);
        close16("2.10");
        assertRows(history(JIA, R1516), "150.00", "0.00 200.00 (-100.00 -> 100.00) 200.00",
                "0.00 -50.00 (-40.65 -> -90.65) -50.00", "0.00 150.00 (-140.65 -> 9.35) 150.00", null);
    }

    @Test
    @DisplayName("区间内开仓又平仓（BTO / STC、买入 / 卖出同一天）：只有已实现，未实现不变")
    void openedAndClosedInRange() {
        jiaDay14();
        close14();
        jiaDay15();
        open("BTO", "QRTV", EXP, "45", "CALL", "50.65", "2026-12-15T10:10");
        closeId("STC", "QRTV", EXP, "45", "CALL", "79.35", "2026-12-15T10:40");
        buyId("QRTV", 10, "395.00", "2026-12-15T10:20");
        sellSharesId("QRTV", 10, "390.00", "2026-12-15T10:50");
        close15();
        // acceptance 1 plus option 79.35 − 50.65 = +28.70 and stock −5.00
        assertRows(history(JIA, R1415), "-96.95", "-5.00 -150.00 (50.00 -> -100.00) -155.00",
                "97.40 -39.35 (-1.30 -> -40.65) 58.05", "92.40 -189.35 (48.70 -> -140.65) -96.95", null);
    }

    @Test
    @DisplayName("部分卖出、成本和市值都要取整：100.00 / 3 股卖 1 股，收盘 34.0025 → 各行精确到分，没有尾差")
    void partialSaleRounding() {
        account("10000.00");
        buyId("ZEXA", 3, "100.00", "2026-12-14T10:00");
        closeOne("2026-12-14", "ZEXA", "34.00"); // 102.00 − 100.00
        setNow("2026-12-15T11:05");
        sellSharesId("ZEXA", 1, "35.00", "2026-12-15T11:00"); // cost 33.33, realized 1.67, left 66.67
        closeOne("2026-12-15", "ZEXA", "34.0025"); // 2 × 34.0025 = 68.005 → 68.01, unrealized 1.34
        assertRows(history(JIA, R1415), "1.01", "1.67 -0.66 (2.00 -> 1.34) 1.01", ZERO_ROW,
                "1.67 -0.66 (2.00 -> 1.34) 1.01", null);
    }

    @Test
    @DisplayName("同一合约两次开仓、按 FIFO 平掉第一批：已实现 +38.70，剩余一批 −21.30 → +29.35")
    void severalLots() {
        account("10000.00");
        open("STO", "QRTV", EXP, "40", "PUT", "119.35", "2026-12-14T10:00");
        open("STO", "QRTV", EXP, "40", "PUT", "99.35", "2026-12-14T10:02");
        closeOne("2026-12-14", "QRTV", "40.50", mk(OCC_40P, "1.20")); // 218.70 − 240.00 = −21.30
        setNow("2026-12-15T11:05");
        closeId("BTC", "QRTV", EXP, "40", "PUT", "80.65", "2026-12-15T11:00"); // 119.35 − 80.65
        closeOne("2026-12-15", "QRTV", "41.50", mk(OCC_40P, "0.70")); // 99.35 − 70.00
        assertRows(history(JIA, R1415), "89.35", ZERO_ROW, "38.70 50.65 (-21.30 -> 29.35) 89.35",
                "38.70 50.65 (-21.30 -> 29.35) 89.35", null);
    }

    @Test
    @DisplayName("入金（含记为利息的）、出金、股票转入只进净投入，不进表二；全部账户内的转账抵消")
    void transfersAreNotProfit() {
        jiaDay14();
        close14();
        jiaDay15();
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        close15();
        setNow("2026-12-16T11:00");
        withdraw("500.00", "2026-12-16T10:00");
        depositId("12.34", "2026-12-16T10:05"); // interest entered as a deposit
        accountId = YI;
        depositId("500.00", "2026-12-16T10:00");
        accountId = JIA;
        close16("2.10");
        JsonNode one = history(JIA, R1516);
        assertThat(rangePnl(one)).isEqualTo("150.00");
        assertThat(change(one)).isEqualTo("-337.66 -487.66 150.00");
        JsonNode all = history(ALL, R1516);
        assertThat(change(all)).isEqualTo("162.34 12.34 150.00");
        assertThat(row(all, "stock")).isEqualTo(row(one, "stock"));
        assertThat(row(all, "option")).isEqualTo(row(one, "option"));
    }

    // ============================================================================================== 到期、行权、指派

    @Test
    @DisplayName("到期作废：作废前 40P 按 0.05 估值，录入后 +119.35 计入已实现，区间盈亏多 5.00")
    void expiredWorthless() {
        jiaDay14();
        close14();
        jiaDay15();
        close15();
        close16("2.10");
        sources().cboe("ZEXA", quoted("ZEXA", "52.00", "2026-12-18T16:15"))
                .cboe("QRTV", quoted("QRTV", "42.00", "2026-12-18T16:15", option(OCC_W40P, "bid", "0.04", "ask", "0.06")))
                .apply();
        close("2026-12-18");
        setNow("2026-12-18T17:35");
        assertRows(history(JIA, R1618), "305.00", "0.00 100.00 (100.00 -> 200.00) 100.00",
                "0.00 205.00 (-90.65 -> 114.35) 205.00", "0.00 305.00 (9.35 -> 314.35) 305.00", null);
        Resp e = expireResp("QRTV", PUT_EXP, "40", "PUT");
        assertThat(e.status()).as("expiration -> %s", e.body()).isEqualTo(201);
        assertRows(history(JIA, R1618), "310.00", "0.00 100.00 (100.00 -> 200.00) 100.00",
                "119.35 90.65 (-90.65 -> 0.00) 210.00", "119.35 190.65 (9.35 -> 200.00) 310.00", null);
    }

    @Test
    @DisplayName("多头 call 行权、行权费 5.00：期权 −200.65 已实现，费用在股票一侧（成本 5,005.00）→ −55.00")
    void exercised() {
        account("10000.00");
        setNow("2026-12-16T10:05");
        open("BTO", "ZEXA", PUT_EXP, "50", "CALL", "200.65", "2026-12-16T10:00");
        closeOne("2026-12-16", "ZEXA", "51.00", mk(OCC_ZLONG, "2.50")); // 250.00 − 200.65
        closeOne("2026-12-18", "ZEXA", "52.00", mk(OCC_ZLONG, "2.10"));
        setNow("2026-12-18T16:30");
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "ZEXA").put("expirationDate", PUT_EXP).put("strike", "50").put("optionType", "CALL")
                .put("contracts", 1).put("exerciseDate", "2026-12-18").put("exerciseFee", "5.00").putNull("note");
        Resp r = post(EXERCISES, n.toString());
        assertThat(r.status()).as("exercise -> %s", r.body()).isEqualTo(201);
        assertRows(history(JIA, R1618), "-55.00", "0.00 195.00 (0.00 -> 195.00) 195.00",
                "-200.65 -49.35 (49.35 -> 0.00) -250.00", "-200.65 145.65 (49.35 -> 195.00) -55.00", null);
    }

    @Test
    @DisplayName("covered call 被指派、指派费 1.50：期权 +149.35，股票卖出 +198.50（费用在股票一侧）→ +48.50")
    void callAssigned() {
        setNow("2026-12-14T10:05");
        accountId = JIA;
        transferInId("ZEXA", 100, "4800.00", "2026-12-14");
        open("STO", "ZEXA", PUT_EXP, "50", "CALL", "149.35", "2026-12-14T10:00");
        closeOne("2026-12-16", "ZEXA", "50.50", mk(OCC_ZLONG, "1.00")); // stock +250.00, option +49.35
        closeOne("2026-12-18", "ZEXA", "52.00", mk(OCC_ZLONG, "2.10"));
        setNow("2026-12-18T16:30");
        ObjectNode n = assignBody("ZEXA", PUT_EXP, "50", "CALL", "2026-12-18");
        n.put("assignmentFee", "1.50");
        Resp r = post(ASSIGNMENTS, n.toString());
        assertThat(r.status()).as("assignment -> %s", r.body()).isEqualTo(201);
        assertRows(history(JIA, R1618), "48.50", "198.50 -250.00 (250.00 -> 0.00) -51.50",
                "149.35 -49.35 (49.35 -> 0.00) 100.00", "347.85 -299.35 (299.35 -> 0.00) 48.50", null);
    }

    // ============================================================================================== 周末

    @Test
    @DisplayName("周末入账：周六卖出、周日零股到账都进周五 ~ 周一的区间；止于周日时期末是周五，不计入；从周六开始只有一个点")
    void weekend() {
        setNow("2026-12-16T10:05");
        accountId = JIA;
        transferInId("ZEXA", 100, "1000.00", "2026-12-16");
        setNow("2026-12-17T10:00");
        okSplit("SPLIT", "2026-12-17", 8, 1); // 12 shares cost 960.00, fraction 40.00
        closeOne("2026-12-17", "ZEXA", "80.00");
        closeOne("2026-12-18", "ZEXA", "82.00"); // +24.00
        setNow("2026-12-21T10:00");
        sellSharesId("ZEXA", 2, "170.00", "2026-12-19T10:00"); // cost 160.00, realized +10.00
        okCash("CASH", st.get("SPLIT"), "41.00", "2026-12-20"); // realized +1.00
        closeOne("2026-12-21", "ZEXA", "83.00"); // 10 × 83.00 − 800.00 = +30.00

        assertRows(history(JIA, custom("2026-12-18", "2026-12-21")), "57.00", "11.00 6.00 (24.00 -> 30.00) 17.00",
                ZERO_ROW, "11.00 6.00 (24.00 -> 30.00) 57.00", "40.00");
        JsonNode sunday = history(JIA, custom("2026-12-17", "2026-12-20"));
        assertThat(breakdown(sunday).get("to").get("date").asText()).isEqualTo("2026-12-18");
        assertRows(sunday, "24.00", "0.00 24.00 (0.00 -> 24.00) 24.00", ZERO_ROW, "0.00 24.00 (0.00 -> 24.00) 24.00",
                null);
        for (String r : new String[] {custom("2026-12-18", "2026-12-20"), custom("2026-12-19", "2026-12-21")}) {
            assertThat(breakdown(history(JIA, r)).isNull()).as(r).isTrue();
        }
    }

    // ============================================================================================== 拆股

    @Test
    @DisplayName("1 : 2 拆股没有零股：未实现连续（+50.00 → +60.00），待入账零股 null")
    void splitWithoutFraction() {
        setNow("2026-12-14T10:05");
        accountId = JIA;
        transferInId("ZEXA", 100, "1000.00", "2026-12-14");
        closeOne("2026-12-15", "ZEXA", "10.50");
        setNow("2026-12-16T10:00");
        okSplit("SPLIT", "2026-12-16", 1, 2);
        closeOne("2026-12-16", "ZEXA", "5.30");
        assertRows(history(JIA, R1516), "10.00", "0.00 10.00 (50.00 -> 60.00) 10.00", ZERO_ROW,
                "0.00 10.00 (50.00 -> 60.00) 10.00", null);
    }

    @Test
    @DisplayName("零股现金未录入：两端都有相同的待入账成本 → null，区间 +12.00；录入后 +53.00；删除到账恢复")
    void fractionPendingAtBothEnds() {
        bingUnsettled();
        String stock = "0.00 12.00 (24.00 -> 36.00) 12.00";
        String option = "0.00 0.00 (49.35 -> 49.35) 0.00";
        String total = "0.00 12.00 (73.35 -> 85.35) 12.00";
        assertRows(history(JIA, R1618), "12.00", stock, option, total, null);
        bingCash();
        assertThat(rangePnl(history(JIA, R1618))).isEqualTo("53.00");
        assertThat(pendingFraction(history(JIA, R1618))).isEqualTo("40.00");
        assertThat(deleteCash(st.get("SPLIT")).status()).isIn(200, 204);
        assertRows(history(JIA, R1618), "12.00", stock, option, total, null);
    }

    @Test
    @DisplayName("补填调整后合约交割现金 520.00：期权估值按规则 11 重算（−4.00 → −16.00），仍在期权行、不计已实现")
    void deliverableCashEnteredLate() {
        bingUnsettled();
        bingCash();
        Resp r = putDeliverableCash(cashReq(MNOX1, EXP, "15", "CALL", "520.00"));
        assertThat(r.status()).as("deliverable cash -> %s", r.body()).isEqualTo(200);
        // 12 × 82.00 + 520.00 − 1,500.00 = 4.00; 12 × 83.00 + 520.00 − 1,500.00 = 16.00
        assertRows(history(JIA, R1618), "41.00", "1.00 12.00 (24.00 -> 36.00) 13.00",
                "0.00 -12.00 (45.35 -> 33.35) -12.00", "1.00 0.00 (69.35 -> 69.35) 41.00", "40.00");
    }

    // ============================================================================================== 全部账户

    @Test
    @DisplayName("全部账户含待入账零股：甲 + 乙（即测试丙的记录）12-15 ~ 12-16 = +150.00 − 36.00 = +114.00，每行是两个账户之和")
    void allAccountsWithPendingFraction() {
        jiaDay14();
        assertThat(createAccount(BING_NAME)).isEqualTo(YI);
        bingDay14(YI);
        accountId = JIA;
        close14();
        jiaDay15();
        close15();
        bingSplit(YI);
        accountId = JIA;
        close16("2.10");
        assertThat(rangePnl(history(JIA, R1516))).isEqualTo("150.00");
        assertThat(rangePnl(history(YI, R1516))).isEqualTo("-36.00");
        assertRows(history(ALL, R1516), "114.00", "0.00 174.00 (-50.00 -> 124.00) 174.00",
                "0.00 -20.00 (-21.30 -> -41.30) -20.00", "0.00 154.00 (-71.30 -> 82.70) 114.00", "-40.00");
    }

    @Test
    @DisplayName("全部账户：乙 12-14 是缺口 → 期初自动用 12-15，甲单独查询仍从 12-14 起")
    void gapOfOneAccountMovesTheStart() {
        jiaDay14();
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("1000.00", "2026-12-14T09:40");
        open("BTO", "IXQZ", EXP, "60", "CALL", "50.00", "2026-12-14T10:00");
        accountId = JIA;
        close14(); // no IXQZ quote
        jiaDay15();
        sources().cboe("ZEXA", quoted("ZEXA", "49.00", "2026-12-15T16:15"))
                .cboe("QRTV", quoted("QRTV", "39.50", "2026-12-15T16:15", mk(OCC_W40P, "1.60")))
                .cboe("IXQZ", quoted("IXQZ", "61.00", "2026-12-15T16:15", mk("IXQZ270115C00060000", "0.60"))).apply();
        close("2026-12-15");
        sources().cboe("ZEXA", quoted("ZEXA", "51.00", "2026-12-16T16:15"))
                .cboe("QRTV", quoted("QRTV", "38.50", "2026-12-16T16:15", mk(OCC_W40P, "2.10")))
                .cboe("IXQZ", quoted("IXQZ", "62.00", "2026-12-16T16:15", mk("IXQZ270115C00060000", "0.80"))).apply();
        close("2026-12-16");
        String range = custom("2026-12-14", "2026-12-16");
        assertThat(breakdown(history(JIA, range)).get("from").get("date").asText()).isEqualTo("2026-12-14");
        JsonNode all = history(ALL, range);
        assertThat(point(all, "2026-12-14").get("status").asText()).isEqualTo("GAP");
        assertThat(breakdown(all).get("from").get("date").asText()).isEqualTo("2026-12-15");
        // 甲 +150.00 (no trades), 乙 60.00 → 80.00
        assertRows(all, "170.00", "0.00 200.00 (-100.00 -> 100.00) 200.00", "0.00 -30.00 (-30.65 -> -60.65) -30.00",
                "0.00 170.00 (-130.65 -> 39.35) 170.00", null);
    }

    // ============================================================================================== 参数

    @Test
    @DisplayName("只有现金：拆分存在，各行都是 0.00")
    void cashOnly() {
        account("3000.00");
        // cash only accounts have a point from 16:20 on without a close record
        setNow("2026-12-15T16:25");
        assertRows(history(JIA), "0.00", ZERO_ROW, ZERO_ROW, ZERO_ROW, null);
    }

    @Test
    @DisplayName("近 1 个月、近 3 个月、今年与全部（12-18）的拆分相同")
    void presetRanges() {
        jia();
        JsonNode all = breakdown(history(JIA));
        for (String r : new String[] {"LAST_1_MONTH", "LAST_3_MONTHS", "THIS_YEAR", "ALL"}) {
            assertThat(breakdown(history(JIA, "?range=" + r))).as(r).isEqualTo(all);
        }
    }

    @Test
    @DisplayName("参数和账户错误同 FEAT-064")
    void invalidInput() {
        setNow("2026-12-18T16:30");
        assertErrorShape(get(HISTORY + "?range=CUSTOM&startDate=2026-02-30&endDate=2026-12-15"), 400, "BAD_REQUEST",
                HISTORY);
        assertErrorShape(get(HISTORY + "?range=WEEK"), 400, "BAD_REQUEST", HISTORY);
        Resp reversed = get(HISTORY + custom("2026-12-16", "2026-12-15"));
        assertErrorShape(reversed, 400, "VALIDATION_ERROR", HISTORY);
        assertThat(details(reversed)).containsExactly("endDate=开始日期不能晚于结束日期");
        assertErrorShape(noAccount(() -> get(HISTORY)), 400, "ACCOUNT_REQUIRED", HISTORY);
        accountId = "99";
        assertErrorShape(get(HISTORY), 404, "ACCOUNT_NOT_FOUND", HISTORY);
        accountId = JIA;
    }
}
