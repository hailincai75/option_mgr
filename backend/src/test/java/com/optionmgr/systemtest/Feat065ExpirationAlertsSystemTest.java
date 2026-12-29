package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA acceptance tests for FEAT-065 到期 / 指派提醒: AC 1–10 of the requirement, one test per criterion (or per
 * separate "Given / 另起"). The page parts (card, badge, links, error text) are in
 * e2e/tests/feat-065-expiration-alerts.spec.ts. Scenario D: {@link Feat065ExpirationAlertsSystemTestBase}.
 */
@DisplayName("FEAT-065 到期 / 指派提醒（验收标准）")
class Feat065ExpirationAlertsSystemTest extends Feat065ExpirationAlertsSystemTestBase {

    static final String D_BOARD = "N6 N2 N1 N8 | N4 N3 | 0/0/0";

    @Test
    @DisplayName("AC1 场景 D 甲：需关注 N6 N2 N1 N8，7 天内 N4 N3，没有 N5、没有未判断；首页原有个数 4 / 1")
    void ac1_groupsAndOrder() {
        scenarioD();
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo(D_BOARD);
        assertThat(a.get("attentionCount").asInt()).isEqualTo(4);
        assertThat(a.get("upcomingCount").asInt()).isEqualTo(2);
        assertThat(a.get("asOf").asText()).isEqualTo("2026-12-28T16:05:00Z");
        assertThat(a.get("asOfLocal").asText()).isEqualTo("2026-12-28T11:05:00");
        assertThat(a.get("asOfDate").asText()).isEqualTo("2026-12-28");
        JsonNode p = okAs(JIA, DASHBOARD).get("positions");
        assertThat(p.get("expiringWithin7DaysCount").asInt()).isEqualTo(4);
        assertThat(p.get("expiredUnprocessedCount").asInt()).isEqualTo(1);
    }

    @Test
    @DisplayName("AC2 各行内容：状态、价内 / 价外、报价时间、指派 / 行权、覆盖、标签、原因")
    void ac2_rowContents() {
        scenarioD();
        JsonNode a = alerts(JIA);
        assertThat(line(row(a, "N1"))).isEqualTo("3 天后到期（3 个交易日）; 价内 2.00（4.00%）; ZEXA 48.00（12-28 10:45）; "
                + "若被指派：付 5,000.00，买入 100 股; null; []; [IN_THE_MONEY]");
        assertThat(line(row(a, "N2"))).isEqualTo("3 天后到期（3 个交易日）; 价外 0.50（1.03%）; ZEXA 48.00（12-28 10:45）; "
                + "若被指派：交出 100 股; null; [接近行权价]; [NEAR_STRIKE]");
        assertThat(line(row(a, "N3"))).isEqualTo("7 天后到期（4 个交易日）; 价外 3.00（10.00%）; QRTV 33.00（12-28 10:45）; "
                + "若被指派：付 6,000.00，买入 200 股; null; []; []");
        assertThat(line(row(a, "N4"))).isEqualTo("3 天后到期（3 个交易日）; 价内 1.00（3.13%）; QRTV 33.00（12-28 10:45）; "
                + "若行权：付 3,200.00，买入 100 股; 到期时价内通常会被自动行权; []; []");
        assertThat(line(row(a, "N6"))).isEqualTo("已过期 4 天，待处理; null; null; null; null; []; [EXPIRED]");
        assertThat(line(row(a, "N8"))).isEqualTo("18 天后到期（13 个交易日）; 价内 2.00（5.71%）; QRTV 33.00（12-28 10:45）; "
                + "若被指派：付 3,500.00，买入 100 股; null; []; [IN_THE_MONEY]");

        JsonNode n2 = row(a, "N2");
        assertThat(n2.get("coveredShares").asInt()).isEqualTo(100);
        assertThat(n2.get("uncoveredContracts").asInt()).isZero();
        assertThat(n2.get("contractLabel").asText()).isEqualTo("ZEXA 2026-12-31 48.5 C");
        JsonNode q = n2.get("quote");
        assertThat(q.get("price").asText()).isEqualTo("48.00");
        assertThat(q.get("source").asText()).isEqualTo("CBOE");
        assertThat(q.get("quoteTime").asText()).isEqualTo("2026-12-28T15:45:00Z");
        assertThat(q.get("quoteTimeLocal").asText()).isEqualTo("2026-12-28T10:45:00");
        assertThat(row(a, "N1").get("settlement").get("cashToPay").asText()).isEqualTo("5000.00");
        assertThat(List.of(row(a, "N6").get("expiryFilter").asText(), row(a, "N1").get("expiryFilter").asText(),
                String.valueOf(text(row(a, "N8").get("expiryFilter"))))).containsExactly("expired", "7", "null");
    }

    @Test
    @DisplayName("AC3 QRTV 31.50 → N3 价外 1.50（5.00%）需关注（5）；31.51 → 5.03% 在 7 天内到期（4）；ZEXA 48.50 → N2 平值、需关注")
    void ac3_fivePercentBoundary() {
        scenarioD("48.00", "31.50");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N3 N8 | N4 | 0/0/0");
        assertThat(row(a, "N3").get("moneynessLabel").asText()).isEqualTo("价外 1.50（5.00%）");
        assertThat(a.get("attentionCount").asInt()).isEqualTo(5);

        quotes("2026-12-28T11:07", Q_D, "ZEXA", "48.00", "QRTV", "31.51");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo(D_BOARD);
        assertThat(row(a, "N3").get("moneynessLabel").asText()).isEqualTo("价外 1.51（5.03%）");
        assertThat(a.get("attentionCount").asInt()).isEqualTo(4);

        quotes("2026-12-28T11:09", Q_D, "ZEXA", "48.50", "QRTV", "33.00");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo(D_BOARD);
        assertThat(row(a, "N2").get("moneynessLabel").asText()).isEqualTo("平值");
        assertThat(row(a, "N2").get("difference").asText()).isEqualTo("0.00");
        assertThat(row(a, "N2").get("differencePercent").asText()).isEqualTo("0.00");
        assertThat(row(a, "N1").get("moneynessLabel").asText()).isEqualTo("价内 1.50（3.00%）");
    }

    @Test
    @DisplayName("AC4 QRTV 35.00 → N8 平值消失（3）；ZEXA 47.00 → N5 平值不列出；46.99 → N5 价内 0.01（0.02%）在 N1 与 N8 之间（5）")
    void ac4_farInTheMoney() {
        scenarioD("48.00", "35.00");
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 | N4 N3 | 0/0/0");

        quotes("2026-12-28T11:07", Q_D, "ZEXA", "47.00", "QRTV", "33.00");
        assertThat(board(JIA)).isEqualTo(D_BOARD);

        quotes("2026-12-28T11:09", Q_D, "ZEXA", "46.99", "QRTV", "33.00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N5 N8 | N4 N3 | 0/0/0");
        assertThat(row(a, "N5").get("moneynessLabel").asText()).isEqualTo("价内 0.01（0.02%）");
        assertThat(row(a, "N5").get("far").asBoolean()).isTrue();
    }

    @Test
    @DisplayName("AC5 12-28 14:00 无新行情 → 5 / 1、未判断 1（N5）；12-29 08:00 → 6、未判断消失；刷新到 12-28 16:00 → 过期标记消失 5 / 2")
    void ac5_staleQuotes() {
        scenarioD();
        setNow("2026-12-28T14:00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N3 N8 | N4 | 0/1/0");
        assertThat(unjudgedLabel(a)).isEqualTo("另有 1 个较远到期的空头未判断价内 / 价外：报价已过期 1 个");
        for (String n : List.of("N1", "N2", "N3", "N4", "N8")) {
            assertThat(values(row(a, n).get("tags"), "label")).as(n).contains("报价已过期");
            assertThat(row(a, n).get("quote").get("label").asText()).as(n).endsWith("（12-28 10:45）");
        }
        assertThat(values(row(a, "N8").get("reasons"), "code")).containsExactly("IN_THE_MONEY");

        setNow("2026-12-29T08:00");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N3 N5 N8 | N4 | 0/0/0");
        assertThat(row(a, "N5").get("dte").asInt()).isEqualTo(7);
        assertThat(unjudgedLabel(a)).isNull();

        quotes("2026-12-29T08:05", "2026-12-28T16:00", "ZEXA", "48.00", "QRTV", "33.00");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N5 N8 | N4 N3 | 0/0/0");
        assertThat(row(a, "N5").get("moneynessLabel").asText()).isEqualTo("价外 1.00（2.13%）");
        for (JsonNode r : allRows(a)) {
            assertThat(values(r.get("tags"), "code")).doesNotContain("QUOTE_STALE");
        }
    }

    @Test
    @DisplayName("AC6 WOLV 从未有报价 → 近期需关注、较远计入未判断（5）；手动 9.00 → 两行价内 1.00（10.00%），未判断消失（6）")
    void ac6_noQuoteThenManual() {
        scenarioData(NOW_D);
        n("W1", "STO", 1, "WOLV", D31, "10", "PUT");
        n("W2", "STO", 1, "WOLV", JAN15, "10", "PUT");
        quotes(NOW_D, Q_D, "ZEXA", "48.00", "QRTV", "33.00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 W1 N2 N1 N8 | N4 N3 | 1/0/0");
        assertThat(line(row(a, "W1"))).isEqualTo("3 天后到期（3 个交易日）; 没有标的报价，无法判断价内 / 价外; null; "
                + "若被指派：付 1,000.00，买入 100 股; null; []; [NO_QUOTE]");
        assertThat(unjudgedLabel(a)).isEqualTo("另有 1 个较远到期的空头未判断价内 / 价外：没有报价 1 个");

        overrideUnderlying("WOLV", "9.00");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 W1 N2 N1 N8 W2 | N4 N3 | 0/0/0");
        for (String n : List.of("W1", "W2")) {
            assertThat(row(a, n).get("moneynessLabel").asText()).isEqualTo("价内 1.00（10.00%）");
            assertThat(row(a, n).get("quote").get("label").asText()).isEqualTo("WOLV 9.00（手动，12-28 11:05）");
            assertThat(row(a, n).get("quote").get("source").asText()).isEqualTo("MANUAL");
        }
        assertThat(unjudgedLabel(a)).isNull();
    }

    @Test
    @DisplayName("AC7 乙 N7：11:05 今天到期、价外 3.00（6.67%）；16:30 到期待确认；17:30 今天到期，待处理；12-29 09:00 已过期 1 天，待处理")
    void ac7_expirationDay() {
        scenarioD();
        JsonNode a = alerts(YI);
        assertThat(board(a)).isEqualTo("N7 | - | 0/0/0");
        assertThat(line(row(a, "N7"))).isEqualTo("今天到期; 价外 3.00（6.67%）; ZEXA 48.00（12-28 10:45）; "
                + "若被指派：付 4,500.00，买入 100 股; null; []; [EXPIRES_TODAY]");
        for (String[] x : new String[][] {{"2026-12-28T16:30", "到期待确认"}, {"2026-12-28T17:30", "今天到期，待处理"},
                {"2026-12-29T09:00", "已过期 1 天，待处理"}}) {
            setNow(x[0]);
            a = alerts(YI);
            assertThat(board(a)).as(x[0]).isEqualTo("N7 | - | 0/0/0");
            assertThat(row(a, "N7").get("statusLabel").asText()).as(x[0]).isEqualTo(x[1]);
        }
    }

    @Test
    @DisplayName("AC7 只有 N6：12-24 10:05 今天到期、今天 13:00 提前收盘、价外 2.00（10.00%）；15:00 报价 13:00 → 不标已过期")
    void ac7_earlyCloseDay() {
        plainAccount("2026-12-24T09:35");
        n("N6", "STO", 1, "IXQZ", "2026-12-24", "20", "PUT");
        quotes("2026-12-24T10:05", "2026-12-24T09:50", "IXQZ", "22.00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 | - | 0/0/0");
        assertThat(line(row(a, "N6"))).isEqualTo("今天到期; 价外 2.00（10.00%）; IXQZ 22.00（12-24 09:50）; "
                + "若被指派：付 2,000.00，买入 100 股; null; [今天 13:00 提前收盘]; [EXPIRES_TODAY]");
        assertThat(row(a, "N6").get("earlyCloseTime").asText()).isEqualTo("13:00");

        quotes("2026-12-24T15:00", "2026-12-24T13:00", "IXQZ", "22.00");
        a = alerts(JIA);
        assertThat(line(row(a, "N6"))).startsWith("今天到期; ").contains("[今天 13:00 提前收盘]");
        assertThat(row(a, "N6").get("quote").get("stale").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("AC8 丙 ZEXA 39.00、现金未定：X1 每张价外 32.00（6.40%）需关注，X2 X3 未判断；42.00 → X1 X2 每张价内 4.00（0.80%），X3 未判断")
    void ac8_adjustedCashPending() {
        String c = scenarioBing(false);
        quotes(NOW_D, Q_D, "ZEXA", "39.00");
        JsonNode a = alerts(c);
        assertThat(board(a)).isEqualTo("X1 | - | 0/0/2");
        assertThat(line(row(a, "X1"))).isEqualTo("3 天后到期（3 个交易日）; 每张价外 32.00（6.40%）; "
                + "ZEXA 39.00（12-28 10:45）; 若被指派：交出 12 股; null; [按交割物, 交割现金未定]; "
                + "[DELIVERABLE_CASH_PENDING]");
        assertThat(unjudgedLabel(a)).isEqualTo("另有 2 个较远到期的空头未判断价内 / 价外：交割现金未定 2 个");
        assertThat(row(a, "X1").get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金）");
        assertThat(row(a, "X1").get("coveredShares").asInt()).isEqualTo(12);

        quotes("2026-12-28T11:07", Q_D, "ZEXA", "42.00");
        a = alerts(c);
        assertThat(board(a)).isEqualTo("X1 X2 | - | 0/0/1");
        for (String x : List.of("X1", "X2")) {
            assertThat(row(a, x).get("moneynessLabel").asText()).isEqualTo("每张价内 4.00（0.80%）");
            assertThat(values(row(a, x).get("tags"), "label")).containsExactly("按交割物", "交割现金未定");
        }
        assertThat(unjudgedLabel(a)).isEqualTo("另有 1 个较远到期的空头未判断价内 / 价外：交割现金未定 1 个");
    }

    @Test
    @DisplayName("AC8 ZEXA 39.00、三个合约现金 5.00：X1 每张价外 27.00（5.40%）在 7 天内到期，X3 每张价内 27.00（5.40%）需关注，X2 不列出")
    void ac8_adjustedCashSet() {
        String c = scenarioBing(false);
        quotes(NOW_D, Q_D, "ZEXA", "39.00");
        deliverableCash(D31, "CALL", "5.00");
        deliverableCash(JAN15, "CALL", "5.00");
        deliverableCash(JAN15, "PUT", "5.00");
        JsonNode a = alerts(c);
        assertThat(board(a)).isEqualTo("X3 | X1 | 0/0/0");
        assertThat(row(a, "X1").get("moneynessLabel").asText()).isEqualTo("每张价外 27.00（5.40%）");
        assertThat(line(row(a, "X3"))).isEqualTo("18 天后到期（13 个交易日）; 每张价内 27.00（5.40%）; "
                + "ZEXA 39.00（12-28 10:45）; 若被指派：付 500.00，买入 12 股; null; [按交割物]; [IN_THE_MONEY]");
    }

    @Test
    @DisplayName("AC9 作废 N6 → 需关注 N2 N1 N8（3）；删除该作废 → N6 重新出现（4）")
    void ac9_disappearsAndReturns() {
        scenarioD();
        expire("IXQZ", "2026-12-24", "20", "PUT", "EXP6");
        assertThat(board(JIA)).isEqualTo("N2 N1 N8 | N4 N3 | 0/0/0");
        deleteTrade("EXP6");
        assertThat(board(JIA)).isEqualTo(D_BOARD);
    }

    @Test
    @DisplayName("AC10 全部账户：N6 N7 N2 N1 N8（5）| N4 N3，每行带账户名；没有持仓的账户 → 空、0、label null")
    void ac10_allAccountsAndEmpty() {
        scenarioD();
        JsonNode a = alerts(ALL);
        assertThat(board(a)).isEqualTo("N6 N7 N2 N1 N8 | N4 N3 | 0/0/0");
        assertThat(a.get("attentionCount").asInt()).isEqualTo(5);
        assertThat(values(a.get("attention"), "accountName")).containsExactly("甲", "乙", "甲", "甲", "甲");
        assertThat(values(a.get("upcoming"), "accountName")).containsExactly("甲", "甲");

        String empty = createAccount("空账户");
        JsonNode e = alerts(empty);
        assertThat(board(e)).isEqualTo("- | - | 0/0/0");
        assertThat(e.get("totalCount").asInt()).isZero();
        assertThat(unjudgedLabel(e)).isNull();
    }
}
