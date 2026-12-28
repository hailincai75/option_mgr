package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-024 展期链, acceptance criteria 1–10. Scenario R and helpers:
 * {@link Feat024RollChainSystemTestBase}; boundaries: {@link Feat024RollChainBoundarySystemTest}; upgrade:
 * {@link Feat024RollChainMigrationSystemTest}.
 */
@DisplayName("FEAT-024 展期链：验收标准")
class Feat024RollChainSystemTest extends Feat024RollChainSystemTestBase {

    @Test
    @DisplayName("AC1 未关联：只有 ZEXA 一条链，展期 2 次、+244.75 / +54.40 / +124.75，两次净额 +29.70、+129.70，没有 Z0；完整响应 = 契约示例")
    void ac1_automaticChain() {
        scenarioJia();
        assertThat(chainLines()).containsExactly(ZEXA_AC1);
        JsonNode c = chain("ZEXA");
        assertThat(rows(c)).containsExactly(
                "Z1 开仓 1 85.35 null null null",
                "Z2 平仓 1 -120.65 -35.30 1 29.70",
                "Z3 开仓 1 150.35 null 1 29.70",
                "Z4 开仓 1 190.35 null 2 129.70",
                "Z5 平仓 1 -60.65 89.70 2 129.70");
        assertThat(links(c)).containsExactly("Z2→Z3 AUTO", "Z5→Z4 AUTO");
        assertThat(okAs(JIA, CHAINS)).as("contract example").isEqualTo(parse("""
                {
                  "asOfDate": "2026-12-28",
                  "chains": [
                    {
                      "chainId": "R1", "accountId": 1, "accountName": "甲",
                      "symbol": "ZEXA", "optionType": "CALL", "direction": "SHORT",
                      "status": "IN_PROGRESS", "endReason": null, "statusLabel": "进行中",
                      "rollCount": 2,
                      "cumulativeNet": "244.75", "realizedPnl": "54.40",
                      "currentPnl": "124.75", "currentPnlStatus": "OK", "currentPnlLabel": null, "finalPnl": null,
                      "openContracts": [
                        { "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "52", "optionType": "CALL",
                          "contractLabel": "ZEXA 2027-01-15 52 C", "adjustmentLabel": null, "direction": "SHORT", "contracts": 1,
                          "unrealizedPnl": "70.35", "unrealizedStatus": "OK", "unrealizedLabel": null }
                      ],
                      "startedAt": "2026-10-20T14:00:00Z", "startDate": "2026-10-20", "endedAt": null, "endDate": null,
                      "rows": [
                        { "tradeId": 1, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
                          "tradedAt": "2026-10-20T14:00:00Z", "tradedAtLocal": "2026-10-20T10:00:00",
                          "symbol": "ZEXA", "expirationDate": "2026-11-20", "strike": "50", "optionType": "CALL",
                          "contractLabel": "ZEXA 2026-11-20 50 C", "adjustedContractLabel": null, "splitRatio": null,
                          "contracts": 1, "cashChange": "85.35", "realizedPnl": null,
                          "rollNumber": null, "rollNetAmount": null, "links": [] },
                        { "tradeId": 3, "type": "CLOSE", "typeLabel": "平仓", "action": "BTC",
                          "tradedAt": "2026-11-18T15:00:00Z", "tradedAtLocal": "2026-11-18T10:00:00",
                          "symbol": "ZEXA", "expirationDate": "2026-11-20", "strike": "50", "optionType": "CALL",
                          "contractLabel": "ZEXA 2026-11-20 50 C", "adjustedContractLabel": null, "splitRatio": null,
                          "contracts": 1, "cashChange": "-120.65", "realizedPnl": "-35.30",
                          "rollNumber": 1, "rollNetAmount": "29.70",
                          "links": [ { "tradeId": 4, "action": "STO", "contractLabel": "ZEXA 2026-12-18 52 C", "contracts": 1,
                                       "tradedAt": "2026-11-18T15:05:00Z", "tradedAtLocal": "2026-11-18T10:05:00", "source": "AUTO" } ] },
                        { "tradeId": 4, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
                          "tradedAt": "2026-11-18T15:05:00Z", "tradedAtLocal": "2026-11-18T10:05:00",
                          "symbol": "ZEXA", "expirationDate": "2026-12-18", "strike": "52", "optionType": "CALL",
                          "contractLabel": "ZEXA 2026-12-18 52 C", "adjustedContractLabel": null, "splitRatio": null,
                          "contracts": 1, "cashChange": "150.35", "realizedPnl": null,
                          "rollNumber": 1, "rollNetAmount": "29.70",
                          "links": [ { "tradeId": 3, "action": "BTC", "contractLabel": "ZEXA 2026-11-20 50 C", "contracts": 1,
                                       "tradedAt": "2026-11-18T15:00:00Z", "tradedAtLocal": "2026-11-18T10:00:00", "source": "AUTO" } ] },
                        { "tradeId": 5, "type": "OPEN", "typeLabel": "开仓", "action": "STO",
                          "tradedAt": "2026-12-16T15:00:00Z", "tradedAtLocal": "2026-12-16T10:00:00",
                          "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "52", "optionType": "CALL",
                          "contractLabel": "ZEXA 2027-01-15 52 C", "adjustedContractLabel": null, "splitRatio": null,
                          "contracts": 1, "cashChange": "190.35", "realizedPnl": null,
                          "rollNumber": 2, "rollNetAmount": "129.70",
                          "links": [ { "tradeId": 6, "action": "BTC", "contractLabel": "ZEXA 2026-12-18 52 C", "contracts": 1,
                                       "tradedAt": "2026-12-16T15:08:00Z", "tradedAtLocal": "2026-12-16T10:08:00", "source": "AUTO" } ] },
                        { "tradeId": 6, "type": "CLOSE", "typeLabel": "平仓", "action": "BTC",
                          "tradedAt": "2026-12-16T15:08:00Z", "tradedAtLocal": "2026-12-16T10:08:00",
                          "symbol": "ZEXA", "expirationDate": "2026-12-18", "strike": "52", "optionType": "CALL",
                          "contractLabel": "ZEXA 2026-12-18 52 C", "adjustedContractLabel": null, "splitRatio": null,
                          "contracts": 1, "cashChange": "-60.65", "realizedPnl": "89.70",
                          "rollNumber": 2, "rollNetAmount": "129.70",
                          "links": [ { "tradeId": 5, "action": "STO", "contractLabel": "ZEXA 2027-01-15 52 C", "contracts": 1,
                                       "tradedAt": "2026-12-16T15:00:00Z", "tradedAtLocal": "2026-12-16T10:00:00", "source": "AUTO" } ] }
                      ]
                    }
                  ]
                }"""));
        assertThat(count("option_roll_link")).as("automatic links are not stored").isZero();
    }

    @Test
    @DisplayName("AC2 可能的展期 4 笔（B2、C2、C4、C5）；B2 关联 B3 → QRTV 已结束 · 被指派、+80.05，不含 B5；QRTV 股票成本仍 4,400.00")
    void ac2_suggestedAndAssigned() {
        scenarioJia();
        assertThat(suggestions()).containsExactly("B2 [B3]", "C2 [C3, C3b]", "C4 [C6]", "C5 [C6]");
        assertThat(okAs(JIA, SUGGESTIONS).get("items").get(0)).as("contract example").isEqualTo(parse("""
                { "close": { "tradeId": 8, "action": "BTC", "tradedAt": "2026-11-16T15:00:00Z", "tradedAtLocal": "2026-11-16T10:00:00",
                             "symbol": "QRTV", "expirationDate": "2026-11-20", "strike": "45", "optionType": "PUT",
                             "contractLabel": "QRTV 2026-11-20 45 P", "contracts": 1, "cashChange": "-90.65" },
                  "candidates": [
                    { "tradeId": 9, "action": "STO", "tradedAt": "2026-11-24T15:00:00Z", "tradedAtLocal": "2026-11-24T10:00:00",
                      "symbol": "QRTV", "expirationDate": "2026-12-18", "strike": "44", "optionType": "PUT",
                      "contractLabel": "QRTV 2026-12-18 44 P", "contracts": 1, "cashChange": "110.35" } ] }"""));
        assertThat(closes()).as("manual link step 1").containsExactly("C5 []", "C4 []", "Z2 [Z3 AUTO]", "C2 []", "B2 []");
        assertThat(opens("C2")).as("manual link step 2, no 14-day limit")
                .containsExactly("C3 null false", "C3b null false", "C6 null false");
        assertThat(opens("Z2")).containsExactly("Z3 AUTO false", "Z4 null false");

        JsonNode saved = okLink("B2", "B3");
        assertThat(saved).hasSize(1);
        assertThat(saved.get(0).get("source").asText()).isEqualTo("MANUAL");
        assertThat(chainLines()).containsExactly(ZEXA_AC1, QRTV_AC2);
        JsonNode c = chain("QRTV");
        assertThat(c.get("chainId").asText()).isEqualTo("R7");
        assertThat(c.get("endReason").asText()).isEqualTo("ASSIGNED");
        assertThat(c.get("startDate").asText() + " " + c.get("endDate").asText()).isEqualTo("2026-11-02 2026-12-18");
        assertThat(rows(c)).containsExactly(
                "B1 开仓 1 60.35 null null null",
                "B2 平仓 1 -90.65 -30.30 1 19.70",
                "B3 开仓 1 110.35 null 1 19.70",
                "B4 被指派 1 0.00 110.35 null null");
        assertThat(stockRowOf(okAs(JIA, STOCK_POSITIONS), 1, "QRTV").get("totalCost").asText()).isEqualTo("4400.00");
        assertThat(suggestions()).containsExactly("C2 [C3, C3b]", "C4 [C6]", "C5 [C6]");
    }

    @Test
    @DisplayName("AC3 C2 → C3 + C3b、C4 → C6 后 C5 仍提示 C6；C5 → C6 后 IXQZ 展期 2 次、+230.00 / +20.00 / +80.00，净额 −90.00、+140.00")
    void ac3_differentContractCounts() {
        scenarioJia();
        okLink("C2", "C3", "C3b");
        okLink("C4", "C6");
        assertThat(suggestions()).containsExactly("B2 [B3]", "C5 [C6]");
        assertThat(rollNets(chain("IXQZ"))).as("C5 not linked yet: 210 − 40").containsExactly("1 -90.00", "2 170.00");
        okLink("C5", "C6");
        assertThat(chainLines()).containsExactly(IXQZ_AC3, ZEXA_AC1);
        JsonNode c = chain("IXQZ");
        assertThat(c.get("chainId").asText()).isEqualTo("R12");
        assertThat(rollNets(c)).containsExactly("1 -90.00", "2 140.00");
        assertThat(rows(c)).containsExactly(
                "C1 开仓 3 180.00 null null null",
                "C2 平仓 3 -240.00 -60.00 1 -90.00",
                "C3 开仓 1 76.00 null 1 -90.00",
                "C3b 开仓 1 74.00 null 1 -90.00",
                "C4 平仓 1 -40.00 36.00 2 140.00",
                "C5 平仓 1 -30.00 44.00 2 140.00",
                "C6 开仓 3 210.00 null 2 140.00");
        assertThat(links(c)).containsExactly("C2→C3 MANUAL", "C2→C3b MANUAL", "C4→C6 MANUAL", "C5→C6 MANUAL");
        assertThat(suggestions()).containsExactly("B2 [B3]");
    }

    @Test
    @DisplayName("AC4 穿过合股：QFZ 展期 1 次、+55.05、当前 QFZ1、一行拆股调整 0.00、无报价；12-21 再展期 → 自动 2 次、+84.75 / +44.40")
    void ac4_throughReverseSplit() {
        scenarioYi();
        JsonNode c = chain("QFZ");
        assertThat(chainLine(c)).isEqualTo(QFZ_AC4);
        assertThat(c.get("currentPnlStatus").asText()).isEqualTo("NO_QUOTE");
        assertThat(c.get("currentPnlLabel").asText()).isEqualTo("无报价");
        assertThat(c.get("chainId").asText()).isEqualTo("R" + id("Y1"));
        assertThat(c.get("openContracts").get(0).get("symbol").asText()).isEqualTo("QFZ1");
        assertThat(c.get("openContracts").get(0).get("adjustmentLabel").isNull()).isFalse();
        JsonNode split = c.get("rows").get(3);
        assertThat(split.get("type").asText()).isEqualTo("SPLIT_ADJUSTMENT");
        assertThat(split.get("action").asText()).isEqualTo("SPLIT_REMOVE");
        assertThat(split.get("contractLabel").asText()).isEqualTo("QFZ 2027-01-15 5 C");
        assertThat(split.get("adjustedContractLabel").asText()).isEqualTo("QFZ1 2027-01-15 5 C");
        assertThat(split.get("splitRatio").asText()).isEqualTo("合股 8 : 1");
        assertThat(split.get("tradedAtLocal").asText()).isEqualTo("2026-12-07T09:30:00");
        ids.put("SPLIT_ROW", split.get("tradeId").asLong());
        List<String> first = List.of(
                "Y1 开仓 1 30.35 null null null",
                "Y2 平仓 1 -20.65 9.70 1 24.70",
                "Y3 开仓 1 45.35 null 1 24.70",
                "SPLIT_ROW 拆股调整 1 0.00 0.00 null null");
        assertThat(rows(c)).containsExactlyElementsOf(first);

        btc("Y4", 1, "QFZ1", JAN, "5", "CALL", "10.65", "2026-12-21T10:00");
        sto("Y5", 1, "QFZ", "2027-02-19", "50", "CALL", "40.35", "2026-12-21T10:05");
        JsonNode after = chain("QFZ");
        assertThat(chainLine(after)).isEqualTo("QFZ 进行中 2 84.75 44.40 null null [QFZ 2027-02-19 50 C SHORT 1]");
        assertThat(links(after)).containsExactly("Y2→Y3 AUTO", "Y4→Y5 AUTO");
        List<String> all = new ArrayList<>(first);
        all.add("Y4 平仓 1 -10.65 34.70 2 29.70");
        all.add("Y5 开仓 1 40.35 null 2 29.70");
        assertThat(rows(after)).containsExactlyElementsOf(all);
        assertThat(after.get("chainId")).as("chainId survives a further roll").isEqualTo(c.get("chainId"));
    }

    @Test
    @DisplayName("AC5 同一合约的其它批次：ZWLK 已结束 · 作废、+85.05；作废 2 张只算本链 1 张 +60.35，不含 X4 的 40.35")
    void ac5_otherLotsOfTheSameContract() {
        scenarioYi();
        JsonNode c = chain("ZWLK");
        assertThat(chainLine(c)).isEqualTo(ZWLK_AC5);
        assertThat(rows(c)).containsExactly(
                "X1 开仓 1 55.35 null null null",
                "X2 平仓 1 -30.65 24.70 1 29.70",
                "X3 开仓 1 60.35 null 1 29.70",
                "XE 作废 1 0.00 60.35 null null");
        assertThat(optionTrade(id("XE")).get("realizedPnl").asText()).as("the whole expiration").isEqualTo("100.70");
        assertThat(suggestions()).isEmpty();
    }

    @Test
    @DisplayName("AC6 同一天两笔平仓、两笔开仓：没有链，可能的展期 2 笔，各有 2 个候选")
    void ac6_ambiguousIsNotGuessed() {
        plainAccount();
        sto("P1", 1, "TRNQ", "2026-12-18", "20", "PUT", "50.00", "2026-11-10T10:00");
        sto("P2", 1, "TRNQ", "2026-12-18", "19", "PUT", "40.00", "2026-11-10T10:01");
        btc("K1", 1, "TRNQ", "2026-12-18", "20", "PUT", "30.00", "2026-12-14T10:00");
        btc("K2", 1, "TRNQ", "2026-12-18", "19", "PUT", "20.00", "2026-12-14T10:01");
        sto("N1", 1, "TRNQ", JAN, "20", "PUT", "70.00", "2026-12-14T10:02");
        sto("N2", 1, "TRNQ", JAN, "19", "PUT", "60.00", "2026-12-14T10:03");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [N1, N2]", "K2 [N1, N2]");
    }

    @Test
    @DisplayName("AC7 取消 Z2 → Z3：1 次、+280.05、当前 +160.05；改备注后不恢复、不提示；手动关联回来 = 验收 1 的数字")
    void ac7_cancelIsRemembered() {
        scenarioJia();
        okUnlink("Z2", "Z3");
        String cancelled = "ZEXA 进行中 1 280.05 89.70 160.05 null [ZEXA 2027-01-15 52 C SHORT 1]";
        List<String> prompts = List.of("B2 [B3]", "C2 [C3, C3b]", "C4 [C6]", "C5 [C6]");
        assertThat(chainLines()).containsExactly(cancelled);
        assertThat(chain("ZEXA").get("chainId").asText()).isEqualTo("R4");
        assertThat(rollNets(chain("ZEXA"))).containsExactly("1 129.70");
        assertThat(suggestions()).isEqualTo(prompts);
        editTrade("Z3", null, "备注一");
        assertThat(chainLines()).containsExactly(cancelled);
        assertThat(suggestions()).isEqualTo(prompts);
        assertThat(opens("Z2")).containsExactly("Z3 null true", "Z4 null false");
        okLink("Z2", "Z3");
        assertThat(chainLines()).containsExactly(ZEXA_AC1);
        assertThat(links(chain("ZEXA"))).containsExactly("Z2→Z3 MANUAL", "Z5→Z4 AUTO");
        assertThat(opens("Z2")).containsExactly("Z3 MANUAL false", "Z4 null false");
    }

    @Test
    @DisplayName("AC8 删除 C6 → 已结束 · 平仓 +20.00，审计 2 个移除的关联；重录 C6 → 提示 C4、C5，确认后 +230.00")
    void ac8_deleteAndReenterManual() {
        scenarioJia();
        linksOfAc3();
        long c6 = id("C6");
        delete("C6");
        assertThat(chainLine(chain("IXQZ"))).isEqualTo("IXQZ 已结束 · 平仓 1 20.00 20.00 null 20.00 []");
        assertThat(chain("IXQZ").get("endDate").asText()).isEqualTo("2026-12-16");
        assertThat(newestAudit(c6).get("sideEffects")).as("contract example").isEqualTo(parse("""
                [
                  { "tradeId": 16, "action": "BTC", "contractLabel": "IXQZ 2026-12-18 31 C", "field": "rollLink",
                    "before": "STO #18 IXQZ 2027-01-15 32 C", "after": "—", "text": "移除展期关联 BTC #16 → STO #18 IXQZ 2027-01-15 32 C" },
                  { "tradeId": 17, "action": "BTC", "contractLabel": "IXQZ 2026-12-18 31 C", "field": "rollLink",
                    "before": "STO #18 IXQZ 2027-01-15 32 C", "after": "—", "text": "移除展期关联 BTC #17 → STO #18 IXQZ 2027-01-15 32 C" }
                ]"""));
        c6("C6");
        assertThat(suggestions()).containsExactly("B2 [B3]", "C4 [C6]", "C5 [C6]");
        okLink("C4", "C6");
        okLink("C5", "C6");
        assertThat(chainLine(chain("IXQZ"))).isEqualTo(IXQZ_AC3);
    }

    @Test
    @DisplayName("AC8 删除 Z4 → 已结束 +54.40（自动关联消失不进审计），重录自动回到 +244.75；Z3 改到 11-19 → 保存成功，Z2 → Z3 改为提示")
    void ac8_deleteReenterAndEditAutomatic() {
        scenarioJia();
        long z4 = id("Z4");
        delete("Z4");
        assertThat(chainLines()).containsExactly("ZEXA 已结束 · 平仓 1 54.40 54.40 null 54.40 []");
        assertThat(newestAudit(z4).get("sideEffects")).isEmpty();
        z4("Z4");
        assertThat(chainLines()).containsExactly(ZEXA_AC1);
        editTrade("Z3", "2026-11-19T10:05", null);
        assertThat(chainLines()).containsExactly(
                "ZEXA 进行中 1 280.05 89.70 160.05 null [ZEXA 2027-01-15 52 C SHORT 1]");
        assertThat(suggestions()).containsExactly("B2 [B3]", "C2 [C3, C3b]", "Z2 [Z3]", "C4 [C6]", "C5 [C6]");
        assertThat(newestAudit(id("Z3")).get("sideEffects")).isEmpty();
    }

    @Test
    @DisplayName("AC9 做完验收 2、3 的关联：其它接口的响应逐字相同；期权已实现 +154.45；ZEXA 卡片 +54.40 / +90.70 / +145.10")
    void ac9_otherNumbersUnchanged() {
        scenarioJia();
        Map<String, String> before = otherReads();
        linksOfAc2();
        linksOfAc3();
        okUnlink("Z2", "Z3");
        okLink("Z2", "Z3");
        Map<String, String> after = otherReads();
        before.forEach((path, body) -> assertThat(after.get(path)).as("unchanged: %s", path).isEqualTo(body));
        assertThat(chainLines()).containsExactly(IXQZ_AC3, ZEXA_AC1, QRTV_AC2);

        assertThat(okAs(JIA, PNL).get("option").get("realizedPnl").asText()).isEqualTo("154.45");
        List<String> cards = new ArrayList<>();
        okAs(JIA, UNDERLYING).get("groups").forEach(g -> cards.add(g.get("symbol").asText() + " "
                + g.get("realized").get("realizedPnl").asText() + " " + text(g.get("unrealizedPnl")) + " "
                + g.get("totalPnl").asText()));
        assertThat(cards).as("145.10 = chain 124.75 + Z0 20.35").contains("ZEXA 54.40 90.70 145.10");
    }

    /** Raw response of every other account read, by path. */
    private Map<String, String> otherReads() {
        Map<String, String> m = new LinkedHashMap<>();
        for (String p : List.of(OPTION_POSITIONS, STOCK_POSITIONS, CLOSED + "?size=100", PNL, UNREALIZED, UNDERLYING,
                GREEKS, DASHBOARD, CASH_SUMMARY, LEDGER + "?size=100", TRADES + "?size=100", STOCK_TRADES + "?size=100",
                AUDIT + "?size=100", "/api/statistics?range=ALL", "/api/statistics/expiration-weeks", HISTORY, ALERTS)) {
            m.put(p, okAs(JIA, p).toString());
        }
        return m;
    }

    @Test
    @DisplayName("AC10 拒绝 B2 → B5、C2 → Z4、Z5 → Z0：分别提示 call / put、同一标的、不能早于平仓日期，不保存")
    void ac10_rejected() {
        scenarioJia();
        linkRejected("B2", "B5", "须同为 call / put：平仓是 put，开仓是 call");
        linkRejected("C2", "Z4", "须同一标的：平仓是 IXQZ，开仓是 ZEXA");
        linkRejected("Z5", "Z0", "开仓不能早于平仓日期：平仓 2026-12-16，开仓 2026-11-02");
        assertThat(count("option_roll_link")).isZero();
    }

    @Test
    @DisplayName("AC10 全部账户：两个账户的链一起排序、逐字同单账户；其它 GET → ALL_ACCOUNTS_NOT_SUPPORTED，写 → ALL_ACCOUNTS_READ_ONLY")
    void ac10_allAccounts() {
        scenarioJia();
        linksOfAc2();
        linksOfAc3();
        scenarioYi();
        JsonNode all = chains(ALL, "");
        assertThat(chainLines(all)).as("in progress by expiration, symbol; ended (both 12-18 16:00) by symbol")
                .containsExactly(IXQZ_AC3, QFZ_AC4, ZEXA_AC1, QRTV_AC2, ZWLK_AC5);
        List<JsonNode> singles = new ArrayList<>();
        chains(JIA, "").forEach(singles::add);
        chains(YI, "").forEach(singles::add);
        List<JsonNode> merged = new ArrayList<>();
        all.forEach(merged::add);
        assertThat(merged).as("each chain = the single-account chain").containsExactlyInAnyOrderElementsOf(singles);
        assertThat(all.get(0).get("accountName").asText() + all.get(1).get("accountName").asText()).isEqualTo("甲乙");
        assertThat(chainLines(chains(ALL, "?status=ENDED"))).containsExactly(QRTV_AC2, ZWLK_AC5);

        accountId = ALL;
        for (String p : List.of(SUGGESTIONS, CLOSES, CLOSES + "/" + id("C2") + "/opens")) {
            assertGuardError(get(p), NOT_SUPPORTED_CODE, p);
        }
        long rows = count("option_roll_link");
        assertGuardError(link("Z2", "Z4"), READ_ONLY_CODE, LINKS);
        assertGuardError(dismiss("C2", "C3"), READ_ONLY_CODE, DISMISSALS);
        String del = LINKS + "/" + id("B2") + "/" + id("B3");
        assertGuardError(exchange(HttpMethod.DELETE, del, null), READ_ONLY_CODE, del);
        assertThat(count("option_roll_link")).isEqualTo(rows);
        accountId = JIA;
        assertThat(chainLine(chain("QRTV"))).isEqualTo(QRTV_AC2);
    }
}
