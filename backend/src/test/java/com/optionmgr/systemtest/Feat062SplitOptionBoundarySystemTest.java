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
 * QA boundary system tests for FEAT-062 拆股 / 合股时的期权处理 (contract docs/api/FEAT-062.md): new-symbol checks,
 * several lots / several positions, writes on SPLIT_* records and adjusted contracts, the option lock, deliverable
 * cash, 1000 : 1, lists and summaries. Scenario P: see {@link Feat062SplitOptionSystemTestBase}.
 */
@DisplayName("FEAT-062 拆股 / 合股时的期权处理（边界）")
class Feat062SplitOptionBoundarySystemTest extends Feat062SplitOptionSystemTestBase {

    static final String FROM_SPLIT = "该记录由拆股 / 合股生成，请删除对应的拆股 / 合股记录";

    // ======================================================================================= new symbol

    @Test
    @DisplayName("新代码已存在：已有 ZEXA1 2027-01-15 5C 的记录 → 试算 newSymbolProblem「ZEXA1 2027-01-15 5C 已存在」、保存 422；换 ZEXA2 → 201")
    void newSymbolExists() {
        scenarioP();
        long b = open("BTO", NEW, EXP, "5", "CALL", "1.00", "2026-11-26T10:00");
        assertThat(closeId("STC", NEW, EXP, "5", "CALL", "1.00", "2026-11-27T10:00")).isGreaterThan(b);
        JsonNode o = okPreviewWith(EFF, 8, 1, adj(EXP, "5", "CALL", NEW)).get("options").get(0);
        assertThat(o.get("newSymbol").asText()).isEqualTo(NEW);
        assertThat(o.get("newSymbolProblem").asText()).isEqualTo("ZEXA1 2027-01-15 5C 已存在");
        assertThat(okPreview(EFF, 8, 1).get("options").get(0).get("newSymbolProblem").asText())
                .as("default symbol has the same problem").isEqualTo("ZEXA1 2027-01-15 5C 已存在");

        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", NEW)), before,
                "STOCK_SPLIT_ADJUSTED_CONTRACT_EXISTS", SPLITS)).isEqualTo("ZEXA1 2027-01-15 5C 已存在");

        JsonNode r = okSplitWith("SPLIT", EFF, 8, 1, adj(EXP, "5", "CALL", "zexa2"));
        assertThat(r.get("split").get("options").get(0).get("newContractLabel").asText()).isEqualTo("ZEXA2 2027-01-15 5 C");
        assertThat(optRow(ACC2, "ZEXA2 2027-01-15 5 C")).isNotNull();
    }

    @Test
    @DisplayName("给了不受影响的合约 → 保存 422 STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID；试算忽略该项")
    void adjustmentForUnaffectedContract() {
        scenarioP();
        ObjectNode extra = adj("2027-02-19", "6", "CALL", "ZEXA1");
        assertThat(okPreviewWith(EFF, 8, 1, adj(EXP, "5", "CALL", NEW), extra).get("options")).hasSize(1);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", NEW), extra), before,
                "STOCK_SPLIT_OPTION_ADJUSTMENT_INVALID", SPLITS))
                .isEqualTo("ZEXA 2027-02-19 6C 在 2026-12-07 09:30 没有未平持仓，不需要填写调整后代码");
    }

    @Test
    @DisplayName("新代码字段校验 400：非字母数字、超过 10 位、同一合约填两次（报在后一项 expirationDate）；保存与试算都 400")
    void newSymbolFieldErrors() {
        scenarioP();
        Map<String, Object> before = snapshot();
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "ZE-1")), before, SPLITS,
                "optionAdjustments[0].newSymbol=调整后代码只能包含字母和数字");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "ZEXA.1")), before, SPLITS,
                "optionAdjustments[0].newSymbol=调整后代码只能包含字母和数字");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "ABCDEFGHIJK")), before, SPLITS,
                "optionAdjustments[0].newSymbol=调整后代码最多 10 个字符");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", NEW), adj(EXP, "5.000", "CALL", "ZEXA2")), before,
                SPLITS, "optionAdjustments[1].expirationDate=同一合约只能填写一次");
        rejected400(previewWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "ZEXA")), before, PREVIEW,
                "optionAdjustments[0].newSymbol=调整后代码不能与标的相同");
        rejected400(previewWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "")), before, PREVIEW,
                "optionAdjustments[0].newSymbol=请填写 ZEXA 2027-01-15 5C 调整后的代码");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "0", "CALL", NEW)), before, SPLITS,
                "optionAdjustments[0].strike=行权价必须大于 0");
    }

    @Test
    @DisplayName("新代码规范化：' zexa1 ' 保存为 ZEXA1")
    void newSymbolNormalized() {
        scenarioP();
        JsonNode r = okSplitWith("SPLIT", EFF, 8, 1, adj(EXP, "5", "CALL", " zexa1 "));
        assertThat(r.get("split").get("options").get(0).get("newSymbol").asText()).isEqualTo(NEW);
        assertThat(optRow(ACC2, C5_NEW)).isNotNull();
    }

    // ======================================================================================= lots / positions

    @Test
    @DisplayName("多个批次 + 多个持仓：多头 7C 两批按 FIFO 结转（批次开仓时间不变、id 递增）；两个持仓同用 ZEXA1；选第二批平仓 → 已实现按该批")
    void severalLotsAndPositions() {
        scenarioP();
        long l1 = open("BTO", SYM, EXP, "7", "CALL", "2.00", "2026-11-26T10:00");
        long l2 = open("BTO", SYM, EXP, "7", "CALL", "3.00", "2026-11-27T10:00");
        JsonNode r = okSplitWith("SPLIT", EFF, 8, 1, adj(EXP, "7", "CALL", NEW), adj(EXP, "5", "CALL", NEW));
        JsonNode opts = r.get("split").get("options");
        assertThat(opts).hasSize(2);
        assertThat(opts.get(0).get("contractLabel").asText()).isEqualTo(C5_OLD);
        JsonNode o7 = opts.get(1);
        assertThat(o7.get("direction").asText()).isEqualTo("LONG");
        assertThat(o7.get("contracts").asInt()).isEqualTo(2);
        assertThat(o7.get("openingNetTotal").asText()).isEqualTo("-5.00");
        assertThat(o7.get("coveredShares").isNull()).isTrue();
        assertThat(o7.get("lots").get(0).get("tradeId").asLong()).isEqualTo(l1);
        assertThat(o7.get("lots").get(1).get("tradeId").asLong()).isEqualTo(l2);
        long a1 = o7.get("lots").get(0).get("adjustedTradeId").asLong();
        long a2 = o7.get("lots").get(1).get("adjustedTradeId").asLong();
        assertThat(a2).as("SPLIT_OPEN ids follow FIFO").isGreaterThan(a1);

        JsonNode row = optRow(ACC2, "ZEXA1 2027-01-15 7 C");
        assertThat(row.get("contracts").asInt()).isEqualTo(2);
        assertThat(row.get("lotCount").asInt()).isEqualTo(2);
        List<String> lots = new ArrayList<>();
        row.get("lots").forEach(l -> lots.add(l.get("tradeId").asLong() + " " + l.get("tradedAtLocal").asText() + " "
                + l.get("originalNetAmount").asText() + " " + l.get("carriedFrom").get("tradeId").asLong()));
        assertThat(lots).containsExactly(
                a1 + " 2026-11-26T10:00:00 -2.00 " + l1,
                a2 + " 2026-11-27T10:00:00 -3.00 " + l2);
        assertThat(row.get("lots").get(0).get("closeDefault").asBoolean()).isTrue();

        ObjectNode close = trade("STC", 1, NEW, EXP, "7", "CALL", "4.00", "2026-12-08T09:45");
        close.remove("multiplier");
        close.remove("contracts");
        close.putArray("lotTradeIds").add(a2);
        Resp c = post(TRADES + "/closes", close.toString());
        assertThat(c.status()).as("STC chosen lot -> %s", c.body()).isEqualTo(201);
        assertThat(c.body().get("realizedPnl").asText()).isEqualTo("1.00");
        assertThat(c.body().get("coveredLots").get(0).get("tradeId").asLong()).isEqualTo(a2);
        assertThat(c.body().get("coveredLots").get(0).get("carriedFrom").get("tradeId").asLong()).isEqualTo(l2);
        JsonNode left = optRow(ACC2, "ZEXA1 2027-01-15 7 C");
        assertThat(left.get("contracts").asInt()).isEqualTo(1);
        assertThat(left.get("lots").get(0).get("tradeId").asLong()).isEqualTo(a1);
    }

    @Test
    @DisplayName("调整后合约上新开仓 → OPTION_ADJUSTED_CONTRACT_OPEN；同代码其它行权价 → 201（普通合约）；调整到期日 → OPTION_ADJUSTED_NOT_DELIVERABLE")
    void adjustedContractNoOpenNoExpirationAdjust() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(post(TRADES, trade("BTO", 1, NEW, EXP, "5", "CALL", "1.00", "2026-12-08T09:45")
                .toString()), before, "OPTION_ADJUSTED_CONTRACT_OPEN", TRADES))
                .isEqualTo("ZEXA1 2027-01-15 5C 是拆股 / 合股调整后的合约，不能新开仓");

        ObjectNode adjust = json.createObjectNode();
        adjust.put("symbol", NEW);
        adjust.put("expirationDate", EXP);
        adjust.put("strike", "5");
        adjust.put("optionType", "CALL");
        adjust.put("newExpirationDate", "2027-01-14");
        adjust.putNull("note");
        assertThat(rejected422(post(TRADES + "/expiration-adjustments", adjust.toString()), before,
                "OPTION_ADJUSTED_NOT_DELIVERABLE", TRADES + "/expiration-adjustments"))
                .isEqualTo("ZEXA1 是拆股 / 合股调整后的合约，暂不支持调整到期日");

        long other = open("BTO", NEW, EXP, "7", "CALL", "1.00", "2026-12-08T09:45");
        JsonNode row = optRow(ACC2, "ZEXA1 2027-01-15 7 C");
        assertThat(row.get("adjusted").asBoolean()).isFalse();
        assertThat(row.get("deliverableSymbol").asText()).isEqualTo(NEW);
        assertThat(row.get("adjustmentLabel").isNull()).isTrue();
        assertThat(optionTrade(other).get("adjustedContract").isNull()).isTrue();
    }

    @Test
    @DisplayName("SPLIT_REMOVE / SPLIT_OPEN 不能单独修改或删除 → OPTION_TRADE_FROM_SPLIT")
    void splitRecordsNotEditable() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "13.00");
        edit.put("tradedAtLocal", "2026-12-08T09:45");
        edit.putNull("note");
        for (long id : new long[] {2, 3}) {
            assertThat(rejected422(exchange(HttpMethod.PUT, TRADES + "/" + id, edit.toString()), before,
                    "OPTION_TRADE_FROM_SPLIT", TRADES + "/" + id)).isEqualTo(FROM_SPLIT);
            assertThat(rejected422(exchange(HttpMethod.DELETE, TRADES + "/" + id, null), before,
                    "OPTION_TRADE_FROM_SPLIT", TRADES + "/" + id)).isEqualTo(FROM_SPLIT);
        }
    }

    // ======================================================================================= lock

    @Test
    @DisplayName("R7 期权：拆股时点 09:30 及之前新开 ZEXA 期权、平仓 ZEXA1 → STOCK_SPLIT_LOCKED（期权文案）；09:31 → 201")
    void optionLockAtSplitTime() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(post(TRADES, trade("BTO", 1, SYM, EXP, "3", "PUT", "1.00", "2026-12-07T09:30")
                .toString()), before, "STOCK_SPLIT_LOCKED", TRADES)).isEqualTo(R7_OPTION);
        ObjectNode close = trade("BTC", 1, NEW, EXP, "5", "CALL", "5.00", "2026-12-07T09:30");
        close.remove("multiplier");
        assertThat(rejected422(post(TRADES + "/closes", close.toString()), before, "STOCK_SPLIT_LOCKED",
                TRADES + "/closes")).as("ZEXA1 belongs to ZEXA").isEqualTo(R7_OPTION);
        assertThat(open("BTO", SYM, EXP, "3", "PUT", "1.00", "2026-12-07T09:31")).isPositive();
        assertThat(closeAdjusted("BTC", "5.00", "2026-12-07T09:31")).isPositive();
    }

    @Test
    @DisplayName("拆股时点之后受影响合约 3P 还有开仓（12-07 10:00 BTO）→ 保存与试算都 STOCK_SPLIT_LATER_OPTION_RECORDS，文案列第一个合约的第一笔")
    void laterRecordsRejected() {
        scenarioP();
        open("BTO", SYM, EXP, "3", "PUT", "1.00", "2026-11-25T10:05");
        open("BTO", SYM, EXP, "3", "PUT", "1.20", "2026-12-07T10:00");
        Map<String, Object> before = snapshot();
        String msg = "记录合股（8 : 1）会在 2026-12-07 09:30 把 ZEXA 2027-01-15 3P 移到调整后合约，"
                + "但该合约之后还有记录（2026-12-07 10:00 BTO 1 张），请先删除这些记录";
        assertThat(rejected422(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", NEW), adj(EXP, "3", "PUT", NEW)), before,
                "STOCK_SPLIT_LATER_OPTION_RECORDS", SPLITS)).isEqualTo(msg);
        assertThat(rejected422(previewWithResp(EFF, 8, 1), before, "STOCK_SPLIT_LATER_OPTION_RECORDS", PREVIEW))
                .isEqualTo(msg);
    }

    @Test
    @DisplayName("ZEXA1 已 BTC 后删除合股 → 请先删除 ZEXA1 2027-01-15 5C 的平仓（2026-12-08 09:45 BTC 1 张）；改交割现金不影响删除")
    void deleteAfterCloseAndAfterCash() {
        scenarioPWithSplit();
        long split = st.get("SPLIT");
        okDeliverableCash("22.50");
        long btc = closeAdjusted("BTC", "5.00", "2026-12-08T09:45");
        Map<String, Object> before = snapshot();
        assertThat(rejected422(deleteSplit(split), before, "STOCK_SPLIT_ADJUSTED_OPTION_USED", SPLITS + "/" + split))
                .isEqualTo("请先删除 ZEXA1 2027-01-15 5C 的平仓（2026-12-08 09:45 BTC 1 张）");
        assertThat(exchange(HttpMethod.DELETE, TRADES + "/" + btc, null).status()).isEqualTo(204);
        assertThat(deleteSplit(split).status()).as("cash set does not block delete").isEqualTo(204);
        assertThat(optRow(ACC2, C5_OLD)).isNotNull();
        assertThat(count("option_contract_adjustment")).isZero();
        JsonNode a = audits(ACC2, split).get(0);
        assertThat(a.get("before").get("options").get(0).get("deliverableCashPerContract").asText()).isEqualTo("22.50");
    }

    // ======================================================================================= deliverable cash

    @Test
    @DisplayName("交割现金字段校验：缺字段 / 负数 / 3 位小数 / 过大 → 400；不是数字 → BAD_REQUEST")
    void deliverableCashValidation() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        ObjectNode missing = cashReq(NEW, EXP, "5", "CALL", "1.00");
        missing.remove("deliverableCashPerContract");
        rejected400(putDeliverableCash(missing), before, ADJ_CASH, "deliverableCashPerContract=请填写每张交割现金");
        rejected400(putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", "-0.01")), before, ADJ_CASH,
                "deliverableCashPerContract=每张交割现金不能为负数");
        rejected400(putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", "1.005")), before, ADJ_CASH,
                "deliverableCashPerContract=每张交割现金最多 2 位小数");
        rejected400(putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", "10000000000000.00")), before, ADJ_CASH,
                "deliverableCashPerContract=每张交割现金过大");
        rejected400(putDeliverableCash(cashReq(" ", EXP, "5", "CALL", "1.00")), before, ADJ_CASH, "symbol=标的不能为空");
        badRequest(putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", "abc")), before, ADJ_CASH);
    }

    @Test
    @DisplayName("交割现金：普通合约 / 不存在 → ADJUSTED_CONTRACT_NOT_FOUND；ALL → 只读；同值不写审计；null 回到未定（审计 22.50 → —）；0.00 → 调整后（每张 12 股）")
    void deliverableCashLifecycle() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(putDeliverableCash(cashReq(SYM, EXP, "5", "CALL", "1.00")), before,
                "ADJUSTED_CONTRACT_NOT_FOUND", ADJ_CASH)).isEqualTo("该账户没有调整后合约 ZEXA 2027-01-15 5C");
        assertThat(rejected422(putDeliverableCash(cashReq(NEW, EXP, "6", "CALL", "1.00")), before,
                "ADJUSTED_CONTRACT_NOT_FOUND", ADJ_CASH)).isEqualTo("该账户没有调整后合约 ZEXA1 2027-01-15 6C");
        accountId = "ALL";
        assertGuardError(putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", "1.00")), READ_ONLY_CODE, ADJ_CASH);
        accountId = ACC2;

        okDeliverableCash("22.50");
        JsonNode same = okDeliverableCash("22.5");
        assertThat(same.get("deliverableCashPerContract").asText()).isEqualTo("22.50");
        assertThat(adjustedAudits(ACC2, 1)).as("same value writes no audit").hasSize(1);

        JsonNode cleared = okDeliverableCash(null);
        assertThat(cleared.get("deliverableCashPerContract").isNull()).isTrue();
        assertThat(cleared.get("deliverableCashPending").asBoolean()).isTrue();
        assertThat(cleared.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金）");
        JsonNode a = adjustedAudits(ACC2, 1);
        assertThat(a).hasSize(2);
        assertThat(a.get(0).get("changes").get(0).get("text").asText()).isEqualTo("每张交割现金：22.50 → —");

        JsonNode zero = okDeliverableCash("0.00");
        assertThat(zero.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股）");
        assertThat(zero.get("deliverableCashPending").asBoolean()).isFalse();
        overrideUnderlying(SYM, "40.00");
        assertThat(valuation(optRow(ACC2, C5_NEW))).isEqualTo("0.00 13.80 OK null | DELIVERABLE 按交割物估值 0.00");
    }

    @Test
    @DisplayName("1000 : 1：每张交割 0 股，标签「调整后（每张现金）」，覆盖 0；设现金 22.50 → 调整后（每张现金 22.50），现价 40 → 每张价值 0.00")
    void thousandToOne() {
        scenarioP();
        JsonNode r = okSplitWith("SPLIT", EFF, 1000, 1, adj(EXP, "5", "CALL", NEW));
        JsonNode o = r.get("split").get("options").get(0);
        assertThat(o.get("deliverableSharesPerContract").asInt()).isZero();
        assertThat(o.get("coveredShares").asInt()).isZero();
        JsonNode row = optRow(ACC2, C5_NEW);
        assertThat(row.get("adjustmentLabel").asText()).isEqualTo("调整后（每张现金）");
        assertThat(row.get("lots").get(0).get("requiredShares").asInt()).isZero();
        assertThat(okDeliverableCash("22.50").get("adjustmentLabel").asText()).isEqualTo("调整后（每张现金 22.50）");
        overrideUnderlying(SYM, "40.00");
        // call: max(0, 0 × 40 + 22.50 − 5 × 100) = 0
        assertThat(valuation(optRow(ACC2, C5_NEW))).isEqualTo("0.00 13.80 OK null | DELIVERABLE 按交割物估值 0.00");
    }

    // ======================================================================================= lists / summaries

    @Test
    @DisplayName("期权交易列表：action=SPLIT_REMOVE / SPLIT_OPEN 筛选；symbol=ZEXA 带出 ZEXA1 的记录，symbol=ZEXA1 只有调整后合约")
    void tradeListFilters() {
        scenarioPWithSplit();
        assertThat(optionList(ACC2, "action=SPLIT_REMOVE")).containsExactly("2 SPLIT_REMOVE ZEXA 2027-01-15 5 C 1 0.00 0.00");
        assertThat(optionList(ACC2, "action=SPLIT_OPEN")).containsExactly("3 SPLIT_OPEN ZEXA1 2027-01-15 5 C 1 13.80 null");
        assertThat(optionList(ACC2, "action=SPLIT_REMOVE,SPLIT_OPEN")).hasSize(2);
        assertThat(optionList(ACC2, "symbol=ZEXA")).hasSize(3);
        assertThat(optionList(ACC2, "symbol=ZEXA1")).containsExactly("3 SPLIT_OPEN ZEXA1 2027-01-15 5 C 1 13.80 null");
        Resp bad = get(TRADES + "?action=SPLIT");
        assertErrorShape(bad, 400, "BAD_REQUEST", TRADES);
        assertThat(details(bad)).containsExactly(
                "action=方向只能是 BTO、STO、BTC、STC、EXP、ASG、EXR、SPLIT_REMOVE、SPLIT_OPEN");
        accountId = "ALL";
        Resp all = get(TRADES + "?size=100&action=SPLIT_OPEN");
        assertThat(all.status()).isEqualTo(200);
        assertThat(all.body().get("items").get(0).get("accountName").asText()).isEqualTo("账户2");
        assertThat(all.body().get("items").get(0).get("carriedFrom").get("tradeId").asLong()).isEqualTo(1);
    }

    @Test
    @DisplayName("SPLIT_* 不进已平仓、不计盈亏汇总笔数；作废后 ZEXA1 计入 bySymbol ZEXA，closed symbol=ZEXA 带出")
    void summariesExcludeSplitRecords() {
        scenarioPWithSplit();
        assertThat(closedTotal(ACC2)).isEqualTo("0 0.00");
        JsonNode pnl = okAs(ACC2, PNL);
        assertThat(pnl.get("bySymbol")).isEmpty();
        setNow("2027-01-15T17:30");
        assertThat(expireResp(NEW, EXP, "5", "CALL").status()).isEqualTo(201);
        assertThat(closedTotal(ACC2)).isEqualTo("1 13.80");
        assertThat(okAs(ACC2, CLOSED + "?size=100&symbol=ZEXA").get("filteredCount").asInt()).isEqualTo(1);
        JsonNode by = okAs(ACC2, PNL).get("bySymbol");
        assertThat(by).hasSize(1);
        assertThat(by.get(0).get("symbol").asText()).isEqualTo(SYM);
        assertThat(by.get(0).get("closedCount").asInt()).isEqualTo(1);
    }

    @Test
    @DisplayName("普通合约行：adjusted false、deliverableSymbol = symbol、每张交割 = multiplier、valuationSource QUOTE / MANUAL_MARK、valuationLabel null")
    void ordinaryRowDefaults() {
        scenarioP();
        JsonNode row = optRow(ACC2, C5_OLD);
        assertThat(row.get("adjusted").asBoolean()).isFalse();
        assertThat(row.get("adjustedContractId").isNull()).isTrue();
        assertThat(row.get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(row.get("deliverableSharesPerContract").asInt()).isEqualTo(100);
        assertThat(row.get("deliverableCashPerContract").isNull()).isTrue();
        assertThat(row.get("deliverableCashPending").asBoolean()).isFalse();
        assertThat(row.get("adjustmentLabel").isNull()).isTrue();
        assertThat(row.get("splitTradeId").isNull()).isTrue();
        assertThat(row.get("lots").get(0).get("carriedFrom").isNull()).isTrue();
        overrideMark(SYM, EXP, "5", "CALL", "0.10");
        row = optRow(ACC2, C5_OLD);
        assertThat(row.get("valuationSource").asText()).isEqualTo("MANUAL_MARK");
        assertThat(row.get("valuationLabel").isNull()).isTrue();
        assertThat(row.get("deliverableValuePerContract").isNull()).isTrue();
        assertThat(optionTrade(1).get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(optionTrade(1).get("adjustedContract").isNull()).isTrue();
    }
}
