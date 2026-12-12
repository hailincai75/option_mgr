package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-028 股票拆股 / 合股: edge cases, the other rejection reasons and the contract details not
 * covered by the acceptance criteria (docs/api/FEAT-028.md, including the provisional decisions "疑问 1–6" that the
 * main session confirmed). Scenario S: see {@link Feat028StockSplitSystemTestBase}. Acceptance criteria: see
 * {@link Feat028StockSplitSystemTest}.
 */
@DisplayName("FEAT-028 股票拆股 / 合股（边界）")
class Feat028StockSplitBoundarySystemTest extends Feat028StockSplitSystemTestBase {

    static final String RATIO_RANGE = "比例两边须为 1–1000 的整数且不相等";
    static final String FROM_SPLIT = "该记录是拆股 / 合股或零股入账，请在持仓页或股票交易列表的对应操作中修改或删除";

    // =========================================================================================== request validation

    @Test
    @DisplayName("请求校验：比例 0 / 1001 / 1.5 / −2 / 缺失、生效日缺失、标的、备注 → 400；比例非数字、日期不存在 → BAD_REQUEST；先报字段错误再检查 R1；标的规范化为大写")
    void requestValidation() {
        scenarioS();
        Map<String, Object> before = snapshot();
        for (String path : List.of(PREVIEW, SPLITS)) {
            rejected400(post(path, splitBody(EFF, 0, 1).toString()), before, path, "ratioOld=" + RATIO_RANGE);
            rejected400(post(path, splitBody(EFF, 1, 1001).toString()), before, path, "ratioNew=" + RATIO_RANGE);
            rejected400(post(path, splitBody(EFF, 1.5, 1).toString()), before, path, "ratioOld=" + RATIO_RANGE);
            rejected400(post(path, splitBody(EFF, -2, 1).toString()), before, path, "ratioOld=" + RATIO_RANGE);
            rejected400(post(path, splitBody(EFF, null, 1).toString()), before, path, "ratioOld=比例不能为空");
            rejected400(post(path, splitBody(null, 8, 1).toString()), before, path, "effectiveDate=生效日不能为空");
            // body problems first; R1 (date in the future) is only checked once the body is valid
            rejected400(post(path, splitBody("2026-12-09", 8, 8).toString()), before, path, R5_NEW);
            badRequest(post(path, splitBody(EFF, "abc", 1).toString()), before, path);
            badRequest(post(path, splitBody("2026-02-30", 8, 1).toString()), before, path);
            badRequest(post(path, splitBody("2026/12/07", 8, 1).toString()), before, path);
            ObjectNode b = splitBody(EFF, 8, 1);
            b.put("symbol", "");
            rejected400(post(path, b.toString()), before, path, "symbol=标的不能为空");
            b.put("symbol", "ZE-XA");
            rejected400(post(path, b.toString()), before, path, "symbol=标的只能包含字母、数字和点");
            b.put("symbol", "ABCDEFGHIJK");
            rejected400(post(path, b.toString()), before, path, "symbol=标的最多 10 个字符");
        }
        ObjectNode longNote = splitBody(EFF, 8, 1);
        longNote.put("note", "x".repeat(501));
        rejected400(post(SPLITS, longNote.toString()), before, SPLITS, "note=备注最多 500 个字符");

        ObjectNode lower = splitBody(EFF, 8, 1);
        lower.put("symbol", "zexa");
        Resp p = post(PREVIEW, lower.toString());
        assertThat(p.status()).as("lower-case symbol -> %s", p.body()).isEqualTo(200);
        assertThat(p.body().get("symbol").asText()).isEqualTo(SYM);
        assertThat(p.body().get("sharesAfter").asInt()).isEqualTo(15);
    }

    @Test
    @DisplayName("R2 边界：12-08 09:30 整可记生效日 12-08；09:29 可记生效日 12-07；同一生效日只按拆股时点算")
    void r2Boundary() {
        scenarioS();
        setNow("2026-12-08T09:29");
        assertThat(okPreview(EFF, 8, 1).get("sharesAfter").asInt()).isEqualTo(15);
        setNow("2026-12-08T09:30");
        JsonNode r = okSplit("SPLIT", "2026-12-08", 8, 1);
        assertThat(r.get("tradedAtLocal").asText()).isEqualTo("2026-12-08T09:30:00");
        assertThat(head(r.get("split"))).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-08 2026-12-08T14:30:00Z "
                + "2026-12-08T09:30:00 124→15 1172.00→1132.87 75.5247");
    }

    // =========================================================================================== R3 / too large

    @Test
    @DisplayName("R3：账户 3 没有 ZEXA → 该账户在 2026-12-07 09:30 没有 ZEXA 持股；只在 09:31 买入同样被拒（之后的记录不算）")
    void r3NoShares() {
        scenarioS();
        createAccount3();
        accountId = ACC3;
        Map<String, Object> before = snapshot();
        String r3 = "该账户在 2026-12-07 09:30 没有 ZEXA 持股";
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_NO_SHARES", SPLITS)).isEqualTo(r3);
        assertThat(rejected422(previewResp(EFF, 8, 1), before, "STOCK_SPLIT_NO_SHARES", PREVIEW)).isEqualTo(r3);

        depositId("1000.00", "2026-12-01T10:00");
        st.put("Y", buyId(SYM, 8, "80.00", "2026-12-07T09:31"));
        before = snapshot();
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_NO_SHARES", SPLITS)).isEqualTo(r3);
    }

    @Test
    @DisplayName("规则 3：调整后 10,000,000 股可以；12,400,000 股 → 调整后 ZEXA 为 12,400,000 股，超过上限 10,000,000 股")
    void sharesTooLarge() {
        scenarioS();
        createAccount3();
        accountId = ACC3;
        st.put("BIG", transferInId(SYM, 10000, "10000.00", "2026-11-01"));
        JsonNode p = okPreview(EFF, 1, 1000);
        assertThat(p.get("sharesAfter").asInt()).isEqualTo(10_000_000);
        transferInId(SYM, 2400, "2400.00", "2026-11-02");
        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitResp(EFF, 1, 1000), before, "STOCK_SPLIT_SHARES_TOO_LARGE", SPLITS))
                .isEqualTo("调整后 ZEXA 为 12,400,000 股，超过上限 10,000,000 股");
    }

    // =========================================================================================== 09:30 ordering

    @Test
    @DisplayName("规则 2 / 边界：生效日 00:00 的转入和 09:30 整的买入在拆股之前（参与分配、被锁定），09:31 的买入在之后（不调整、可改可删）；列表同一时间拆股在上；类型、日期筛选")
    void ordering0930() {
        scenarioS();
        st.put("X0", transferInId(SYM, 8, "80.00", EFF));
        st.put("X1", buyId(SYM, 8, "64.00", "2026-12-07T09:30"));
        st.put("X2", buyId(SYM, 8, "72.00", "2026-12-07T09:31"));

        // H = 124 + 8 + 8 = 140 → N 17, f 0.5; T2 4, X0 1, X1 1, T1 17 − 6 = 11; fraction 900 × 0.5 / 11.5 = 39.13
        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
                + "140→17 1316.00→1276.87 75.1100");
        assertThat(fraction(p)).isEqualTo("0.5000 39.13 T1 null null null null null");
        assertThat(detailLots(p)).containsExactly(
                "T1 TRANSFER_IN 90 900.00 → 11 860.87 78.2609 true",
                "T2 BUY 34 272.00 → 4 272.00 68.0000 false",
                "X0 TRANSFER_IN 8 80.00 → 1 80.00 80.0000 false",
                "X1 BUY 8 64.00 → 1 64.00 64.0000 false");

        okSplit("SPLIT", EFF, 8, 1);
        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("25 1348.87 53.9548 0.5000");
        assertThat(lots(row)).containsExactly("T1 TRANSFER_IN 100 11 860.87 78.2609", "T2 BUY 34 4 272.00 68.0000",
                "X0 TRANSFER_IN 8 1 80.00 80.0000", "X1 BUY 8 1 64.00 64.0000", "X2 BUY 8 8 72.00 9.0000");
        assertThat(adjustments(row).get(4)).as("09:31 lot not adjusted").isEqualTo("X2 []");

        assertThat(stockList(ACC2, "")).as("tradedAt desc, SPLIT above the other 09:30 record").containsExactly(
                "X2 BUY", "SPLIT SPLIT", "X1 BUY", "X0 TRANSFER_IN", "S1 SELL", "T2 BUY", "T1 TRANSFER_IN");
        assertThat(stockList(ACC2, "type=SPLIT")).containsExactly("SPLIT SPLIT");
        assertThat(stockList(ACC2, "startDate=2026-12-07&endDate=2026-12-07")).containsExactly(
                "X2 BUY", "SPLIT SPLIT", "X1 BUY", "X0 TRANSFER_IN");
        assertThat(stockList(ACC2, "type=SPLIT&startDate=2026-12-08")).isEmpty();

        Map<String, Object> before = snapshot();
        assertThat(rejected422(deleteStock(st.get("X1")), before, "STOCK_SPLIT_LOCKED",
                STOCK_TRADES + "/" + st.get("X1"))).isEqualTo(R7);
        assertThat(rejected422(deleteStock(st.get("X0")), before, "STOCK_SPLIT_LOCKED",
                STOCK_TRADES + "/" + st.get("X0"))).isEqualTo(R7);
        ObjectNode into = json.createObjectNode();
        into.put("shares", 8);
        into.put("amount", "72.00");
        into.put("tradedAtLocal", "2026-12-07T09:30");
        into.putNull("note");
        assertThat(rejected422(putStock(st.get("X2"), into), before, "STOCK_SPLIT_LOCKED",
                STOCK_TRADES + "/" + st.get("X2"))).as("不能把时间改进锁定范围").isEqualTo(R7);
        into.put("tradedAtLocal", "2026-12-07T09:45");
        Resp moved = putStock(st.get("X2"), into);
        assertThat(moved.status()).as("09:31 → 09:45 stays after the split -> %s", moved.body()).isEqualTo(200);
        assertThat(deleteStock(st.get("X2")).status()).as("record after the split can be deleted").isEqualTo(204);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("17 1276.87 75.1100 0.5000");
    }

    // =========================================================================================== 疑问 1

    @Test
    @DisplayName("暂定做法 1：非最早批次调整后 0 股，其成本先并入最早一批再分零股成本（L1 90 900.00 + L2 3 30.00，8 : 1 → L1 11 股 880.00、零股 0.6250 50.00，整股 880.00 = 930.00 − 50.00）")
    void zeroShareLaterLotCostMergedIntoEarliest() {
        scenarioS();
        createAccount3();
        accountId = ACC3;
        depositId("100.00", "2026-11-01T09:00");
        st.put("L1", transferInId(SYM, 90, "900.00", "2026-11-01"));
        st.put("L2", buyId(SYM, 3, "30.00", "2026-11-02T10:00"));
        // H 93, N 11, f 0.625; L2 → 0 (its 30.00 goes to L1: 930.00); fraction 930 × 0.625 / 11.625 = 50.00
        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
                + "93→11 930.00→880.00 80.0000");
        assertThat(fraction(p)).isEqualTo("0.6250 50.00 L1 null null null null null");
        assertThat(detailLots(p)).containsExactly("L1 TRANSFER_IN 90 900.00 → 11 880.00 80.0000 true",
                "L2 BUY 3 30.00 → 0 0.00 null false");
        okSplit("SPLIT3", EFF, 8, 1);
        JsonNode row = zexaRow(ACC3);
        assertThat(pos(row)).isEqualTo("11 880.00 80.0000 0.6250");
        assertThat(lots(row)).as("0-share lot no longer listed").containsExactly("L1 TRANSFER_IN 90 11 880.00 80.0000");
        assertThat(pending(row)).containsExactly("SPLIT3 2026-12-07 8:1 合股 8 : 1 0.6250 50.00 L1");
    }

    // =========================================================================================== replay (规则 10)

    @Test
    @DisplayName("规则 10：先录 12-08 10:00 卖出 100 股再补 8 : 1 → SHARES_INSUFFICIENT 指出那笔（试算同样）")
    void replaySharesInsufficient() {
        scenarioS();
        sellSharesId(SYM, 100, "9000.00", "2026-12-08T10:00");
        Map<String, Object> before = snapshot();
        String msg = "记录合股（8 : 1）后 2026-12-08 10:00 的卖出 ZEXA 100 股将超过当时持股 15 股";
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "SHARES_INSUFFICIENT", SPLITS)).isEqualTo(msg);
        assertThat(rejected422(previewResp(EFF, 8, 1), before, "SHARES_INSUFFICIENT", PREVIEW)).isEqualTo(msg);
    }

    @Test
    @DisplayName("规则 10：先录 12-08 10:00 指定 T1 卖出 12 股再补 8 : 1 → STOCK_LOTS_INVALID（T1 当时只剩 11 股）")
    void replayLotsInvalid() {
        scenarioS();
        ObjectNode sell = stockBody("SELL", 12, "1100.00", "2026-12-08T10:00");
        sell.remove("shares");
        sell.putArray("selectedLots").addObject().put("tradeId", st.get("T1")).put("shares", 12);
        Resp s = post(STOCK_TRADES, sell.toString());
        assertThat(s.status()).as("SELL T1 12 -> %s", s.body()).isEqualTo(201);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_LOTS_INVALID", SPLITS))
                .isEqualTo("记录合股（8 : 1）后，2026-12-08 10:00 卖出 ZEXA 12 股 选中的批次 转入 2026-10-01 当时只剩 11 股");
    }

    @Test
    @DisplayName("规则 10：拆股时点之后卖出的 call（12-07 10:00 STO 10C）→ 8 : 1 后 15 股不够覆盖 → COVERAGE_INSUFFICIENT；1 : 2 后 248 股够 → 成功")
    void replayCoverage() {
        scenarioS();
        open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-12-07T10:00");
        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "COVERAGE_INSUFFICIENT", SPLITS))
                .isEqualTo("记录合股（8 : 1）后 2026-12-07 10:00 起 ZEXA 不足以覆盖卖出的 call：需要 100 股，持有 15 股");
        JsonNode r = okSplit("SPLIT", EFF, 1, 2);
        assertThat(r.get("split").get("sharesAfter").asInt()).isEqualTo(248);
        JsonNode row = zexaRow(ACC2);
        assertThat(row.get("shares").asInt() + "/" + row.get("coveredShares").asInt() + "/"
                + row.get("availableShares").asInt()).isEqualTo("248/100/148");
    }

    @Test
    @DisplayName("FEAT-054：拆股之后的可选批次为调整后的值（12-07 10:00：T1 11 股 860.87、T2 4 股 272.00）；拆股记录不是批次、不能取可选批次")
    void lotChoicesAfterSplit() {
        scenarioSWithSplit();
        JsonNode c = okAs(ACC2, LOT_CHOICES + "?symbol=ZEXA&tradedAtLocal=2026-12-07T10:00");
        List<String> out = new java.util.ArrayList<>();
        c.get("lots").forEach(l -> out.add(label(l.get("tradeId").asLong()) + " " + l.get("remainingShares").asInt()
                + " " + l.get("remainingCost").asText() + " " + l.get("costPerShare").asText()));
        assertThat(out).containsExactly("T1 11 860.87 78.2609", "T2 4 272.00 68.0000");

        long split = st.get("SPLIT");
        Map<String, Object> before = snapshot();
        assertThat(rejected422(get(STOCK_TRADES + "/" + split + "/lot-choices"), before, "BUSINESS_RULE_VIOLATION",
                STOCK_TRADES + "/" + split + "/lot-choices")).isEqualTo("只有股票卖出可以修改所选批次");
        ObjectNode sell = stockBody("SELL", 1, "90.00", "2026-12-08T10:00");
        sell.remove("shares");
        sell.putArray("selectedLots").addObject().put("tradeId", split).put("shares", 1);
        rejected422(post(STOCK_TRADES, sell.toString()), before, "STOCK_LOTS_INVALID", STOCK_TRADES);
    }

    // =========================================================================================== 多次拆股

    @Test
    @DisplayName("同一标的多次拆股：12-03 1 : 3 再 12-07 8 : 1（按调整后整股算）→ T1 34 股 886.96、T2 12 股 272.00、零股 0.5000 13.04；补更早的拆股、在 12-05 录股票 → R7；删 12-03 → R8；从最近一次起逐个删除可恢复")
    void multipleSplits() {
        scenarioS();
        okSplit("SP1", "2026-12-03", 1, 3);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("372 1172.00 3.1505 null");
        // H 372 (T1 270, T2 102) → N 46, f 0.5; T2 ⌊102/8⌋ = 12; T1 34; fraction 900 × 0.5 / 34.5 = 13.04
        JsonNode r = okSplit("SP2", EFF, 8, 1);
        assertThat(head(r.get("split"))).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z "
                + "2026-12-07T09:30:00 372→46 1172.00→1158.96 25.1948");
        assertThat(fraction(r.get("split"))).isEqualTo("0.5000 13.04 T1 PENDING null null null null");
        JsonNode row = zexaRow(ACC2);
        assertThat(pos(row)).isEqualTo("46 1158.96 25.1948 0.5000");
        assertThat(lots(row)).containsExactly("T1 TRANSFER_IN 100 34 886.96 26.0871", "T2 BUY 34 12 272.00 22.6667");
        assertThat(adjustments(row)).containsExactly(
                "T1 [SP1 2026-12-03 1:3 拆股 1 : 3 90→270 900.00→900.00, SP2 2026-12-07 8:1 合股 8 : 1 270→34 900.00→886.96]",
                "T2 [SP1 2026-12-03 1:3 拆股 1 : 3 34→102 272.00→272.00, SP2 2026-12-07 8:1 合股 8 : 1 102→12 272.00→272.00]");
        assertThat(pending(row)).containsExactly("SP2 2026-12-07 8:1 合股 8 : 1 0.5000 13.04 T1");

        Map<String, Object> before = snapshot();
        assertThat(rejected422(splitResp("2026-12-05", 1, 2), before, "STOCK_SPLIT_LOCKED", SPLITS))
                .as("暂定做法 3：新拆股须晚于最近一次").isEqualTo(R7);
        assertThat(rejected422(post(STOCK_TRADES, stockBody("BUY", 3, "90.00", "2026-12-05T10:00").toString()),
                before, "STOCK_SPLIT_LOCKED", STOCK_TRADES)).as("以最近一次为界").isEqualTo(R7);
        assertThat(rejected422(deleteSplit(st.get("SP1")), before, "STOCK_SPLIT_NOT_DELETABLE",
                SPLITS + "/" + st.get("SP1")))
                .isEqualTo("只能删除 ZEXA 最近一次拆股 / 合股，且之后没有 ZEXA 股票记录（2026-12-07 合股 8 : 1）");

        assertThat(deleteSplit(st.get("SP2")).status()).isEqualTo(204);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("372 1172.00 3.1505 null");
        assertThat(deleteSplit(st.get("SP1")).status()).isEqualTo(204);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("124 1172.00 9.4516 null");
    }

    // =========================================================================================== options (FEAT-062 replaced R6)

    @Test
    @DisplayName("FEAT-062：已过到期日未处理的期权也受影响；试算 options[] 按到期日排序；不填新代码保存 → 第一个缺的合约")
    void expiredUnprocessedAndSeveralOptions() {
        scenarioS();
        open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-11-25T10:05");
        open("STO", SYM, "2026-12-04", "10", "PUT", "30.00", "2026-11-25T10:00");
        Map<String, Object> before = snapshot();
        JsonNode p = okPreview(EFF, 8, 1);
        List<String> labels = new java.util.ArrayList<>();
        p.get("options").forEach(o -> labels.add(o.get("contractLabel").asText() + " " + o.get("direction").asText()));
        assertThat(labels).containsExactly("ZEXA 2026-12-04 10 P SHORT", "ZEXA 2026-12-18 10 C SHORT");
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED", SPLITS))
                .isEqualTo("请填写 ZEXA 2026-12-04 10P 调整后的代码");
    }

    @Test
    @DisplayName("FEAT-062 R7（期权）：已记 8 : 1 后，修改 / 删除 09:30 的 BTC、补录拆股前的开仓 → STOCK_SPLIT_LOCKED 期权文案；拆股之后新开仓照常")
    void optionWritesLocked() {
        scenarioS();
        open("STO", SYM, "2026-12-18", "10", "CALL", "50.00", "2026-11-25T10:00");
        long btc = closeId("BTC", SYM, "2026-12-18", "10", "CALL", "20.00", "2026-12-07T09:30");
        okSplit("SPLIT", EFF, 8, 1);

        Map<String, Object> before = snapshot();
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "20.00");
        edit.put("tradedAtLocal", "2026-12-07T09:31");
        edit.putNull("note");
        assertThat(rejected422(exchange(HttpMethod.PUT, TRADES + "/" + btc, edit.toString()), before,
                "STOCK_SPLIT_LOCKED", TRADES + "/" + btc)).isEqualTo(R7_OPTION);
        assertThat(rejected422(exchange(HttpMethod.DELETE, TRADES + "/" + btc, null), before,
                "STOCK_SPLIT_LOCKED", TRADES + "/" + btc)).isEqualTo(R7_OPTION);
        Resp backfill = post(TRADES, trade("STO", 1, SYM, "2026-12-18", "10", "PUT", "30.00",
                "2026-12-01T10:00").toString());
        assertThat(rejected422(backfill, before, "STOCK_SPLIT_LOCKED", TRADES)).isEqualTo(R7_OPTION);

        Resp after = post(TRADES, trade("STO", 1, SYM, "2026-12-18", "10", "PUT", "30.00",
                "2026-12-07T10:00").toString());
        assertThat(after.status()).as("opening after the split time -> %s", after.body()).isEqualTo(201);
    }

    @Test
    @DisplayName("R7（被指派）：12-04 put 被指派得到的股票在拆股时点之前，已记 8 : 1 后删除该被指派 → STOCK_SPLIT_LOCKED（同时命中先报期权文案）")
    void r7Assignment() {
        scenarioS();
        open("STO", SYM, "2026-12-04", "10", "PUT", "30.00", "2026-11-25T10:00");
        ObjectNode asg = json.createObjectNode();
        asg.put("symbol", SYM);
        asg.put("expirationDate", "2026-12-04");
        asg.put("strike", "10");
        asg.put("optionType", "PUT");
        asg.put("contracts", 1);
        asg.put("assignmentDate", "2026-12-04");
        asg.put("assignmentFee", "0.00");
        asg.putNull("note");
        Resp a = post(TRADES + "/assignments", asg.toString());
        assertThat(a.status()).as("assignment -> %s", a.body()).isEqualTo(201);
        long asgId = a.body().get("id").asLong();
        JsonNode r = okSplit("SPLIT", EFF, 8, 1);
        assertThat(r.get("split").get("sharesBefore").asInt()).as("assigned 100 shares before the split").isEqualTo(224);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(exchange(HttpMethod.DELETE, TRADES + "/" + asgId, null), before, "STOCK_SPLIT_LOCKED",
                TRADES + "/" + asgId)).isEqualTo(R7_OPTION);
    }

    // =========================================================================================== fraction cash

    @Test
    @DisplayName("零股入账校验与状态：未入账时修改 / 删除 → 还没有入账；金额 / 日期校验；404；0.00 允许（全记亏损 −39.13，流水 0.00 也写）；生效日当天可入账；再入账 → R11；内容相同 → 没有修改；改到生效日前 → R10")
    void fractionCashValidationAndStates() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        String path = cashPath(split);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(putCash(split, "46.00", "2026-12-08"), before, "STOCK_SPLIT_FRACTION_NOT_SETTLED", path))
                .isEqualTo("该零股还没有入账");
        assertThat(rejected422(deleteCash(split), before, "STOCK_SPLIT_FRACTION_NOT_SETTLED", path))
                .isEqualTo("该零股还没有入账");

        rejected400(postCash(split, null, "2026-12-08"), before, path, "amount=金额不能为空");
        rejected400(postCash(split, "-1.00", "2026-12-08"), before, path, "amount=金额不能为负数");
        rejected400(postCash(split, "1.001", "2026-12-08"), before, path, "amount=金额最多 2 位小数");
        rejected400(postCash(split, "99999999999999.00", "2026-12-08"), before, path, "amount=金额过大");
        rejected400(postCash(split, "46.00", null), before, path, "receivedDate=到账日期不能为空");
        rejected400(postCash(split, "46.00", "2026-12-09"), before, path, "receivedDate=到账日期不能晚于今天");
        ObjectNode longNote = cashBody("46.00", "2026-12-08", "x".repeat(501));
        rejected400(post(path, longNote.toString()), before, path, "note=备注最多 500 个字符");
        badRequest(postCash(split, "abc", "2026-12-08"), before, path);
        badRequest(postCash(split, "46.00", "2026-13-01"), before, path);

        Resp nf = postCash(99, "46.00", "2026-12-08");
        assertErrorShape(nf, 404, "NOT_FOUND", cashPath(99));
        assertThat(nf.body().get("message").asText()).isEqualTo("Stock split 99 not found");
        Resp notSplit = postCash(st.get("T1"), "46.00", "2026-12-08");
        assertErrorShape(notSplit, 404, "NOT_FOUND", cashPath(st.get("T1")));
        rejected400(postCash(99, null, "2026-12-08"), before, cashPath(99), "amount=金额不能为空");
        assertThat(snapshot()).isEqualTo(before);

        JsonNode c = okCash("CASH", split, "0.00", EFF);
        assertThat(c.get("amount").asText()).isEqualTo("0.00");
        assertThat(c.get("cashChange").asText()).isEqualTo("0.00");
        assertThat(c.get("pricePerShare").asText()).isEqualTo("0.0000");
        assertThat(c.get("realizedPnl").asText()).isEqualTo("-39.13");
        assertThat(c.get("tradedAtLocal").asText()).isEqualTo("2026-12-07T16:00:00");
        JsonNode lr = ledgerRow(ACC2, "STOCK_FRACTION_CASH", c.get("id").asLong());
        assertThat(lr).as("0.00 also writes a ledger row").isNotNull();
        assertThat(lr.get("amount").asText()).isEqualTo("0.00");
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
        assertThat(closedTotal(ACC2)).isEqualTo("2 -19.13");

        before = snapshot();
        assertThat(rejected422(postCash(split, "46.00", "2026-12-08"), before, "STOCK_SPLIT_FRACTION_ALREADY_SETTLED",
                path)).isEqualTo("该零股已经入账");
        assertThat(rejected422(putCash(split, "0.00", EFF), before, "NO_CHANGES", path)).isEqualTo("没有修改");
        rejected400(putCash(split, "46.00", "2026-12-06"), before, path, R10);

        // the generic stock-trade endpoints refuse SPLIT / FRACTION_CASH records
        long cashId = st.get("CASH");
        assertThat(rejected422(deleteStock(cashId), before, "STOCK_TRADE_FROM_SPLIT", STOCK_TRADES + "/" + cashId))
                .isEqualTo(FROM_SPLIT);
        assertThat(rejected422(putStock(cashId, sellEdit(1, "1.00", "2026-12-07T16:00")), before,
                "STOCK_TRADE_FROM_SPLIT", STOCK_TRADES + "/" + cashId)).isEqualTo(FROM_SPLIT);
        assertThat(stockList(ACC2, "type=FRACTION_CASH")).containsExactly("CASH FRACTION_CASH");
    }

    @Test
    @DisplayName("没有零股的拆股（1 : 2）入账 → 该拆股 / 合股没有零股")
    void fractionCashWithoutFraction() {
        scenarioS();
        long split = okSplit("SPLIT", EFF, 1, 2).get("id").asLong();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(postCash(split, "46.00", "2026-12-08"), before, "STOCK_SPLIT_NO_FRACTION",
                cashPath(split))).isEqualTo("该拆股 / 合股没有零股");
    }

    @Test
    @DisplayName("零股入账修改 / 删除使现金为负 → CASH_INSUFFICIENT（Q19 重放）")
    void fractionCashEditCashInsufficient() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        setNow("2026-12-11T10:00");
        okCash("CASH", split, "46.00", "2026-12-10");
        ObjectNode w = json.createObjectNode();
        w.put("type", "WITHDRAWAL");
        w.put("amount", "4894.00");
        w.put("occurredAtLocal", "2026-12-10T17:00");
        w.putNull("remark");
        Resp wr = post(TRANSFERS, w.toString());
        assertThat(wr.status()).as("withdraw all -> %s", wr.body()).isEqualTo(201);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(putCash(split, "40.00", "2026-12-10"), before, "CASH_INSUFFICIENT", cashPath(split)))
                .startsWith("可用现金不足：修改后");
        assertThat(rejected422(deleteCash(split), before, "CASH_INSUFFICIENT", cashPath(split)))
                .startsWith("可用现金不足：删除后");
    }

    // =========================================================================================== split GET / PUT / generic endpoints

    @Test
    @DisplayName("拆股查询与改备注：404（不存在 / 不是拆股 / 其它账户）、id 非整数 400；改备注 → 审计；备注相同 → 没有修改；改比例 → 只能修改备注；带相同的其它字段忽略")
    void getAndEditNote() {
        scenarioS();
        ObjectNode body = splitBody(EFF, 8, 1);
        body.put("note", "合股通知");
        Resp saved = post(SPLITS, body.toString());
        assertThat(saved.status()).isEqualTo(201);
        assertThat(saved.body().get("note").asText()).isEqualTo("合股通知");
        long split = saved.body().get("id").asLong();
        st.put("SPLIT", split);

        Resp nf = getSplit(99);
        assertErrorShape(nf, 404, "NOT_FOUND", SPLITS + "/99");
        assertThat(nf.body().get("message").asText()).isEqualTo("Stock split 99 not found");
        assertErrorShape(getSplit(1), 404, "NOT_FOUND", SPLITS + "/1");
        assertErrorShape(get(SPLITS + "/abc"), 400, "BAD_REQUEST", SPLITS + "/abc");
        assertErrorShape(getAs(A, SPLITS + "/" + split), 404, "NOT_FOUND", SPLITS + "/" + split);

        String p = SPLITS + "/" + split;
        Map<String, Object> before = snapshot();
        assertThat(rejected422(putSplit(split, json.createObjectNode().put("note", "合股通知")), before, "NO_CHANGES", p))
                .isEqualTo("没有修改");
        ObjectNode ratio = json.createObjectNode();
        ratio.put("note", "x");
        ratio.put("ratioOld", 2);
        assertThat(rejected422(putSplit(split, ratio), before, "STOCK_SPLIT_NOT_EDITABLE", p))
                .isEqualTo("拆股 / 合股只能修改备注，其它录错请删除后重新录入");
        ObjectNode date = json.createObjectNode();
        date.put("note", "x");
        date.put("effectiveDate", "2026-12-06");
        assertThat(rejected422(putSplit(split, date), before, "STOCK_SPLIT_NOT_EDITABLE", p))
                .isEqualTo("拆股 / 合股只能修改备注，其它录错请删除后重新录入");
        rejected400(putSplit(split, json.createObjectNode().put("note", "x".repeat(501))), before, p,
                "note=备注最多 500 个字符");

        ObjectNode same = splitBody(EFF, 8, 1);
        same.put("note", "券商通知 12-07 生效");
        Resp ok = putSplit(split, same);
        assertThat(ok.status()).as("PUT note -> %s", ok.body()).isEqualTo(200);
        assertThat(ok.body().get("note").asText()).isEqualTo("券商通知 12-07 生效");
        assertThat(ok.body().get("hasAuditLog").asBoolean()).isTrue();
        assertSplitRecordShape(ok.body());
        List<JsonNode> a = audits(ACC2, split);
        assertThat(a).hasSize(1);
        assertThat(a.get(0).get("operation").asText()).isEqualTo("UPDATE");
        assertThat(a.get(0).get("summary").asText()).isEqualTo("合股 ZEXA 8 : 1（生效日 2026-12-07）");
        assertThat(a.get(0).get("changes")).hasSize(1);
        assertThat(a.get(0).get("changes").get(0).get("field").asText()).isEqualTo("note");
        assertThat(a.get(0).get("changes").get(0).get("label").asText()).isEqualTo("备注");
        assertThat(a.get(0).get("before").get("note").asText()).isEqualTo("合股通知");
        assertThat(a.get(0).get("after").get("note").asText()).isEqualTo("券商通知 12-07 生效");
        assertThat(a.get(0).get("after").get("effectiveAtLocal").asText()).isEqualTo("2026-12-07T09:30:00");

        Resp cleared = putSplit(split, json.createObjectNode());
        assertThat(cleared.status()).as("note absent = cleared -> %s", cleared.body()).isEqualTo(200);
        assertThat(cleared.body().get("note").isNull()).isTrue();
    }

    @Test
    @DisplayName("通用股票接口：PUT / DELETE 拆股记录 → STOCK_TRADE_FROM_SPLIT；POST type SPLIT / FRACTION_CASH → 400；类型筛选未知值的文案；已平仓 action 不接受 FRACTION_CASH")
    void genericStockEndpoints() {
        scenarioSWithSplit();
        long split = st.get("SPLIT");
        Map<String, Object> before = snapshot();
        assertThat(rejected422(deleteStock(split), before, "STOCK_TRADE_FROM_SPLIT", STOCK_TRADES + "/" + split))
                .isEqualTo(FROM_SPLIT);
        assertThat(rejected422(putStock(split, sellEdit(1, "1.00", "2026-12-07T09:30")), before,
                "STOCK_TRADE_FROM_SPLIT", STOCK_TRADES + "/" + split)).isEqualTo(FROM_SPLIT);

        Resp s = post(STOCK_TRADES, stockBody("SPLIT", 1, "1.00", "2026-12-08T10:00").toString());
        assertErrorShape(s, 400, "VALIDATION_ERROR", STOCK_TRADES);
        assertThat(details(s)).contains("type=拆股 / 合股请在持仓页记录");
        Resp f = post(STOCK_TRADES, stockBody("FRACTION_CASH", 1, "1.00", "2026-12-08T10:00").toString());
        assertErrorShape(f, 400, "VALIDATION_ERROR", STOCK_TRADES);
        assertThat(details(f)).contains("type=零股现金请在持仓页入账");
        assertThat(snapshot()).isEqualTo(before);

        Resp badType = get(STOCK_TRADES + "?type=SPLIT,FOO");
        assertErrorShape(badType, 400, "BAD_REQUEST", STOCK_TRADES);
        assertThat(details(badType)).containsExactly(
                "type=类型只能是 BUY、SELL、TRANSFER_IN、ASSIGN_BUY、ASSIGN_SELL、EXERCISE_BUY、EXERCISE_SELL、SPLIT、FRACTION_CASH");
        assertErrorShape(get(CLOSED + "?action=FRACTION_CASH"), 400, "BAD_REQUEST", CLOSED);
        assertThat(closedStock(ACC2, split)).as("拆股本身不进已平仓").isNull();
    }
}
