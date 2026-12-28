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
 * QA boundary tests for FEAT-024 展期链 (requirement "边界情况", contract rules and error tables). Helpers:
 * {@link Feat024RollChainSystemTestBase}. Unless noted: account 甲 with 500,000.00, ZWLK short puts, 1 contract.
 */
@DisplayName("FEAT-024 展期链：边界与错误")
class Feat024RollChainBoundarySystemTest extends Feat024RollChainSystemTestBase {

    static final String DEC = "2026-12-18";

    // ============================================================================================== automatic rule

    @Test
    @DisplayName("多头 STC → BTO：自动关联、方向 LONG、累计 −330.00、当前 −130.00；行权后 已结束 · 行权 −330.00")
    void longRoll() {
        plainAccount();
        bto("L1", 1, "ZEXA", DEC, "40", "CALL", "200.00", "2026-11-10T10:00");
        closing("S1", "STC", 1, "ZEXA", DEC, "40", "CALL", "120.00", "2026-12-01T10:00");
        bto("L2", 1, "ZEXA", JAN, "40", "CALL", "250.00", "2026-12-01T10:05");
        overrideMark("ZEXA", JAN, "40", "CALL", "2.00");
        JsonNode c = chain("ZEXA");
        assertThat(chainLine(c)).as("-200 + 120 - 250; realized -80; unrealized 200 - 250")
                .isEqualTo("ZEXA 进行中 1 -330.00 -80.00 -130.00 null [ZEXA 2027-01-15 40 C LONG 1]");
        assertThat(c.get("direction").asText()).isEqualTo("LONG");
        assertThat(links(c)).containsExactly("S1→L2 AUTO");
        assertThat(rollNets(c)).containsExactly("1 -130.00");

        ObjectNode x = json.createObjectNode();
        x.put("symbol", "ZEXA");
        x.put("expirationDate", JAN);
        x.put("strike", "40");
        x.put("optionType", "CALL");
        x.put("contracts", 1);
        x.put("exerciseDate", "2026-12-22");
        x.put("exerciseFee", "0.00");
        x.putNull("note");
        Resp r = post(TRADES + "/exercises", x.toString());
        assertThat(r.status()).as("exercise -> %s", r.body()).isEqualTo(201);
        ids.put("EXR", r.body().get("id").asLong());
        JsonNode ended = chain("ZEXA");
        assertThat(chainLine(ended)).isEqualTo("ZEXA 已结束 · 行权 1 -330.00 -330.00 null -330.00 []");
        assertThat(rows(ended)).last().isEqualTo("EXR 行权 1 0.00 -250.00 null null");
    }

    @Test
    @DisplayName("同一到期日只换行权价、换到更近到期日：不自动关联，只提示；确认后成链")
    void sameOrNearerExpirationOnlySuggested() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:00");
        put("SAME", DEC, "48", "60.00", "2026-12-01T10:05");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [SAME]");
        delete("SAME");
        put("NEAR", "2026-12-11", "49", "50.00", "2026-12-01T10:05");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [NEAR]");
        okLink("K1", "NEAR");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→NEAR MANUAL");
        assertThat(chain("ZWLK").get("cumulativeNet").asText()).isEqualTo("110.00");
    }

    @Test
    @DisplayName("同一天按美东日期、先后不限：平仓 12-01 19:30（UTC 已是 12-02）、开仓 12-01 10:00 → 自动关联")
    void sameDayIsNewYorkDate() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        put("N1", JAN, "48", "80.00", "2026-12-01T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T19:30");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 AUTO");
    }

    @Test
    @DisplayName("补录使一对一变多选：自动关联撤回改为提示；确认后固定，再删另一笔也不变")
    void backfillWithdrawsAutomaticLink() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:00");
        put("N1", JAN, "48", "80.00", "2026-12-01T10:05");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 AUTO");
        put("N2", JAN, "47", "70.00", "2026-12-01T10:10");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [N1, N2]");
        okLink("K1", "N1");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 MANUAL");
        assertThat(suggestions()).isEmpty();
        delete("N2");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 MANUAL");
    }

    @Test
    @DisplayName("一对一只看交易：两个候选取消一个，另一个仍只提示、不自动关联；取消的一对改时间后也记住，手动可关联回来")
    void dismissalDoesNotMakeAutomatic() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:00");
        put("N1", JAN, "48", "80.00", "2026-12-01T10:05");
        put("N2", JAN, "47", "70.00", "2026-12-01T10:10");
        okDismiss("K1", "N2");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [N1]");
        okDismiss("K1", "N1");
        assertThat(suggestions()).isEmpty();
        okDismiss("K1", "N1", "N2"); // already dismissed pairs are accepted
        delete("N2"); // now one to one, but dismissed
        assertThat(chains()).isEmpty();
        editTrade("N1", "2026-12-02T10:05", null);
        editTrade("N1", "2026-12-01T10:06", null);
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).isEmpty();
        assertThat(opens("K1")).containsExactly("N1 null true");
        assertThat(closes()).containsExactly("K1 []");
        put("N3", JAN, "46", "60.00", "2026-12-03T10:00");
        assertThat(suggestions()).as("a later eligible open is still suggested").containsExactly("K1 [N3]");
        okLink("K1", "N1");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 MANUAL");
    }

    @Test
    @DisplayName("提示 14 天边界（美东日期）：12-01 平仓，12-15 23:30 开仓提示，12-16 00:10 不提示；手动关联不限天数")
    void fourteenDays() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:00");
        put("D14", JAN, "48", "80.00", "2026-12-15T23:30");
        put("D15", JAN, "47", "70.00", "2026-12-16T00:10");
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).containsExactly("K1 [D14]");
        assertThat(opens("K1")).containsExactly("D14 null false", "D15 null false");
        Resp r = dismiss("K1", "D15");
        assertErrorShape(r, 422, "ROLL_SUGGESTION_CHANGED", DISMISSALS);
        okLink("K1", "D15");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→D15 MANUAL");
    }

    // ============================================================================================== chain content

    @Test
    @DisplayName("已过期未处理：仍进行中、当前盈亏 null 已到期，待处理（与无报价并存时优先）；作废后按另一张：无报价 → 有价")
    void expiredUnprocessed() {
        plainAccount();
        put("P1", "2026-11-20", "50", "100.00", "2026-11-02T10:00");
        buyPut("K1", "2026-11-20", "50", "40.00", "2026-11-16T10:00");
        put("N1", DEC, "48", "80.00", "2026-11-16T10:05");
        JsonNode c = chain("ZWLK");
        assertThat(chainLine(c)).isEqualTo("ZWLK 进行中 1 140.00 60.00 null null [ZWLK 2026-12-18 48 P SHORT 1]");
        assertThat(c.get("currentPnlStatus").asText() + " " + c.get("currentPnlLabel").asText())
                .isEqualTo("EXPIRED_PENDING 已到期，待处理");

        put("N2", JAN, "47", "70.00", "2026-11-17T10:00");
        JsonNode saved = okLink("K1", "N2");
        assertThat(saved).as("adding an open keeps the automatic link as MANUAL").hasSize(2);
        c = chain("ZWLK");
        assertThat(links(c)).containsExactlyInAnyOrder("K1→N1 MANUAL", "K1→N2 MANUAL");
        List<String> open = new ArrayList<>();
        c.get("openContracts").forEach(o -> open.add(o.get("contractLabel").asText() + " "
                + o.get("unrealizedStatus").asText()));
        assertThat(open).containsExactly("ZWLK 2026-12-18 48 P EXPIRED_PENDING", "ZWLK 2027-01-15 47 P NO_QUOTE");
        assertThat(c.get("currentPnlStatus").asText()).isEqualTo("EXPIRED_PENDING");

        expire("E1", 1, "ZWLK", DEC, "48", "PUT");
        assertThat(chain("ZWLK").get("currentPnlStatus").asText()).isEqualTo("NO_QUOTE");
        overrideMark("ZWLK", JAN, "47", "PUT", "0.30");
        assertThat(chainLine(chain("ZWLK"))).as("realized 60 + 80; unrealized 70 - 30")
                .isEqualTo("ZWLK 进行中 1 210.00 140.00 180.00 null [ZWLK 2027-01-15 47 P SHORT 1]");
    }

    /** Two separate rolls into the same contract ZWLK 2026-12-18 48 P: 100 − 40 + 80 = 140 and 90 − 30 + 70 = 130. */
    private void twoChainsSameContract() {
        plainAccount();
        put("P1", "2026-12-04", "50", "100.00", "2026-11-10T10:00");
        put("P2", "2026-12-04", "49", "90.00", "2026-11-10T10:01");
        buyPut("K1", "2026-12-04", "50", "40.00", "2026-11-20T10:00");
        put("N1", DEC, "48", "80.00", "2026-11-20T10:05");
        buyPut("K2", "2026-12-04", "49", "30.00", "2026-11-24T10:00");
        put("N2", DEC, "48", "70.00", "2026-11-24T10:05");
    }

    @Test
    @DisplayName("一次作废 2 张分属两条链：不合并，各记 1 张和自己的 +80.00 / +70.00")
    void expirationDoesNotMergeChains() {
        twoChainsSameContract();
        assertThat(chains()).hasSize(2);
        expire("E", 2, "ZWLK", DEC, "48", "PUT");
        JsonNode cs = chains();
        assertThat(chainLines(cs)).containsExactly("ZWLK 已结束 · 作废 1 140.00 140.00 null 140.00 []",
                "ZWLK 已结束 · 作废 1 130.00 130.00 null 130.00 []");
        assertThat(rows(cs.get(0))).last().isEqualTo("E 作废 1 0.00 80.00 null null");
        assertThat(rows(cs.get(1))).last().isEqualTo("E 作废 1 0.00 70.00 null null");
    }

    @Test
    @DisplayName("一笔平仓覆盖两条链的批次和一个链外批次：合并成一条，平仓金额只计一次")
    void closeMergesChains() {
        twoChainsSameContract();
        put("LOOSE", DEC, "48", "60.00", "2026-12-01T10:00");
        assertThat(chains()).hasSize(2);
        btc("K3", 3, "ZWLK", DEC, "48", "PUT", "75.00", "2026-12-10T10:00");
        JsonNode c = chain("ZWLK");
        assertThat(chainLine(c)).as("140 + 130 + 60 - 75").isEqualTo("ZWLK 已结束 · 平仓 2 255.00 255.00 null 255.00 []");
        assertThat(c.get("chainId").asText()).isEqualTo("R" + id("P1"));
        assertThat(rollNets(c)).containsExactly("1 40.00", "2 40.00");
        assertThat(rows(c)).contains("LOOSE 开仓 1 60.00 null null null", "K3 平仓 3 -75.00 135.00 null null");
    }

    @Test
    @DisplayName("沿平仓保存的所选批次：选第 2 批平仓后展期，链只含第 2 批")
    void followsSelectedLots() {
        plainAccount();
        put("A1", DEC, "50", "100.00", "2026-11-10T10:00");
        put("A2", DEC, "50", "110.00", "2026-11-11T10:00");
        ObjectNode b = trade("BTC", 1, "ZWLK", DEC, "50", "PUT", "40.00", "2026-12-01T10:00");
        b.remove("multiplier");
        b.putArray("lotTradeIds").add(id("A2"));
        Resp r = post(TRADES + "/closes", b.toString());
        assertThat(r.status()).as("close lot A2 -> %s", r.body()).isEqualTo(201);
        ids.put("K", r.body().get("id").asLong());
        put("N", JAN, "48", "80.00", "2026-12-01T10:05");
        assertThat(rows(chain("ZWLK"))).containsExactly("A2 开仓 1 110.00 null null null",
                "K 平仓 1 -40.00 70.00 1 40.00", "N 开仓 1 80.00 null 1 40.00");
    }

    @Test
    @DisplayName("删除拆股：链恢复为原合约，手动关联保留，chainId 不变；拆股记录不能作关联的任一端")
    void deleteSplitKeepsLinks() {
        scenarioYi();
        okUnlink("Y2", "Y3");
        okLink("Y2", "Y3");
        JsonNode before = chain("QFZ");
        long remove = before.get("rows").get(3).get("tradeId").asLong();
        long carried = 0;
        for (JsonNode t : okAs(YI, TRADES + "?size=100").get("items")) {
            if (t.get("action").asText().equals("SPLIT_OPEN")) {
                carried = t.get("id").asLong();
            }
        }
        assertThat(carried).as("SPLIT_OPEN record").isPositive();
        linkRejected("Y2", carried, "拆股 / 合股生成的记录不能关联");
        Resp r = link(remove, "Y3");
        assertErrorShape(r, 422, "ROLL_LINK_INVALID", LINKS);
        assertThat(r.body().get("message").asText()).isEqualTo("拆股 / 合股生成的记录不能关联");

        assertThat(deleteSplit(st.get("QFZ_SPLIT")).status()).isEqualTo(204);
        JsonNode c = chain("QFZ");
        assertThat(chainLine(c)).isEqualTo("QFZ 进行中 1 55.05 9.70 null null [QFZ 2027-01-15 5 C SHORT 1]");
        assertThat(links(c)).containsExactly("Y2→Y3 MANUAL");
        assertThat(c.get("rows")).as("no split row").hasSize(3);
        assertThat(c.get("chainId")).isEqualTo(before.get("chainId"));
    }

    @Test
    @DisplayName("临时休市把新合约调到与旧合约同一到期日：自动关联改为提示，手动关联不变")
    void adhocExpirationAdjustment() {
        setNow("2026-12-16T10:00");
        accountId = JIA;
        depositId("500000.00", "2026-10-01T09:00");
        for (String s : List.of("ZWLK", "QRTV")) {
            sto(s + "P", 1, s, "2026-12-17", "50", "PUT", "100.00", "2026-11-10T10:00");
            btc(s + "K", 1, s, "2026-12-17", "50", "PUT", "40.00", "2026-12-14T10:00");
            sto(s + "N", 1, s, DEC, "48", "PUT", "80.00", "2026-12-14T10:05");
        }
        okLink("QRTVK", "QRTVN");
        assertThat(chains()).hasSize(2);
        injectDec18Closure();
        for (String s : List.of("ZWLK", "QRTV")) {
            Resp r = post(TRADES + "/expiration-adjustments", "{\"symbol\":\"" + s + "\",\"expirationDate\":\"" + DEC
                    + "\",\"strike\":\"48\",\"optionType\":\"PUT\",\"newExpirationDate\":\"2026-12-17\",\"note\":null}");
            assertThat(r.status()).as("adjust %s -> %s", s, r.body()).isEqualTo(200);
        }
        JsonNode cs = chains();
        assertThat(cs).hasSize(1);
        assertThat(links(cs.get(0))).containsExactly("QRTVK→QRTVN MANUAL");
        assertThat(cs.get(0).get("openContracts").get(0).get("contractLabel").asText())
                .isEqualTo("QRTV 2026-12-17 48 P");
        assertThat(suggestions()).containsExactly("ZWLKK [ZWLKN]");
    }

    // ============================================================================================== link rules

    @Test
    @DisplayName("上游成环：同一天 P1 → K1 → N1 → K2，K2 → P1 拒绝，也不出现在可选列表和提示")
    void upstreamRejected() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-12-01T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:30");
        put("N1", JAN, "48", "80.00", "2026-12-01T10:31");
        buyPut("K2", JAN, "48", "30.00", "2026-12-01T11:00");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 AUTO");
        linkRejected("K2", "P1", "该开仓是这笔平仓之前的一环，不能关联");
        assertThat(opens("K2")).isEmpty();
        assertThat(suggestions()).isEmpty();
        assertThat(closes()).as("K1 has only N1, already linked").isEmpty();
    }

    @Test
    @DisplayName("其它拒绝原因：相同合约、方向不一致、平仓端不是平仓、开仓端不是开仓；检查顺序只报第一个")
    void otherRejections() {
        scenarioJia();
        bto("LONG", 1, "ZEXA", "2027-02-19", "70", "CALL", "20.00", "2026-12-17T10:00");
        linkRejected("Z5", "Z3", "开仓须是不同的合约（ZEXA 2026-12-18 52 C）");
        linkRejected("Z5", "LONG", "方向须一致：BTC 只能关联 STO，STC 只能关联 BTO");
        linkRejected("C2", "C4", "只能关联到开仓（STO / BTO）");
        linksRejected("Z1", new Object[] {"Z4"}, "closeTradeId=只能从平仓（BTC / STC）关联到开仓");
        linkRejected("B2", "Z0", "须同一标的：平仓是 QRTV，开仓是 ZEXA"); // also call / put and too early
        String path = CLOSES + "/" + id("Z1") + "/opens";
        Resp r = get(path);
        assertErrorShape(r, 422, "ROLL_LINK_INVALID", path);
        assertThat(r.body().get("message").asText()).isEqualTo("只能从平仓（BTC / STC）关联到开仓");
    }

    @Test
    @DisplayName("原子性：一笔合法一笔不合法 → 全部不保存，details 指出各笔；含不存在的 id → 404；不是展期同样")
    void atomic() {
        scenarioJia();
        linksRejected("C2", new Object[] {"C3", "Z4"}, "openTradeIds[1]=须同一标的：平仓是 IXQZ，开仓是 ZEXA");
        linksRejected("B2", new Object[] {"B5", "B3", "Z4"}, "openTradeIds[0]=须同为 call / put：平仓是 put，开仓是 call",
                "openTradeIds[2]=须同一标的：平仓是 QRTV，开仓是 ZEXA");
        Map<String, Object> before = rollState();
        Resp missing = link("C2", "C3", 999L);
        assertErrorShape(missing, 404, "NOT_FOUND", LINKS);
        assertThat(missing.body().get("message").asText()).isEqualTo("Option trade 999 not found");
        Resp changed = dismiss("C2", "C3", "C6"); // C6 is 29 days after C2: not suggested
        assertErrorShape(changed, 422, "ROLL_SUGGESTION_CHANGED", DISMISSALS);
        assertThat(changed.body().get("message").asText()).isEqualTo("可能的展期已变化，请刷新后重试");
        assertThat(details(changed)).isEmpty();
        assertErrorShape(dismiss("C2", "C3", 999L), 404, "NOT_FOUND", DISMISSALS);
        assertThat(rollState()).isEqualTo(before);
        okDismiss("C2", "C3");
        assertThat(suggestions()).containsExactly("B2 [B3]", "C2 [C3b]", "C4 [C6]", "C5 [C6]");
    }

    @Test
    @DisplayName("重复提交幂等、重复 id 只算一次、关联是追加；取消不存在的关联 → ROLL_LINK_NOT_FOUND")
    void idempotentAndMissingLink() {
        scenarioJia();
        assertThat(okLink("C2", "C3", "C3")).hasSize(1);
        assertThat(okLink("C2", "C3")).hasSize(1);
        assertThat(okLink("C2", "C3b")).as("appends").hasSize(2);
        assertThat(count("option_roll_link")).isEqualTo(2);
        okUnlink("C2", "C3");
        assertThat(links(chain("IXQZ"))).as("the other link stays").containsExactly("C2→C3b MANUAL");
        for (String[] pair : new String[][] {{"C2", "C3"}, {"B2", "B3"}}) {
            Resp r = unlink(pair[0], pair[1]);
            assertErrorShape(r, 422, "ROLL_LINK_NOT_FOUND", LINKS + "/" + id(pair[0]) + "/" + id(pair[1]));
            assertThat(r.body().get("message").asText()).isEqualTo("该关联已不存在，请刷新后重试");
        }
        assertErrorShape(unlink("C2", 999L), 404, "NOT_FOUND", LINKS + "/" + id("C2") + "/999");
    }

    @Test
    @DisplayName("其它账户的交易 → 404（先于 422）：关联两端、取消、不是展期、可选开仓；两边的链不变")
    void otherAccountIs404() {
        scenarioJia();
        scenarioYi();
        String jia = okAs(JIA, CHAINS).toString();
        Map<String, Object> before = rollState();
        assertErrorShape(link("Y2", "Z3"), 404, "NOT_FOUND", LINKS);
        assertErrorShape(link("Z2", "Y3"), 404, "NOT_FOUND", LINKS);
        assertErrorShape(link("C2", "C3"), 404, "NOT_FOUND", LINKS);
        assertErrorShape(dismiss("C2", "C3"), 404, "NOT_FOUND", DISMISSALS);
        assertErrorShape(unlink("Z2", "Z3"), 404, "NOT_FOUND", LINKS + "/" + id("Z2") + "/" + id("Z3"));
        String path = CLOSES + "/" + id("Z2") + "/opens";
        assertErrorShape(get(path), 404, "NOT_FOUND", path);
        assertThat(rollState()).isEqualTo(before);
        assertThat(okAs(JIA, CHAINS).toString()).isEqualTo(jia);
    }

    @Test
    @DisplayName("请求体校验 400（关联与不是展期相同）；status 筛选与非法值")
    void validation() {
        scenarioJia();
        linksOfAc2();
        for (String path : List.of(LINKS, DISMISSALS)) {
            validation(path, "{\"openTradeIds\":[14]}", "closeTradeId=请选择平仓");
            validation(path, "{\"closeTradeId\":13}", "openTradeIds=请至少选择一笔开仓");
            validation(path, "{\"closeTradeId\":13,\"openTradeIds\":[]}", "openTradeIds=请至少选择一笔开仓");
            Resp r = post(path, "{\"closeTradeId\":13,\"openTradeIds\":[14,-1]}");
            assertErrorShape(r, 400, "VALIDATION_ERROR", path);
            assertThat(r.body().get("details").toString()).contains("开仓 id 必须是正整数");
        }
        assertThat(chainLines(chains(JIA, "?status=IN_PROGRESS"))).containsExactly(ZEXA_AC1);
        assertThat(chainLines(chains(JIA, "?status=ENDED"))).containsExactly(QRTV_AC2);
        assertThat(chainLines(chains(JIA, "?status="))).containsExactly(ZEXA_AC1, QRTV_AC2);
        Resp bad = get(CHAINS + "?status=ended");
        assertErrorShape(bad, 400, "BAD_REQUEST", CHAINS);
        assertThat(details(bad)).containsExactly("status=状态只能是 ALL、IN_PROGRESS、ENDED");
    }

    private void validation(String path, String body, String detail) {
        Resp r = post(path, body);
        assertErrorShape(r, 400, "VALIDATION_ERROR", path);
        assertThat(details(r)).as("%s %s", path, body).containsExactly(detail);
    }

    @Test
    @DisplayName("没有数据的账户：链、提示、可选平仓都为空")
    void empty() {
        setNow(R_NOW);
        assertThat(chains()).isEmpty();
        assertThat(suggestions()).isEmpty();
        assertThat(closes()).isEmpty();
        assertThat(chains(ALL, "")).isEmpty();
    }

    // ============================================================================================== edits and audit

    @Test
    @DisplayName("修改使手动关联不合规（B3 改到平仓之前）→ 保存成功、移除并写进审计 rollLink；不记为取消，改回后重新提示")
    void editRemovesManualLink() {
        scenarioJia();
        linksOfAc2();
        editTrade("B3", "2026-11-13T10:00", null);
        assertThat(chainLines()).containsExactly(ZEXA_AC1);
        assertThat(count("option_roll_link")).isZero();
        List<JsonNode> effects = new ArrayList<>();
        newestAudit(id("B3")).get("sideEffects").forEach(e -> {
            if (e.get("field").asText().equals("rollLink")) {
                effects.add(e);
            }
        });
        assertThat(effects).containsExactly(parse("""
                { "tradeId": 8, "action": "BTC", "contractLabel": "QRTV 2026-11-20 45 P", "field": "rollLink",
                  "before": "STO #9 QRTV 2026-12-18 44 P", "after": "—", "text": "移除展期关联 BTC #8 → STO #9 QRTV 2026-12-18 44 P" }"""));
        editTrade("B3", "2026-11-24T10:00", null);
        assertThat(rollLinkEffects(id("B3"))).isEmpty();
        assertThat(suggestions()).contains("B2 [B3]");
    }

    @Test
    @DisplayName("删除平仓端：不被关联阻止，手动关联和取消记录一起删除，审计只列手动关联；仍合规的修改保留关联")
    void deleteCloseRemovesLinks() {
        plainAccount();
        put("P1", DEC, "50", "100.00", "2026-11-10T10:00");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:00");
        put("N1", JAN, "48", "80.00", "2026-12-02T10:00");
        put("N2", JAN, "47", "70.00", "2026-12-03T10:00");
        okDismiss("K1", "N2");
        okLink("K1", "N1");
        editTrade("N1", "2026-12-04T10:00", "改时间");
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 MANUAL");
        assertThat(rollLinkEffects(id("N1"))).isEmpty();
        long k1 = id("K1");
        delete("K1");
        assertThat(chains()).isEmpty();
        assertThat(count("option_roll_link")).isZero();
        assertThat(rollLinkEffects(k1)).containsExactly(
                "移除展期关联 BTC #" + k1 + " → STO #" + id("N1") + " ZWLK 2027-01-15 48 P");
        Resp r = exchange(HttpMethod.DELETE, LINKS + "/" + k1 + "/" + id("N1"), null);
        assertThat(r.status()).as("the close no longer exists").isEqualTo(404);
    }

    @Test
    @DisplayName("修改平仓的所选批次使另一个手动关联成环 → 修改保存，后建的关联被移除并写进该次审计；不记为取消，改回后重新提示")
    void changingSelectedLotsRemovesCyclicLink() {
        plainAccount();
        put("A1", DEC, "50", "100.00", "2026-12-01T10:00");
        put("A2", DEC, "50", "110.00", "2026-12-01T10:01");
        buyPut("K1", DEC, "50", "40.00", "2026-12-01T10:30"); // FIFO: lot A1
        put("N1", JAN, "48", "80.00", "2026-12-01T10:31");
        buyPut("K2", JAN, "48", "30.00", "2026-12-01T11:00");
        okLink("K1", "N1");
        setNow("2026-12-28T10:05"); // the second link is the newer one
        okLink("K2", "A2");
        assertThat(chainLine(chain("ZWLK"))).as("A1 ← K1 → N1 ← K2 → A2: 100 - 40 + 80 - 30 + 110")
                .isEqualTo("ZWLK 进行中 2 220.00 110.00 null null [ZWLK 2026-12-18 50 P SHORT 1]");

        chooseLot("K1", "A2"); // A2 ← K1 → N1 ← K2 → A2 would be a cycle
        JsonNode c = chain("ZWLK");
        assertThat(links(c)).containsExactly("K1→N1 MANUAL");
        assertThat(chainLine(c)).as("110 - 40 + 80 - 30, without A1")
                .isEqualTo("ZWLK 已结束 · 平仓 1 120.00 120.00 null 120.00 []");
        assertThat(count("option_roll_link")).isEqualTo(1);
        List<JsonNode> effects = new ArrayList<>();
        newestAudit(id("K1")).get("sideEffects").forEach(effects::add);
        assertThat(effects).hasSize(1);
        JsonNode e = effects.get(0);
        assertThat(e.get("tradeId").asLong() + " " + e.get("action").asText() + " " + e.get("contractLabel").asText()
                + " " + e.get("field").asText()).isEqualTo(id("K2") + " BTC ZWLK 2027-01-15 48 P rollLink");
        assertThat(e.get("text").asText()).isEqualTo(
                "移除展期关联 BTC #" + id("K2") + " → STO #" + id("A2") + " ZWLK 2026-12-18 50 P");
        linkRejected("K2", "A2", "该开仓是这笔平仓之前的一环，不能关联");

        chooseLot("K1", "A1");
        assertThat(rollLinkEffects(id("K1"))).isEmpty();
        assertThat(links(chain("ZWLK"))).containsExactly("K1→N1 MANUAL");
        assertThat(opens("K2")).as("removed, not cancelled").containsExactly("A2 null false");
        assertThat(suggestions()).containsExactly("K2 [A2]");
    }

    private void chooseLot(String close, String lot) {
        JsonNode t = optionTrade(id(close));
        ObjectNode b = json.createObjectNode();
        b.put("netAmount", t.get("netAmount").asText());
        b.put("tradedAtLocal", t.get("tradedAtLocal").asText().substring(0, 16));
        b.putNull("note");
        b.putArray("lotTradeIds").add(id(lot));
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + id(close), b.toString());
        assertThat(r.status()).as("PUT %s %s -> %s", close, b, r.body()).isEqualTo(200);
    }
}
