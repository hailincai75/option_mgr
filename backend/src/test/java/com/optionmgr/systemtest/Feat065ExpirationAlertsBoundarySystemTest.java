package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA boundary tests for FEAT-065 到期 / 指派提醒: quote staleness (rule 4), rounding, phases, early close, ad-hoc
 * closures, manual and index prices, adjusted contracts, 全部账户, errors, and "nothing else changes". Helpers and the
 * contract shape check: {@link Feat065ExpirationAlertsSystemTestBase}.
 */
@DisplayName("FEAT-065 到期 / 指派提醒：边界与错误")
class Feat065ExpirationAlertsBoundarySystemTest extends Feat065ExpirationAlertsSystemTestBase {

    // ============================================================================================== 报价已过期

    @Test
    @DisplayName("交易时段：正好 90 分钟不算过期，多 1 秒算；手动价按录入时间同样判断")
    void ninetyMinutes() {
        scenarioD();
        assertThat(staleAt("2026-12-28T12:15:00", "N1")).isFalse();
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N8 | N4 N3 | 0/0/0");
        assertThat(staleAt("2026-12-28T12:15:01", "N1")).isTrue();
        assertThat(board(JIA)).as("N5 becomes undetermined, N3 needs attention, N8 stays listed")
                .isEqualTo("N6 N2 N1 N3 N8 | N4 | 0/1/0");

        setNow("2026-12-28T12:20:00");
        overrideUnderlying("ZEXA", "48.00");
        assertThat(staleAt("2026-12-28T13:50:00", "N1")).isFalse();
        assertThat(staleAt("2026-12-28T13:50:01", "N1")).isTrue();
    }

    @Test
    @DisplayName("收盘后：报价正好在收盘前 30 分钟（15:30）不算过期，15:29:59 算；次日 09:29:59 前不变，09:30 开盘后旧报价过期")
    void thirtyMinutesBeforeClose() {
        scenarioData("2026-12-28T15:45");
        quotes("2026-12-28T15:45", "2026-12-28T15:30:00", "ZEXA", "48.00", "QRTV", "33.00");
        assertThat(staleAt("2026-12-28T15:59:59", "N1")).isFalse();
        assertThat(staleAt("2026-12-28T16:00:00", "N1")).isFalse();
        assertThat(staleAt("2026-12-28T23:59:59", "N1")).isFalse();
        assertThat(staleAt("2026-12-29T09:29:59", "N1")).isFalse();
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N5 N8 | N4 N3 | 0/0/0");
        assertThat(staleAt("2026-12-29T09:30:00", "N1")).isTrue();
        assertThat(board(JIA)).as("known limitation: before the first pull of the day")
                .isEqualTo("N6 N2 N1 N3 N5 N8 | N4 | 0/0/0");
        quotes("2026-12-29T10:00", "2026-12-29T09:45", "ZEXA", "48.00", "QRTV", "33.00");
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N5 N8 | N4 N3 | 0/0/0");
    }

    @Test
    @DisplayName("15:29:59 的报价：15:59:59 前不算过期，16:00:00 起算过期")
    void justOverThirtyMinutes() {
        scenarioData("2026-12-28T15:45");
        quotes("2026-12-28T15:45", "2026-12-28T15:29:59", "ZEXA", "48.00", "QRTV", "33.00");
        assertThat(staleAt("2026-12-28T15:59:59", "N1")).isFalse();
        assertThat(staleAt("2026-12-28T16:00:00", "N1")).isTrue();
    }

    @Test
    @DisplayName("提前收盘日 13:00：12:30 的报价当天收盘后、节日、周末、周一 09:30 前都不过期，周一开盘后过期；12:29:59 从 13:00 起过期")
    void earlyCloseWeekendHoliday() {
        plainAccount("2026-12-24T09:35");
        n("P", "STO", 1, "ZEXA", D31, "50", "PUT");
        quotes("2026-12-24T12:40", "2026-12-24T12:30:00", "ZEXA", "48.00");
        for (String now : List.of("2026-12-24T12:59:59", "2026-12-24T13:00:00", "2026-12-24T16:30:00",
                "2026-12-25T11:00:00", "2026-12-26T11:00:00", "2026-12-27T11:00:00", "2026-12-28T09:29:59")) {
            assertThat(staleAt(now, "P")).as(now).isFalse();
        }
        assertThat(staleAt("2026-12-28T09:30:00", "P")).isTrue();

        quotes("2026-12-24T12:45", "2026-12-24T12:29:59", "ZEXA", "48.00");
        assertThat(staleAt("2026-12-24T12:59:59", "P")).isFalse();
        assertThat(staleAt("2026-12-24T13:00:00", "P")).isTrue();
        assertThat(staleAt("2026-12-26T11:00:00", "P")).isTrue();
    }

    @Test
    @DisplayName("周五收盘的报价：周六、周日、周一开盘前不算过期；DTE 按日历天、剩余交易日另计")
    void ordinaryWeekend() {
        plainAccount("2026-12-18T15:50");
        ObjectNode body = trade("STO", 1, "ZEXA", D31, "50", "PUT", "100.00", "2026-12-18T10:00");
        assertThat(post(TRADES, body.toString()).status()).isEqualTo(201);
        quotes("2026-12-18T16:20", "2026-12-18T16:00", "ZEXA", "51.00");
        String c = "ZEXA 2026-12-31 50 P";
        for (String now : List.of("2026-12-19T12:00", "2026-12-20T12:00", "2026-12-21T09:29")) {
            setNow(now);
            assertThat(board(JIA)).as("DTE > 7, 价外 and fresh at %s: not counted", now).isEqualTo("- | - | 0/0/0");
        }
        setNow("2026-12-21T09:30");
        assertThat(board(JIA)).isEqualTo("- | - | 0/1/0");
        quotes("2026-12-24T16:20", "2026-12-24T13:00", "ZEXA", "51.00");
        assertThat(row(JIA, c).get("statusLabel").asText()).isEqualTo("7 天后到期（4 个交易日）");
        setNow("2026-12-26T12:00");
        assertThat(row(JIA, c).get("statusLabel").asText()).isEqualTo("5 天后到期（4 个交易日）");
        assertThat(row(JIA, c).get("quote").get("stale").asBoolean()).isFalse();
    }

    @Test
    @DisplayName("临时休市日：当天不算交易时段，最近一次收盘跳过该日")
    void adhocClosureSkippedAsLastClose() {
        scenarioData("2026-12-28T15:45");
        quotes("2026-12-28T15:45", "2026-12-28T15:30", "ZEXA", "48.00", "QRTV", "33.00");
        fetchCalendar(finnhubCalendar("2026-12-29", CLOSURE_NAME));
        assertThat(staleAt("2026-12-29T11:00", "N1")).isFalse();
        assertThat(staleAt("2026-12-29T17:00", "N1")).isFalse();
        assertThat(staleAt("2026-12-30T09:29", "N1")).isFalse();
        assertThat(staleAt("2026-12-30T09:30", "N1")).isTrue();
    }

    @Test
    @DisplayName("没有提前收盘时间（按规则推算、无法识别、结束时间不早于 16:00）：按 16:00 判断，不显示提示")
    void noUsableEarlyCloseTime() {
        for (String hours : new String[] {null, "13:00", "09:30-16:00", "09:30-17:00"}) {
            reset();
            names.clear();
            setNow("2026-12-24T09:35");
            if (hours != null) {
                ObjectNode cal = finnhubCalendar();
                for (JsonNode h : cal.get("data")) {
                    if (h.get("atDate").asText().equals("2026-12-24")) {
                        ((ObjectNode) h).put("tradingHour", hours);
                    }
                }
                fetchCalendar(cal);
            }
            depositId("100000.00", "2026-12-01T10:00");
            n("N6", "STO", 1, "IXQZ", "2026-12-24", "20", "PUT");
            quotes("2026-12-24T14:29", "2026-12-24T13:00", "IXQZ", "22.00");
            JsonNode r = row(JIA, "N6");
            assertThat(r.get("earlyCloseTime").isNull()).as("tradingHour %s", hours).isTrue();
            assertThat(r.get("tags")).as("tradingHour %s", hours).isEmpty();
            assertThat(staleAt("2026-12-24T14:30:00", "N6")).as("tradingHour %s", hours).isFalse();
            assertThat(staleAt("2026-12-24T14:30:01", "N6")).as("still a session, 90 minutes; %s", hours).isTrue();
        }
    }

    // ============================================================================================== 价内 / 价外

    @Test
    @DisplayName("用未取整的值判断：5.001% 显示 5.00% 但不算接近；0.0001 价内显示 价内 0.0001（0.00%）；call / put 两个方向")
    void unroundedComparison() {
        plainAccount(NOW_D);
        transferInId("ZEXA", 100, "4500.00", "2026-12-01");
        n("C", "STO", 1, "ZEXA", D31, "50", "CALL");
        n("P", "STO", 1, "ZEXA", D31, "50", "PUT");
        // price, call label, call group, put label, put group
        String[][] cases = {
                {"47.5", "价外 2.50（5.00%）", "ATTENTION", "价内 2.50（5.00%）", "ATTENTION"},
                {"47.4995", "价外 2.5005（5.00%）", "UPCOMING", "价内 2.5005（5.00%）", "ATTENTION"},
                {"52.5", "价内 2.50（5.00%）", "ATTENTION", "价外 2.50（5.00%）", "ATTENTION"},
                {"52.5005", "价内 2.5005（5.00%）", "ATTENTION", "价外 2.5005（5.00%）", "UPCOMING"},
                {"50.0001", "价内 0.0001（0.00%）", "ATTENTION", "价外 0.0001（0.00%）", "ATTENTION"},
                {"50", "平值", "ATTENTION", "平值", "ATTENTION"}};
        for (String[] x : cases) {
            overrideUnderlying("ZEXA", x[0]);
            JsonNode a = alerts(JIA);
            assertThat(row(a, "C").get("moneynessLabel").asText()).as("call at %s", x[0]).isEqualTo(x[1]);
            assertThat(row(a, "C").get("group").asText()).as("call at %s", x[0]).isEqualTo(x[2]);
            assertThat(row(a, "P").get("moneynessLabel").asText()).as("put at %s", x[0]).isEqualTo(x[3]);
            assertThat(row(a, "P").get("group").asText()).as("put at %s", x[0]).isEqualTo(x[4]);
        }
    }

    @Test
    @DisplayName("手动价优先于自动价；清除后恢复自动价")
    void manualPriceWins() {
        scenarioD();
        overrideUnderlying("ZEXA", "52.00");
        JsonNode a = alerts(JIA);
        assertThat(line(row(a, "N1"))).isEqualTo("3 天后到期（3 个交易日）; 价外 2.00（4.00%）; "
                + "ZEXA 52.00（手动，12-28 11:05）; 若被指派：付 5,000.00，买入 100 股; null; [接近行权价]; [NEAR_STRIKE]");
        assertThat(row(a, "N2").get("moneynessLabel").asText()).isEqualTo("价内 3.50（7.22%）");
        assertThat(deleteUnderlyingOverride("ZEXA").status()).isEqualTo(204);
        assertThat(row(JIA, "N1").get("moneynessLabel").asText()).isEqualTo("价内 2.00（4.00%）");
    }

    @Test
    @DisplayName("指数期权没有自动行情：空头需关注、多头在 7 天内到期；手动录入后可判断，金额带千位分隔")
    void indexOptions() {
        setNow(NOW_D);
        fetchCalendar(finnhubCalendar());
        depositId("900000.00", "2026-12-01T10:00");
        n("SP", "STO", 1, "SPX", D31, "7000", "PUT");
        n("LC", "BTO", 1, "SPX", D31, "7000", "CALL");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("SP | LC | 0/0/0");
        assertThat(values(row(a, "SP").get("reasons"), "code")).containsExactly("NO_QUOTE");
        assertThat(row(a, "LC").get("moneynessLabel").asText()).isEqualTo(NO_QUOTE_LABEL);
        assertThat(row(a, "LC").get("settlement").get("note").isNull()).isTrue();

        overrideUnderlying("SPX", "5800");
        a = alerts(JIA);
        assertThat(line(row(a, "SP"))).isEqualTo("3 天后到期（3 个交易日）; 价内 1,200.00（17.14%）; "
                + "SPX 5,800.00（手动，12-28 11:05）; 若被指派：付 700,000.00，买入 100 股; null; []; [IN_THE_MONEY]");
        assertThat(row(a, "SP").get("difference").asText()).isEqualTo("1200.00");
        assertThat(row(a, "SP").get("settlement").get("cashToPay").asText()).isEqualTo("700000.00");
    }

    // ============================================================================================== 范围

    @Test
    @DisplayName("较远多头不出现、不计入未判断（价内、无报价、过期都一样）；近期多头 put：若行权交出股票，平值也不进需关注")
    void longPositions() {
        plainAccount(NOW_D);
        n("FARC", "BTO", 1, "ZEXA", JAN15, "40", "CALL");
        n("FARW", "BTO", 1, "WOLV", JAN15, "10", "PUT");
        n("LP", "BTO", 2, "ZEXA", D31, "48", "PUT");
        quotes(NOW_D, Q_D, "ZEXA", "48.00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("- | LP | 0/0/0");
        assertThat(line(row(a, "LP"))).isEqualTo("3 天后到期（3 个交易日）; 平值; ZEXA 48.00（12-28 10:45）; "
                + "若行权：交出 200 股; null; [接近行权价]; []");
        setNow("2026-12-28T14:00");
        assertThat(board(JIA)).as("stale long: still not 需关注").isEqualTo("- | LP | 0/0/0");
        setNow("2026-12-31T10:00");
        a = alerts(JIA);
        assertThat(board(a)).as("今天到期 includes longs").isEqualTo("LP | - | 0/0/0");
        assertThat(values(row(a, "LP").get("reasons"), "code")).containsExactly("EXPIRES_TODAY");
    }

    @Test
    @DisplayName("DTE 7 / 8 分界：较远平值或接近行权价不列入，跨过午夜（美东）变为 7 天内后列入")
    void sevenDayBoundary() {
        scenarioD("47.00", "33.00");
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N8 | N4 N3 | 0/0/0");
        quotes("2026-12-28T16:20", "2026-12-28T16:00", "ZEXA", "47.00", "QRTV", "33.00");
        setNow("2026-12-28T23:59:59");
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N8 | N4 N3 | 0/0/0");
        setNow("2026-12-29T00:00:00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N5 N8 | N4 N3 | 0/0/0");
        assertThat(row(a, "N5").get("moneynessLabel").asText()).isEqualTo("平值");
        assertThat(row(a, "N5").get("statusLabel").asText()).startsWith("7 天后到期");
    }

    @Test
    @DisplayName("同一合约多次开仓：一行、张数合计、金额按整个持仓；平掉一批后按剩余张数")
    void severalLots() {
        plainAccount(NOW_D);
        n("P", "STO", 1, "ZEXA", D31, "50", "PUT");
        n("P", "STO", 2, "ZEXA", D31, "50", "PUT");
        quotes(NOW_D, Q_D, "ZEXA", "48.00");
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("P | - | 0/0/0");
        assertThat(row(a, "P").get("contracts").asInt()).isEqualTo(3);
        assertThat(row(a, "P").get("settlement").get("label").asText()).isEqualTo("若被指派：付 15,000.00，买入 300 股");
        closeId("BTC", "ZEXA", D31, "50", "PUT", "210.00", "2026-12-28T11:00");
        assertThat(row(JIA, "P").get("settlement").get("label").asText())
                .isEqualTo("若被指派：付 10,000.00，买入 200 股");
    }

    // ============================================================================================== 到期日当天

    @Test
    @DisplayName("到期状态边界：15:59:59 / 16:00:00 / 17:29:59 / 17:30:00 / 23:59:59 / 次日 00:00；晚上 UTC 已是次日仍按美东")
    void phaseBoundaries() {
        scenarioD();
        String[][] cases = {
                {"2026-12-28T15:59:59", "TODAY", "今天到期"},
                {"2026-12-28T16:00:00", "TODAY_PENDING", "到期待确认"},
                {"2026-12-28T17:29:59", "TODAY_PENDING", "到期待确认"},
                {"2026-12-28T17:30:00", "TODAY_EXPIRABLE", "今天到期，待处理"},
                {"2026-12-28T23:59:59", "TODAY_EXPIRABLE", "今天到期，待处理"},
                {"2026-12-29T00:00:00", "EXPIRED", "已过期 1 天，待处理"}};
        for (String[] x : cases) {
            setNow(x[0]);
            JsonNode r = row(YI, "N7");
            assertThat(r.get("phase").asText() + " " + r.get("statusLabel").asText()).as(x[0])
                    .isEqualTo(x[1] + " " + x[2]);
        }
    }

    @Test
    @DisplayName("提前收盘日：状态仍按 16:00 / 17:30（Q122），提示当天一直显示，前一天和次日不显示")
    void earlyCloseKeepsBookkeepingTimes() {
        plainAccount("2026-12-23T10:05");
        n("N6", "STO", 1, "IXQZ", "2026-12-24", "20", "PUT");
        quotes("2026-12-23T10:05", "2026-12-23T09:50", "IXQZ", "22.00");
        String[][] cases = {{"2026-12-23T11:00", "1 天后到期（1 个交易日）", "null"},
                {"2026-12-24T09:00", "今天到期", "13:00"}, {"2026-12-24T14:00", "今天到期", "13:00"},
                {"2026-12-24T16:00", "到期待确认", "13:00"}, {"2026-12-24T17:30", "今天到期，待处理", "13:00"},
                {"2026-12-25T09:00", "已过期 1 天，待处理", "null"}};
        for (String[] x : cases) {
            setNow(x[0]);
            JsonNode r = row(JIA, "N6");
            assertThat(r.get("statusLabel").asText()).as(x[0]).isEqualTo(x[1]);
            assertThat(String.valueOf(text(r.get("earlyCloseTime")))).as(x[0]).isEqualTo(x[2]);
        }
    }

    // ============================================================================================== 临时休市日到期

    @Test
    @DisplayName("到期日是临时休市日：DTE 按录入的到期日、加标签；调整到 12-30 后重新判断；当天与过期后标签保留")
    void adhocClosureExpiration() {
        scenarioD();
        fetchCalendar(finnhubCalendar(D31, CLOSURE_NAME));
        JsonNode a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N2 N1 N8 | N4 N3 | 0/0/0");
        for (String n : List.of("N1", "N2", "N4")) {
            assertThat(values(row(a, n).get("tags"), "label")).as(n).contains("临时休市");
            assertThat(row(a, n).get("adhocClosureEventName").asText()).isEqualTo(CLOSURE_NAME);
            assertThat(row(a, n).get("statusLabel").asText()).as(n).isEqualTo("3 天后到期（2 个交易日）");
        }
        assertThat(values(row(a, "N2").get("tags"), "label")).containsExactly("临时休市", "接近行权价");
        assertThat(values(row(a, "N3").get("tags"), "label")).isEmpty();

        Resp r = post(TRADES + "/expiration-adjustments", "{\"symbol\":\"ZEXA\",\"expirationDate\":\"" + D31
                + "\",\"strike\":\"50\",\"optionType\":\"PUT\",\"newExpirationDate\":\"2026-12-30\",\"note\":null}");
        assertThat(r.status()).as("adjust -> %s", r.body()).isEqualTo(200);
        names.put("ZEXA 2026-12-30 50 P", "N1b");
        a = alerts(JIA);
        assertThat(board(a)).isEqualTo("N6 N1b N2 N8 | N4 N3 | 0/0/0");
        assertThat(row(a, "N1b").get("statusLabel").asText()).isEqualTo("2 天后到期（2 个交易日）");
        assertThat(row(a, "N1b").get("tags")).isEmpty();

        setNow("2026-12-31T10:00");
        assertThat(row(JIA, "N2").get("statusLabel").asText()).isEqualTo("今天到期");
        assertThat(row(JIA, "N2").get("earlyCloseTime").isNull()).isTrue();
        setNow("2027-01-02T10:00");
        JsonNode expired = row(JIA, "N2");
        assertThat(line(expired)).isEqualTo("已过期 2 天，待处理; null; null; null; null; [临时休市]; [EXPIRED]");
    }

    // ============================================================================================== 调整后合约

    @Test
    @DisplayName("近期调整后 put 现金未定：按 0 计算仍在需关注并标未定；设 40.00 → 每张价外 8.00（1.60%）接近行权价；清空后恢复")
    void adjustedNearPut() {
        String c = scenarioBing(true);
        quotes(NOW_D, Q_D, "ZEXA", "39.00");
        JsonNode a = alerts(c);
        assertThat(board(a)).isEqualTo("X1 X4 | - | 0/0/2");
        assertThat(line(row(a, "X4"))).isEqualTo("3 天后到期（3 个交易日）; 每张价内 32.00（6.40%）; "
                + "ZEXA 39.00（12-28 10:45）; 若被指派：付 500.00，买入 12 股; null; [按交割物, 交割现金未定]; "
                + "[IN_THE_MONEY, DELIVERABLE_CASH_PENDING]");
        deliverableCash(D31, "PUT", "40.00");
        a = alerts(c);
        assertThat(row(a, "X4").get("moneynessLabel").asText()).isEqualTo("每张价外 8.00（1.60%）");
        assertThat(values(row(a, "X4").get("tags"), "label")).containsExactly("接近行权价", "按交割物");
        deliverableCash(D31, "PUT", null);
        assertThat(row(c, "X4").get("moneynessLabel").asText()).isEqualTo("每张价内 32.00（6.40%）");
    }

    @Test
    @DisplayName("较远调整后合约的未判断原因按顺序只计一次：没有报价 > 报价已过期 > 现金未定；call 价内即使过期、现金未定也照列")
    void adjustedUnjudgedPrecedence() {
        String c = scenarioBing(false);
        JsonNode a = alerts(c);
        assertThat(board(a)).isEqualTo("X1 | - | 2/0/0");
        assertThat(values(row(a, "X1").get("reasons"), "code")).containsExactly("NO_QUOTE", "DELIVERABLE_CASH_PENDING");
        assertThat(values(row(a, "X1").get("tags"), "label")).as("按交割物 needs a price").containsExactly("交割现金未定");

        quotes(NOW_D, Q_D, "ZEXA", "39.00");
        setNow("2026-12-28T14:00");
        assertThat(board(c)).as("computed 价内 put X3 with cash pending is not listed").isEqualTo("X1 | - | 0/2/0");

        quotes("2026-12-28T14:05", Q_D, "ZEXA", "42.00");
        a = alerts(c);
        assertThat(board(a)).isEqualTo("X1 X2 | - | 0/1/0");
        assertThat(values(row(a, "X2").get("tags"), "label")).containsExactly("报价已过期", "按交割物", "交割现金未定");

        deliverableCash(JAN15, "PUT", "0.00");
        quotes("2026-12-28T14:07", "2026-12-28T13:50", "ZEXA", "39.00");
        a = alerts(c);
        assertThat(board(a)).as("cash 0.00 is determined: X3 is 价内").isEqualTo("X1 X3 | - | 0/0/1");
    }

    // ============================================================================================== 消失

    @Test
    @DisplayName("平仓、被指派、行权后该行消失；删除平仓后重新出现")
    void otherEventsRemoveRows() {
        scenarioD();
        ids.put("K2", closeId("BTC", "ZEXA", D31, "48.5", "CALL", "50.00", "2026-12-28T11:00"));
        assertThat(board(JIA)).isEqualTo("N6 N1 N8 | N4 N3 | 0/0/0");
        deleteTrade("K2");
        assertThat(board(JIA)).isEqualTo("N6 N2 N1 N8 | N4 N3 | 0/0/0");

        quotes("2026-12-28T16:20", "2026-12-28T16:00", "ZEXA", "48.00", "QRTV", "33.00");
        Resp r = post(ASSIGNMENTS, assignBody("ZEXA", D31, "50", "PUT", "2026-12-28").toString());
        assertThat(r.status()).as("assign N1 -> %s", r.body()).isEqualTo(201);
        assertThat(board(JIA)).isEqualTo("N6 N2 N8 | N4 N3 | 0/0/0");
        ObjectNode x = json.createObjectNode();
        x.put("symbol", "QRTV");
        x.put("expirationDate", D31);
        x.put("strike", "32");
        x.put("optionType", "CALL");
        x.put("contracts", 1);
        x.put("exerciseDate", "2026-12-28");
        x.put("exerciseFee", "0.00");
        x.putNull("note");
        r = post(TRADES + "/exercises", x.toString());
        assertThat(r.status()).as("exercise N4 -> %s", r.body()).isEqualTo(201);
        assertThat(board(JIA)).isEqualTo("N6 N2 N8 | N3 | 0/0/0");
    }

    // ============================================================================================== 全部账户、错误、只读

    @Test
    @DisplayName("ALL：每行与单账户逐字相同，相同合约不合并、按账户 id 排，个数与未判断为合计；改名后用新名称")
    void allEqualsSingleAccounts() {
        scenarioD();
        accountId = YI;
        n("N3", "STO", 1, "QRTV", "2027-01-04", "30", "PUT");
        n("W2", "STO", 1, "WOLV", JAN15, "10", "PUT");
        accountId = JIA;
        n("W2", "STO", 1, "WOLV", JAN15, "10", "PUT");
        setNow("2026-12-28T14:00");
        JsonNode all = alerts(ALL);
        assertThat(board(all)).isEqualTo("N6 N7 N2 N1 N3 N3 N8 | N4 | 2/1/0");
        assertThat(unjudgedLabel(all)).isEqualTo("另有 3 个较远到期的空头未判断价内 / 价外：没有报价 2 个、报价已过期 1 个");
        assertThat(values(all.get("attention"), "accountId")).containsExactly("1", "2", "1", "1", "1", "2", "1");
        List<JsonNode> single = new ArrayList<>();
        int unjudged = 0;
        for (String acc : List.of(JIA, YI)) {
            JsonNode a = alerts(acc);
            single.addAll(allRows(a));
            unjudged += a.get("unjudged").get("total").asInt();
        }
        assertThat(allRows(all)).as("rows byte for byte").containsExactlyInAnyOrderElementsOf(single);
        assertThat(all.get("unjudged").get("total").asInt()).isEqualTo(unjudged);

        renameAccount(YI, "乙改名");
        assertThat(values(alerts(ALL).get("attention"), "accountName")).contains("乙改名").doesNotContain("乙");
    }

    @Test
    @DisplayName("错误：没有请求头、abc、不存在的账户、其它 HTTP 方法")
    void errors() {
        scenarioD();
        assertErrorShape(noAccount(() -> get(ALERT_PATH)), 400, "ACCOUNT_REQUIRED", ALERT_PATH);
        assertErrorShape(getAs("abc", ALERT_PATH), 400, "BAD_REQUEST", ALERT_PATH);
        assertErrorShape(getAs("999", ALERT_PATH), 404, "ACCOUNT_NOT_FOUND", ALERT_PATH);
        for (HttpMethod m : List.of(HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE)) {
            assertErrorShape(exchange(m, ALERT_PATH, m == HttpMethod.DELETE ? null : "{}"), 405,
                    "METHOD_NOT_ALLOWED", ALERT_PATH);
        }
    }

    @Test
    @DisplayName("行情拉取失败不是错误：仍 200，用上次的价格；从未成功则没有报价")
    void failedPullIsNotAnError() {
        scenarioData(NOW_D);
        quotes(NOW_D, Q_D, "ZEXA", "48.00");
        assertThat(board(JIA)).as("QRTV never quoted").isEqualTo("N6 N2 N1 N3 | N4 | 1/0/0");
        quotes("2026-12-28T11:30", Q_D);
        JsonNode a = alerts(JIA);
        assertThat(row(a, "N1").get("quote").get("label").asText()).isEqualTo("ZEXA 48.00（12-28 10:45）");
        assertThat(row(a, "N1").get("quote").get("stale").asBoolean()).as("a failed pull alone is not 已过期").isFalse();
    }

    @Test
    @DisplayName("只读：查询提醒不写任何表、不请求行情源，其它接口（MCP 使用的）响应逐字不变；持仓行没有新字段")
    void nothingElseChanges() {
        scenarioD();
        accounts.add(YI);
        List<String> others = List.of(UNREALIZED, GREEKS, UNDERLYING, STATUS, "/api/option-rolls/chains",
                "/api/account-value-history", "/api/adhoc-closure-alerts");
        clearRequests();
        Map<String, Object> before = snapshot();
        others.forEach(p -> before.put(p, okAs(JIA, p)));
        for (String acc : List.of(JIA, YI, ALL)) {
            alerts(acc);
        }
        Map<String, Object> after = snapshot();
        others.forEach(p -> after.put(p, okAs(JIA, p)));
        assertThat(after).isEqualTo(before);
        assertThat(requests()).as("no quote source is called").isEmpty();

        List<String> positionFields = fieldNames(okAs(JIA, OPTION_POSITIONS).get("positions").get(0));
        assertThat(positionFields).doesNotContain("moneyness", "moneynessLabel", "nearStrike", "settlement", "phase",
                "reasons", "tags", "earlyCloseTime");
    }
}
