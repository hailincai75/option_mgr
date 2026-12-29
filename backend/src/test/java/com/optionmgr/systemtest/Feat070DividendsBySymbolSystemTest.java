package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for the backend part of FEAT-070 (acceptance 1–6, 9; pages and MCP:
 * e2e/tests/feat-070-dividends-by-symbol.spec.ts). Scenario J: {@link Feat068DividendsInterestSystemTestBase}. Every
 * {@code summary(…)} checks {@code symbolTable} against {@code symbolRanking} and the top-level {@code dividends}. Rows
 * read "symbol count realized dividends"; cards "account symbol realized dividends unrealized total".
 */
@DisplayName("FEAT-070 按标的显示股息：后端")
class Feat070DividendsBySymbolSystemTest extends Feat068DividendsInterestSystemTestBase {

    @Test
    @DisplayName("AC1 全部：四行、次序、完整 symbolTable = 契约示例；仍为 2 笔 +98.70，图只有 ZEXA、QRTV；股息 70.00，累计 +246.90")
    void ac1_table() {
        scenarioJ();
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(p.get("symbolTable")).isEqualTo(parse("""
                [ { "symbol": "ZEXA", "closedCount": 1, "realizedPnl": "68.70",
                    "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "45.00" },
                  { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "30.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 1, "realizedPnl": "30.00" }, "dividends": "12.00" },
                  { "symbol": "MNOX", "closedCount": 0, "realizedPnl": "0.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "8.00" },
                  { "symbol": null, "closedCount": 0, "realizedPnl": "0.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" }, "dividends": "5.00" } ]"""));
        assertThat(p.get("closedCount").asInt() + " " + p.get("realizedPnlTotal").asText()).isEqualTo("2 98.70");
        assertThat(ranking(p)).containsExactly("ZEXA 1 68.70", "QRTV 1 30.00");
        assertThat(income3(p)).isEqualTo("70.00 3.20 -25.00");
        assertThat(p.get("allTime").get("total").get("pnl").asText()).isEqualTo("246.90");
        assertThat(summary(JIA, "")).as("without range").isEqualTo(p);
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("AC2 + AC3 跟随范围：12-24 ~ 12-28 四行、股息 25.00；12-21 ~ 12-23 只有 ZEXA 0 笔 45.00；12-14 ~ 12-18 只有 QRTV、没有股息")
    void ac2ac3_ranges() {
        scenarioJ();
        JsonNode p = summary(JIA, custom("2026-12-24", "2026-12-28"));
        assertThat(table(p)).containsExactly("ZEXA 1 68.70 null", "QRTV 0 0.00 12.00", "MNOX 0 0.00 8.00", "null 0 0.00 5.00");
        assertThat(p.get("closedCount").asInt() + " " + p.get("realizedPnlTotal").asText() + " " + income3(p))
                .isEqualTo("1 68.70 25.00 null null");
        p = summary(JIA, custom("2026-12-21", "2026-12-23"));
        assertThat(table(p)).containsExactly("ZEXA 0 0.00 45.00");
        assertThat(p.get("closedCount").asInt()).isZero();
        assertThat(p.get("symbolRanking")).isEmpty();
        p = summary(JIA, custom("2026-12-14", "2026-12-18"));
        assertThat(table(p)).containsExactly("QRTV 1 30.00 null");
        assertThat(p.get("dividends").isNull()).isTrue();
    }

    @Test
    @DisplayName("AC4 策略卡片：只有 ZEXA，完整内容 = 契约示例；MNOX 那笔改为 ZEXA → 53.00、+221.70，表里没有 MNOX，合计仍 70.00")
    void ac4_card() {
        scenarioJ();
        JsonNode groups = okAs(JIA, UNDERLYING).get("groups");
        assertThat(groups).hasSize(1);
        assertThat(groups.get(0)).isEqualTo(parse("""
                { "accountId": 1, "accountName": "测试甲", "symbol": "ZEXA",
                  "realized": { "closedCount": 1, "realizedPnl": "68.70",
                    "option": { "closedCount": 1, "realizedPnl": "68.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                  "dividends": "45.00", "marketValue": "5100.00", "unrealizedPnl": "100.00", "totalPnl": "213.70", "netPremium": null,
                  "optionPositionCount": 0, "hasStockPosition": true,
                  "includedCount": 1, "noQuoteCount": 0, "expiredPendingCount": 0, "excludedLabel": null }"""));
        okPutBody(ids.get("D-MNOX"), withSymbol(transferJson("DIVIDEND", "8.00", "2026-12-24T10:00", null), "ZEXA"));
        assertThat(cards(JIA)).containsExactly("1 ZEXA 68.70 53.00 100.00 221.70");
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(table(p)).containsExactly("ZEXA 1 68.70 53.00", "QRTV 1 30.00 12.00", "null 0 0.00 5.00");
        assertThat(p.get("dividends").asText()).isEqualTo("70.00");
    }

    @Test
    @DisplayName("AC5 全部账户：ZEXA 股息 47.00（两个账户合并）、合计 72.00、仍为 2 笔 +98.70；卡片仍只有甲的 ZEXA 45.00；乙没有卡片")
    void ac5_allAccounts() {
        scenarioJ();
        JsonNode p = summary(ALL, "?range=ALL");
        assertThat(table(p)).containsExactly("ZEXA 1 68.70 47.00", "QRTV 1 30.00 12.00", "MNOX 0 0.00 8.00", "null 0 0.00 5.00");
        assertThat(p.get("closedCount").asInt() + " " + p.get("realizedPnlTotal").asText() + " " + p.get("dividends").asText())
                .isEqualTo("2 98.70 72.00");
        assertThat(cards(ALL)).containsExactly("1 ZEXA 68.70 45.00 100.00 213.70");
        assertThat(cards(YI)).isEmpty();
        assertThat(table(summary(YI, "?range=ALL"))).containsExactly("ZEXA 0 0.00 2.00");
        // acceptance 9: the values get_period_pnl takes from this endpoint
        assertThat(income3(okAs(YI, PNL + days("2026-12-01", "2026-12-29")))).isEqualTo("2.00 1.80 null");
        assertThat(income3(okAs(JIA, PNL + days("2026-10-01", "2026-12-29")))).isEqualTo("70.00 3.20 -25.00");
    }

    @Test
    @DisplayName("AC6 后端部分：录入 20.00 zexa → 响应 = 契约示例（id 11、流水 16）；ZEXA 股息 65.00；累计 +266.90，净投入不变")
    void ac6_entry() {
        scenarioJ();
        assertThat(okPost(withSymbol(transferJson("DIVIDEND", "20.00", "2026-12-28T09:30", null), "zexa"))).isEqualTo(parse("""
                { "id": 11, "type": "DIVIDEND", "symbol": "ZEXA", "amount": "20.00", "occurredAt": "2026-12-28T14:30:00Z",
                  "occurredAtLocal": "2026-12-28T09:30:00", "remark": null, "ledgerEntryId": 16, "createdAt": "2026-12-29T15:05:00Z" }"""));
        assertThat(table(summary(JIA, "?range=ALL")).get(0)).isEqualTo("ZEXA 1 68.70 65.00");
        assertThat(cumulative(JIA)).isEqualTo("266.90");
        assertThat(netAndPnl(history(JIA), LAST)).containsExactly("2026-12-28 10266.90 10000.00 266.90");
    }

    @Test
    @DisplayName("AC10 没有股息：symbolTable = symbolRanking，每行股息 null；卡片股息 null、合计 = 已实现 + 未实现（有利息也一样）")
    void ac10_noDividends() {
        scenarioHAsDeposit();
        JsonNode p = summary(JIA, "?range=ALL");
        assertThat(table(p)).containsExactly("ZEXA 1 68.70 null");
        assertThat(income3(p)).isEqualTo("null 3.20 -25.00");
        assertThat(cards(JIA)).containsExactly("1 ZEXA 68.70 null 100.00 168.70");
    }

    // ============================================================================================== 边界

    @Test
    @DisplayName("只有股息的标的：按股息从高到低（按数值，不按文字），相同时按代码；同一标的多笔合并；未填标的最后，金额最大也在最后")
    void orderOfDividendOnlySymbols() {
        setNow(NOW_G);
        dividend(null, "500.00", "2026-12-28T10:00");
        for (String[] d : new String[][] {{"QRTV", "9.00"}, {"MNOX", "10.00"}, {"ZEXA", "4.00"}, {"IXQZ", "9.00"},
            {"ZEXA", "6.00"}, {"ZEXA1", "9.00"}}) {
            dividend(d[0], d[1], "2026-12-28T10:00");
        }
        assertThat(table(summary(JIA, "?range=ALL"))).containsExactly("MNOX 0 0.00 10.00", "ZEXA 0 0.00 10.00",
                "IXQZ 0 0.00 9.00", "QRTV 0 0.00 9.00", "ZEXA1 0 0.00 9.00", "null 0 0.00 500.00");
        assertThat(cards(JIA)).isEmpty();
    }

    @Test
    @DisplayName("只有未填标的的股息：一行 null；不归入任何卡片")
    void onlyWithoutSymbol() {
        setNow(NOW_G);
        depositId("6000.00", "2026-12-14T09:35");
        buyId("ZEXA", 100, "5000.00", "2026-12-14T09:40");
        dividend(null, "5.00", "2026-12-28T10:00");
        assertThat(table(summary(JIA, "?range=ALL"))).containsExactly("null 0 0.00 5.00");
        // never quoted: unrealized null
        assertThat(cards(JIA)).containsExactly("1 ZEXA 0.00 null null 0.00");
        dividend("ZEXA", "7.00", "2026-12-28T10:00");
        assertThat(cards(JIA)).as("无报价：合计 = 已实现 + 股息").containsExactly("1 ZEXA 0.00 7.00 null 7.00");
    }

    @Test
    @DisplayName("合股后：填 ZEXA 的股息进 ZEXA 卡片（含 ZEXA1 期权）；填 ZEXA1 的不自动合并，表里单独一行；ZEXA1 平仓后仍归 ZEXA 行")
    void adjustedContract() {
        scenarioPWithSplit();
        dividend("ZEXA", "3.00", "2026-12-08T09:30");
        dividend(NEW, "2.00", "2026-12-08T09:31");
        assertThat(okAs(ACC2, UNDERLYING).get("groups")).hasSize(1);
        JsonNode card = okAs(ACC2, UNDERLYING).get("groups").get(0);
        assertThat(card.get("symbol").asText() + " " + card.get("dividends").asText()).isEqualTo("ZEXA 3.00");
        assertThat(table(summary(ACC2, "?range=ALL"))).containsExactly("ZEXA 0 0.00 3.00", "ZEXA1 0 0.00 2.00");
        closeId("BTC", NEW, EXP, "5", "CALL", "10.80", "2026-12-08T09:45");
        assertThat(table(summary(ACC2, "?range=ALL"))).containsExactly("ZEXA 1 3.00 3.00", "ZEXA1 0 0.00 2.00");
    }
}
