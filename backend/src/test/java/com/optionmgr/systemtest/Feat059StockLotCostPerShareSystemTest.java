package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * QA system tests for FEAT-059 股票批次明细显示每股成本和现价 (docs/requirements/FEAT-059-stock-lot-cost-price.md,
 * contract docs/api/FEAT-059.md): {@code GET /api/stock-positions} {@code lots[].costPerShare} = remainingCost ÷
 * remainingShares, HALF_UP 4 decimals, string, always present, equal to the FEAT-054 lot-choices value. The lot price is
 * the row's {@code quote.price}. Expected numbers are literals worked out by hand, not taken from the implementation.
 *
 * <p>Scenario (fictional ZZQ / QXV, today 2026-11-16, no option positions; ZZQ 8.65 from the 10:00 pull, QXV never quoted):
 * <pre>
 *  甲账户 (1)  S1 转入 ZZQ 100 950.00 (10-01) · S2 BUY ZZQ 150 1,250.65 (11-03 10:00) · S3 BUY QXV 10 125.00 (11-04 10:00)
 *  乙账户 (2)  S4 BUY ZZQ 80 700.00 (11-05 10:00)
 * </pre>
 */
@DisplayName("FEAT-059 股票批次的每股成本")
class Feat059StockLotCostPerShareSystemTest extends Feat048LotUnrealizedSystemTestBase {

    private static final String S1 = "S1 100 950.00 9.5000 865.00 -85.00 -8.95";
    private static final String S2 = "S2 150 1250.65 8.3377 1297.50 46.85 3.75";
    private static final String S4 = "S4 80 700.00 8.7500 692.00 -8.00 -1.14";

    /** {@code extraA} runs in 甲 after its scenario trades, before the pull. Clock left at 2026-11-16 10:05, account 甲. */
    private void scenario(Runnable extraA) {
        setNow("2026-11-13T10:30");
        renameAccount(A, A_NAME);
        accountB = createAccount(B_NAME);
        assertThat(accountB).isEqualTo(B);
        accountId = A;
        depositId("50000.00", "2026-10-01T09:00");
        ids.put("S1", transferInId("ZZQ", 100, "950.00", "2026-10-01"));
        ids.put("S2", buyId("ZZQ", 150, "1250.65", "2026-11-03T10:00"));
        ids.put("S3", buyId("QXV", 10, "125.00", "2026-11-04T10:00"));
        if (extraA != null) {
            extraA.run();
        }
        accountId = B;
        depositId("20000.00", "2026-10-01T09:00");
        ids.put("S4", buyId("ZZQ", 80, "700.00", "2026-11-05T10:00"));
        accountId = A;
        sources().cboe("ZZQ", ok(cboeBody("ZZQ", "8.65", "2026-11-16 09:45:00", List.of()))).apply();
        tickAt("2026-11-16T10:00", "SCHEDULED");
        setNow("2026-11-16T10:05");
    }

    private String label(long tradeId) {
        for (Map.Entry<String, Long> e : ids.entrySet()) {
            if (e.getValue() == tradeId) {
                return e.getKey();
            }
        }
        return "#" + tradeId;
    }

    /** "label remainingShares remainingCost costPerShare marketValue unrealizedPnl percent" per lot; checks the shape. */
    private List<String> lots(JsonNode row) {
        List<String> out = new ArrayList<>();
        for (JsonNode l : row.get("lots")) {
            assertThat(l.path("costPerShare").isTextual()).as("costPerShare is a string: %s", l).isTrue();
            out.add(label(l.get("tradeId").asLong()) + " " + l.get("remainingShares").asInt() + " "
                    + l.get("remainingCost").asText() + " " + l.get("costPerShare").asText() + " "
                    + text(l.get("marketValue")) + " " + text(l.get("unrealizedPnl")) + " "
                    + text(l.get("unrealizedPnlPercent")));
        }
        assertLotInvariants(row);
        return out;
    }

    /** "label remainingShares remainingCost costPerShare" per lot of a positions row or a lot-choices response. */
    private List<String> costs(JsonNode owner) {
        List<String> out = new ArrayList<>();
        owner.get("lots").forEach(l -> out.add(label(l.get("tradeId").asLong()) + " " + l.get("remainingShares").asInt()
                + " " + l.get("remainingCost").asText() + " " + l.path("costPerShare").asText()));
        return out;
    }

    /** The lots of {@code symbol} in 甲 are exactly {@code expected}, in the positions and in FEAT-054 lot-choices. */
    private void assertCostsEqualLotChoices(String symbol, String... expected) {
        assertThat(costs(stk(A, symbol))).as("positions %s", symbol).containsExactly(expected);
        assertThat(costs(okAs(A, STOCK_TRADES + "/lot-choices?symbol=" + symbol + "&tradedAtLocal=2026-11-16T10:05")))
                .as("lot-choices %s", symbol).containsExactly(expected);
    }

    private void sellFromLot(String symbol, long lotId, int shares, String amount) {
        ObjectNode n = json.createObjectNode();
        n.put("type", "SELL");
        n.put("symbol", symbol);
        n.putArray("selectedLots").addObject().put("tradeId", lotId).put("shares", shares);
        n.put("amount", amount);
        n.put("tradedAtLocal", "2026-11-16T10:02");
        n.putNull("note");
        Resp r = post(STOCK_TRADES, n.toString());
        assertThat(r.status()).as("SELL %s -> %s", n, r.body()).isEqualTo(201);
    }

    @Test
    @DisplayName("AC1 / AC3 S1 9.5000、S2 8.3377，主行 8.8026；手动价 9.00 → 市值 900.00 / 1,350.00、每股成本不变；清除后恢复 8.65")
    void ac1_ac3() {
        scenario(null);
        JsonNode row = stk(A, "ZZQ");
        assertThat(row.get("averageCost").asText()).isEqualTo("8.8026");
        assertThat(row.get("quote").get("price").asText()).isEqualTo("8.65");
        assertThat(lots(row)).containsExactly(S1, S2);
        assertCostsEqualLotChoices("ZZQ", "S1 100 950.00 9.5000", "S2 150 1250.65 8.3377");

        overrideUnderlying("ZZQ", "9.00");
        row = stk(A, "ZZQ");
        assertThat(row.get("quote").get("price").asText()).isEqualTo("9.00");
        assertThat(row.get("quote").get("manual").asBoolean()).isTrue();
        assertThat(lots(row)).containsExactly("S1 100 950.00 9.5000 900.00 -50.00 -5.26",
                "S2 150 1250.65 8.3377 1350.00 99.35 7.94");

        assertThat(deleteUnderlyingOverride("ZZQ").status()).isBetween(200, 204);
        row = stk(A, "ZZQ");
        assertThat(row.get("quote").get("price").asText()).isEqualTo("8.65");
        assertThat(lots(row)).containsExactly(S1, S2);
    }

    @Test
    @DisplayName("AC2 指定 S2 卖出 147 股 1,270.00 → S2 剩 3 股 25.01、每股 8.3367、市值 25.95；S1 不变；与 lot-choices 一致")
    void ac2_partialSale() {
        scenario(null);
        sellFromLot("ZZQ", ids.get("S2"), 147, "1270.00");
        JsonNode row = stk(A, "ZZQ");
        assertThat(lots(row)).containsExactly(S1, "S2 3 25.01 8.3367 25.95 0.94 3.76");
        assertThat(row.get("averageCost").asText()).as("975.01 / 103").isEqualTo("9.4661");
        assertCostsEqualLotChoices("ZZQ", "S1 100 950.00 9.5000", "S2 3 25.01 8.3367");
    }

    @Test
    @DisplayName("AC4 QXV 无报价：每股成本照常 12.5000，现价 / 市值 / 未实现为 null、无报价")
    void ac4_noQuote() {
        scenario(null);
        JsonNode row = stk(A, "QXV");
        assertThat(row.get("quote").get("price").isNull()).isTrue();
        assertThat(lots(row)).containsExactly("S3 10 125.00 12.5000 null null null");
        assertThat(row.get("lots").get(0).get("unrealizedLabel").asText()).isEqualTo(NO_QUOTE_LABEL);
        assertCostsEqualLotChoices("QXV", "S3 10 125.00 12.5000");
    }

    @Test
    @DisplayName("AC5 全部账户：S1、S2 同验收 1，乙账户 S4 每股 8.7500、市值 692.00、未实现 −8.00")
    void ac5_allAccounts() {
        scenario(null);
        JsonNode all = stocksOf(ALL);
        assertThat(lots(stockRowOf(all, 1, "ZZQ"))).containsExactly(S1, S2);
        assertThat(lots(stockRowOf(all, 2, "ZZQ"))).containsExactly(S4);
        assertThat(lots(stockRowOf(all, 1, "QXV"))).containsExactly("S3 10 125.00 12.5000 null null null");
        assertThat(lots(stk(B, "ZZQ"))).containsExactly(S4);
    }

    @Test
    @DisplayName("边界 被指派得到的批次：3 张 8P 收 40.00、指派 300 股成本 2,360.00 → 每股 7.8667；指定卖出 100 股后剩 1,573.33 / 200 → 7.8667（7.86665 进位）；与 lot-choices 一致")
    void assignedLot() {
        scenario(() -> {
            openN("STO", 3, "ZZQ", "2026-11-13", "8", "PUT", "40.00", "2026-11-12T10:30");
            setNow("2026-11-13T16:30");
            assignPut("ZZQ", "2026-11-13", "8", 3, "2026-11-13");
            for (JsonNode l : stk(A, "ZZQ").get("lots")) {
                if (l.get("type").asText().equals("ASSIGN_BUY")) {
                    ids.put("ASG", l.get("tradeId").asLong());
                }
            }
        });
        assertThat(ids).containsKey("ASG");
        assertCostsEqualLotChoices("ZZQ", "S1 100 950.00 9.5000", "S2 150 1250.65 8.3377", "ASG 300 2360.00 7.8667");

        // cost out = 2360 × 100 / 300 = 786.666… → 786.67; 1573.33 / 200 = 7.86665 (tie) → HALF_UP 7.8667
        sellFromLot("ZZQ", ids.get("ASG"), 100, "865.00");
        assertCostsEqualLotChoices("ZZQ", "S1 100 950.00 9.5000", "S2 150 1250.65 8.3377", "ASG 200 1573.33 7.8667");
    }

    @Test
    @DisplayName("边界 舍入与 0 成本：100.25 / 200 = 0.50125 → 0.5013（HALF_UP，不是 HALF_EVEN）；剩余成本 0.00 的批次 → 0.0000；与 lot-choices 一致")
    void roundingAndZeroCost() {
        scenario(() -> {
            // entering 0.00 is rejected (FEAT-011 amount > 0); 3 shares 0.01, 2 sold → 1 share with remaining cost 0.00
            ids.put("Z0", transferInId("ZZR", 3, "0.01", "2026-10-01"));
            sellSharesId("ZZR", 2, "17.00", "2026-11-04T10:00");
            ids.put("H", transferInId("ZZR", 200, "100.25", "2026-10-02"));
        });
        assertCostsEqualLotChoices("ZZR", "Z0 1 0.00 0.0000", "H 200 100.25 0.5013");
    }
}
