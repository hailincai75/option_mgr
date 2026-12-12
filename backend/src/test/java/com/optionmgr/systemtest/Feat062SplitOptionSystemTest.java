package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-062 拆股 / 合股时的期权处理: acceptance criteria 1–9 of
 * docs/requirements/FEAT-062-split-option-adjustment.md over HTTP, checked against docs/api/FEAT-062.md. Edge cases are
 * in {@link Feat062SplitOptionBoundarySystemTest}. Scenario P: see {@link Feat062SplitOptionSystemTestBase}.
 *
 * <p>"开仓价 0.15" of the requirement is not stored (only the net incl. fees, contract "暂定做法 4"); the opening is
 * checked by its net amount 13.80 (per contract 13.80).
 */
@DisplayName("FEAT-062 拆股 / 合股时的期权处理（验收标准）")
class Feat062SplitOptionSystemTest extends Feat062SplitOptionSystemTestBase {

    /** Contract example: options[0] of the preview (acceptance 1). */
    static final String AC1_OPTION = """
            {
              "symbol": "ZEXA", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
              "contractLabel": "ZEXA 2027-01-15 5 C", "direction": "SHORT", "contracts": 1, "multiplier": 100,
              "openingNetTotal": "13.80", "averageNetPerContract": "13.80", "frozenCash": "0.00",
              "lots": [
                { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00",
                  "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "adjustedTradeId": null }
              ],
              "newSymbol": "ZEXA1", "newSymbolDefault": "ZEXA1", "newSymbolProblem": null,
              "newContractLabel": "ZEXA1 2027-01-15 5 C",
              "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": null,
              "coveredShares": 12, "adjustedContractId": null, "removeTradeId": null
            }""";

    // ============================================================================================== AC 1

    @Test
    @DisplayName("AC1 试算 8 : 1 → 股票 100 → 12 股、零股 0.5000（40.00）；期权区 ZEXA 5C 空头 1 张，预填 ZEXA1，结转开仓净额 13.80，每张交割 12 股、现金未定、覆盖 12 股；不产生记录")
    void ac1_preview() {
        scenarioP();
        Map<String, Object> before = snapshot();
        JsonNode p = okPreview(EFF, 8, 1);
        assertThat(head(p)).isEqualTo("REVERSE_SPLIT 合股 8 : 1 2026-12-07 2026-12-07T14:30:00Z 2026-12-07T09:30:00 "
                + "100→12 1000.00→960.00 80.0000");
        assertThat(fraction(p)).isEqualTo("0.5000 40.00 T1 null null null null null");
        assertThat(p.get("options")).hasSize(1);
        assertThat(p.get("options").get(0)).isEqualTo(parse(AC1_OPTION));
        // explicitly given new symbol → same result
        assertThat(okPreviewWith(EFF, 8, 1, adj(EXP, "5", "CALL", NEW)).get("options").get(0))
                .isEqualTo(parse(AC1_OPTION));
        assertThat(snapshot()).as("preview writes nothing").isEqualTo(before);
    }

    // ============================================================================================== AC 2

    @Test
    @DisplayName("AC2 记 8 : 1（ZEXA1）→ ZEXA 12 股 960.00、覆盖 12、可用 0；没有 ZEXA 5C，有 ZEXA1 5C 空头 1 张（批次开仓 11-25 10:00、开仓净额 13.80）；交易列表拆股移除（0.00）+ 拆股调整开仓；期权已实现汇总、已平仓、现金不变")
    void ac2_save() {
        scenarioP();
        JsonNode pnlBefore = okAs(ACC2, PNL);
        JsonNode closedBefore = okAs(ACC2, CLOSED + "?size=100");
        long ledger = count("cash_ledger_entry");
        long audits = count("audit_record");

        JsonNode r = okSplitWith("SPLIT", EFF, 8, 1, adj(EXP, "5", "CALL", NEW));
        assertThat(r.get("id").asLong()).as("split = stock #2").isEqualTo(2);
        JsonNode o = r.get("split").get("options").get(0);
        assertThat(o).isEqualTo(parse(AC1_OPTION.replace("\"adjustedTradeId\": null", "\"adjustedTradeId\": 3")
                .replace("\"adjustedContractId\": null", "\"adjustedContractId\": 1")
                .replace("\"removeTradeId\": null", "\"removeTradeId\": 2")));
        assertThat(okGetSplit(2)).isEqualTo(r);

        assertThat(pos(zexaRow(ACC2))).isEqualTo("12 960.00 80.0000 0.5000");
        assertThat(zexaCover(ACC2)).isEqualTo("12 12 0");

        assertThat(optRow(ACC2, C5_OLD)).as("ZEXA 5C removed").isNull();
        JsonNode row = optRow(ACC2, C5_NEW);
        assertThat(row).as("ZEXA1 5C").isNotNull();
        assertThat(row.get("direction").asText()).isEqualTo("SHORT");
        assertThat(row.get("contracts").asInt()).isEqualTo(1);
        assertThat(row.get("openingNetTotal").asText()).isEqualTo("13.80");
        assertThat(row.get("averageNetPerContract").asText()).as("每张开仓净额").isEqualTo("13.80");
        assertThat(row.get("frozenCash").asText()).isEqualTo("0.00");
        assertThat(row.get("adjusted").asBoolean()).isTrue();
        assertThat(row.get("adjustedContractId").asLong()).isEqualTo(1);
        assertThat(row.get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(row.get("deliverableSharesPerContract").asInt()).isEqualTo(12);
        assertThat(row.get("deliverableCashPerContract").isNull()).isTrue();
        assertThat(row.get("deliverableCashPending").asBoolean()).isTrue();
        assertThat(row.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金）");
        assertThat(row.get("splitTradeId").asLong()).isEqualTo(2);
        assertThat(row.get("splitRatioLabel").asText()).isEqualTo("合股 8 : 1");
        assertThat(row.get("splitEffectiveDate").asText()).isEqualTo(EFF);
        assertThat(row.get("underlyingShares").asInt()).isEqualTo(12);
        assertThat(row.get("coveredShares").asInt()).isEqualTo(12);
        assertThat(row.get("assignable").asBoolean()).isFalse();
        assertThat(row.get("exercisable").asBoolean()).isFalse();
        assertThat(row.get("expirationAdjustable").asBoolean()).isFalse();
        JsonNode lot = row.get("lots").get(0);
        assertThat(row.get("lots")).hasSize(1);
        assertThat(lot.get("tradeId").asLong()).isEqualTo(3);
        assertThat(lot.get("action").asText()).isEqualTo("SPLIT_OPEN");
        assertThat(lot.get("tradedAt").asText()).as("原开仓时间").isEqualTo("2026-11-25T15:00:00Z");
        assertThat(lot.get("tradedAtLocal").asText()).isEqualTo("2026-11-25T10:00:00");
        assertThat(lot.get("originalNetAmount").asText()).isEqualTo("13.80");
        assertThat(lot.get("remainingNetAmount").asText()).isEqualTo("13.80");
        assertThat(lot.get("requiredShares").asInt()).isEqualTo(12);
        assertThat(lot.get("coverage").asText()).isEqualTo("CHECKED");
        assertThat(lot.get("carriedFrom")).isEqualTo(parse("{ \"tradeId\": 1, \"action\": \"STO\" }"));

        assertThat(optionList(ACC2, "")).containsExactly(
                "3 SPLIT_OPEN ZEXA1 2027-01-15 5 C 1 13.80 null",
                "2 SPLIT_REMOVE ZEXA 2027-01-15 5 C 1 0.00 0.00",
                "1 STO ZEXA 2027-01-15 5 C 1 13.80 null");
        JsonNode open = optionTrade(3);
        assertThat(open).isEqualTo(parse("""
                {
                  "accountId": 2, "accountName": "账户2", "id": 3,
                  "symbol": "ZEXA1", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
                  "action": "SPLIT_OPEN", "contracts": 1, "multiplier": 100, "netAmount": "13.80",
                  "tradedAt": "2026-12-07T14:30:00Z", "tradedAtLocal": "2026-12-07T09:30:00",
                  "cashChange": "0.00", "frozenChange": "0.00", "contractLabel": "ZEXA1 2027-01-15 5 C", "note": null,
                  "ledgerEntryId": null, "createdAt": "2026-12-08T15:00:00Z", "coveredLots": null, "realizedPnl": null,
                  "hasAuditLog": false, "expiredDirection": null, "assignment": null, "exercise": null,
                  "splitTradeId": 2, "splitDirection": "SHORT",
                  "carriedFrom": { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00" },
                  "adjustedContract": { "id": 1, "symbol": "ZEXA1", "contractLabel": "ZEXA1 2027-01-15 5 C",
                                        "originalContractLabel": "ZEXA 2027-01-15 5 C",
                                        "splitRatioLabel": "合股 8 : 1", "splitEffectiveDate": "2026-12-07" },
                  "deliverableSymbol": "ZEXA"
                }"""));
        JsonNode remove = optionTrade(2);
        assertThat(remove.get("action").asText()).isEqualTo("SPLIT_REMOVE");
        assertThat(remove.get("realizedPnl").asText()).isEqualTo("0.00");
        assertThat(remove.get("cashChange").asText()).isEqualTo("0.00");
        assertThat(remove.get("frozenChange").asText()).isEqualTo("0.00");
        assertThat(remove.get("ledgerEntryId").isNull()).isTrue();
        assertThat(remove.get("splitTradeId").asLong()).isEqualTo(2);
        assertThat(remove.get("splitDirection").asText()).isEqualTo("SHORT");
        assertThat(remove.get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(remove.get("coveredLots")).isEqualTo(parse("""
                [ { "tradeId": 1, "action": "STO", "tradedAt": "2026-11-25T15:00:00Z", "tradedAtLocal": "2026-11-25T10:00:00",
                    "contracts": 1, "netAmount": "13.80", "frozen": "0.00", "carriedFrom": null } ]"""));
        assertThat(remove.get("adjustedContract").get("id").asLong()).isEqualTo(1);

        assertThat(realizedPart(okAs(ACC2, PNL))).as("期权已实现汇总不变 (FEAT-063 snapshot fields aside)")
                .isEqualTo(realizedPart(pnlBefore));
        assertThat(okAs(ACC2, CLOSED + "?size=100")).as("SPLIT_REMOVE 不进已平仓").isEqualTo(closedBefore);
        assertThat(cash(ACC2)).isEqualTo(CASH_X);
        assertThat(count("cash_ledger_entry")).as("no ledger rows").isEqualTo(ledger);
        assertThat(count("audit_record")).as("saving writes no audit").isEqualTo(audits);
    }

    // ============================================================================================== AC 3

    @Test
    @DisplayName("AC3 已记 8 : 1：卖出 ZEXA 1 股 → 覆盖不足；STO ZEXA 2027-01-15 10C 1 张 → 需要 100 股、可用 0")
    void ac3_coverage() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        rejected422(post(STOCK_TRADES, stockBody("SELL", 1, "40.00", "2026-12-08T09:45").toString()), before,
                "COVERAGE_INSUFFICIENT", STOCK_TRADES);
        String msg = rejected422(post(TRADES, trade("STO", 1, SYM, EXP, "10", "CALL", "5.00", "2026-12-08T09:45")
                .toString()), before, "COVERAGE_INSUFFICIENT", TRADES);
        assertThat(msg).contains("需要 100 股 ZEXA，可用 0 股（持有 12 股，其中 12 股已覆盖其它 call）");
    }

    // ============================================================================================== AC 4

    @Test
    @DisplayName("AC4 现价 40.00 → ZEXA1 5C 每张 0.00、市值 0.00、未实现 +13.80（按交割物估值、交割现金未定）；45.00 → −40.00 / −26.20；无报价 → 无报价；Greeks —，组合 Greeks 不含它")
    void ac4_deliverableValuation() {
        scenarioPWithSplit();
        overrideUnderlying(SYM, "40.00");
        JsonNode row = optRow(ACC2, C5_NEW);
        assertThat(valuation(row)).isEqualTo("0.00 13.80 OK null | DELIVERABLE 按交割物估值、交割现金未定 0.00");
        assertThat(row.get("unrealizedPnlPercent").asText()).isEqualTo("100.00");
        assertThat(row.get("underlyingQuote").get("symbol").asText()).isEqualTo(SYM);
        assertThat(row.get("underlyingQuote").get("price").asText()).isEqualTo("40.00");
        assertThat(row.get("optionQuote").get("contractStatus").asText()).isEqualTo("NEVER_QUOTED");
        assertThat(row.get("optionQuote").get("mark").isNull()).isTrue();
        JsonNode g = row.get("greeks");
        assertThat(g.get("status").asText()).isEqualTo("NOT_APPLICABLE");
        assertThat(g.get("label").asText()).isEqualTo("—");
        assertThat(g.get("deltaPosition").isNull()).isTrue();
        assertThat(g.get("ivPercent").isNull()).isTrue();
        JsonNode lot = row.get("lots").get(0);
        assertThat(lot.get("marketValue").asText()).isEqualTo("0.00");
        assertThat(lot.get("unrealizedPnl").asText()).isEqualTo("13.80");

        JsonNode group = greeksGroup(ACC2, SYM);
        assertThat(group).as("ZEXA greeks group").isNotNull();
        assertThat(group.get("adjustedCount").asInt()).isEqualTo(1);
        assertThat(group.get("excludedLabel").asText()).isEqualTo("1 个调整后合约不算 Greeks，未计入");
        assertThat(greeksGroup(ACC2, NEW)).as("no group for the new symbol").isNull();
        assertThat(okAs(ACC2, GREEKS).get("portfolio").get("adjustedCount").asInt()).isEqualTo(1);

        overrideUnderlying(SYM, "45.00");
        assertThat(valuation(optRow(ACC2, C5_NEW)))
                .isEqualTo("-40.00 -26.20 OK null | DELIVERABLE 按交割物估值、交割现金未定 40.00");

        assertThat(deleteUnderlyingOverride(SYM).status()).isBetween(200, 204);
        row = optRow(ACC2, C5_NEW);
        assertThat(valuation(row)).isEqualTo("null null NO_QUOTE 无报价 | null null null");
    }

    // ============================================================================================== AC 5

    @Test
    @DisplayName("AC5 现价 40.00，设交割现金 22.50 → 市值 −2.50、未实现 +11.30、不再标未定，审计 — → 22.50；手动 mark 0.10 → −10.00 / +3.80；清除 mark → −2.50")
    void ac5_deliverableCashAndManualMark() {
        scenarioPWithSplit();
        overrideUnderlying(SYM, "40.00");
        JsonNode c = okDeliverableCash("22.50");
        assertThat(c).isEqualTo(parse("""
                {
                  "id": 1, "accountId": 2, "accountName": "账户2",
                  "symbol": "ZEXA1", "expirationDate": "2027-01-15", "strike": "5", "optionType": "CALL",
                  "contractLabel": "ZEXA1 2027-01-15 5 C", "multiplier": 100,
                  "originalContractLabel": "ZEXA 2027-01-15 5 C",
                  "splitTradeId": 2, "splitRatioLabel": "合股 8 : 1", "splitEffectiveDate": "2026-12-07",
                  "deliverableSymbol": "ZEXA", "deliverableSharesPerContract": 12, "deliverableCashPerContract": "22.50",
                  "deliverableCashPending": false, "adjustmentLabel": "调整后（每张 12 股 + 现金 22.50）",
                  "hasAuditLog": true
                }"""));
        JsonNode row = optRow(ACC2, C5_NEW);
        assertThat(valuation(row)).isEqualTo("-2.50 11.30 OK null | DELIVERABLE 按交割物估值 2.50");
        assertThat(row.get("deliverableCashPending").asBoolean()).isFalse();
        assertThat(row.get("deliverableCashPerContract").asText()).isEqualTo("22.50");
        assertThat(row.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 12 股 + 现金 22.50）");

        JsonNode a = adjustedAudits(ACC2, 1);
        assertThat(a).hasSize(1);
        assertThat(a.get(0).get("operation").asText()).isEqualTo("UPDATE");
        assertThat(a.get(0).get("objectType").asText()).isEqualTo("ADJUSTED_CONTRACT");
        assertThat(a.get(0).get("summary").asText()).isEqualTo("调整后合约 ZEXA1 2027-01-15 5C（合股 8 : 1）");
        assertThat(a.get(0).get("changes")).hasSize(1);
        assertThat(a.get(0).get("changes").get(0).get("text").asText()).isEqualTo("每张交割现金：— → 22.50");
        assertThat(a.get(0).get("before").get("deliverableCashPerContract").isNull()).isTrue();
        assertThat(a.get(0).get("after").get("deliverableCashPerContract").asText()).isEqualTo("22.50");
        assertThat(a.get(0).get("sideEffects")).isEmpty();

        overrideMark(NEW, EXP, "5", "CALL", "0.10");
        row = optRow(ACC2, C5_NEW);
        assertThat(valuation(row)).isEqualTo("-10.00 3.80 OK null | MANUAL_MARK 手动 mark null");
        assertThat(row.get("optionQuote").get("mark").asText()).isEqualTo("0.10");

        assertThat(deleteMarkOverride("?symbol=ZEXA1&expirationDate=2027-01-15&strike=5&optionType=CALL").status())
                .isBetween(200, 204);
        assertThat(valuation(optRow(ACC2, C5_NEW))).isEqualTo("-2.50 11.30 OK null | DELIVERABLE 按交割物估值 2.50");
    }

    // ============================================================================================== AC 6

    @Test
    @DisplayName("AC6 BTC ZEXA1 5C 1 张实付 5.00 → 已实现 +8.80、覆盖释放（可用 12）；已平仓与汇总按交割标的 ZEXA")
    void ac6_close() {
        scenarioPWithSplit();
        long btc = closeAdjusted("BTC", "5.00", "2026-12-08T09:45");
        JsonNode t = optionTrade(btc);
        assertThat(t.get("realizedPnl").asText()).isEqualTo("8.80");
        assertThat(t.get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(t.get("adjustedContract").get("id").asLong()).isEqualTo(1);
        assertThat(t.get("coveredLots").get(0).get("tradeId").asLong()).isEqualTo(3);
        assertThat(t.get("coveredLots").get(0).get("tradedAtLocal").asText()).isEqualTo("2026-11-25T10:00:00");
        assertThat(t.get("coveredLots").get(0).get("carriedFrom").get("tradeId").asLong()).isEqualTo(1);
        assertThat(zexaCover(ACC2)).isEqualTo("12 0 12");
        assertThat(optRow(ACC2, C5_NEW)).isNull();
        assertThat(cash(ACC2)).isEqualTo("8.80 / 0.00 / 8.80");

        JsonNode closed = null;
        for (JsonNode i : okAs(ACC2, CLOSED + "?size=100").get("items")) {
            if (i.get("type").asText().equals("OPTION") && i.get("id").asLong() == btc) {
                closed = i;
            }
        }
        assertThat(closed).as("closed row of the BTC").isNotNull();
        assertThat(closed.get("symbol").asText()).isEqualTo(NEW);
        assertThat(closed.get("deliverableSymbol").asText()).isEqualTo(SYM);
        assertThat(closed.get("realizedPnl").asText()).isEqualTo("8.80");
        assertThat(okAs(ACC2, CLOSED + "?size=100").get("filteredCount").asInt()).as("SPLIT_REMOVE not listed").isEqualTo(1);
        JsonNode bySymbol = okAs(ACC2, PNL).get("bySymbol");
        assertThat(bySymbol).hasSize(1);
        assertThat(bySymbol.get(0).get("symbol").asText()).as("按交割标的归属").isEqualTo(SYM);
        assertThat(bySymbol.get(0).get("closedCount").asInt()).isEqualTo(1);
        assertThat(bySymbol.get(0).get("realizedPnl").asText()).isEqualTo("8.80");
        assertThat(okAs(ACC2, CLOSED + "?size=100&symbol=ZEXA").get("filteredCount").asInt()).isEqualTo(1);
    }

    @Test
    @DisplayName("AC6 时钟 2027-01-15 17:30 作废 ZEXA1 5C → 已实现 +13.80，ZEXA 可用 12")
    void ac6_expire() {
        scenarioPWithSplit();
        setNow("2027-01-15T17:30");
        Resp r = expireResp(NEW, EXP, "5", "CALL");
        assertThat(r.status()).as("expire ZEXA1 -> %s", r.body()).isEqualTo(201);
        assertThat(r.body().get("realizedPnl").asText()).isEqualTo("13.80");
        assertThat(zexaCover(ACC2)).isEqualTo("12 0 12");
        assertThat(cash(ACC2)).isEqualTo(CASH_X);
    }

    @Test
    @DisplayName("AC6 记被指派 → ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权")
    void ac6_assignmentRejected() {
        scenarioPWithSplit();
        Map<String, Object> before = snapshot();
        assertThat(rejected422(post(ASSIGNMENTS, assignBody(NEW, EXP, "5", "CALL", "2026-12-07").toString()), before,
                "OPTION_ADJUSTED_NOT_DELIVERABLE", ASSIGNMENTS)).isEqualTo("ZEXA1 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权");
    }

    // ============================================================================================== AC 7

    @Test
    @DisplayName("AC7 账户 4：put 与多头。记 8 : 1（都为 ZEXA1）→ ZEXA 2 股；两个拆股移除 0.00；ZEXA1 5P 空头 20.00、冻结 500.00；ZEXA1 3P 多头 −8.00；现金 1,012.00 / 500.00 不变；现价 40.00 → 5P −20.00 / 0.00，3P 0.00 / −8.00")
    void ac7_putAndLong() {
        setNow(NOW);
        assertThat(createAccount("账户2")).isEqualTo(ACC2);
        assertThat(createAccount("账户3")).isEqualTo(ACC3);
        assertThat(createAccount("账户4")).isEqualTo("4");
        accounts.add("4");
        accountId = "4";
        depositId("1000.00", "2026-11-01T09:00");
        st.put("T4", transferInId(SYM, 16, "160.00", "2026-11-01"));
        long p5 = open("STO", SYM, EXP, "5", "PUT", "20.00", "2026-11-25T10:00");
        long p3 = open("BTO", SYM, EXP, "3", "PUT", "8.00", "2026-11-25T10:05");
        assertThat(cash("4")).isEqualTo("1012.00 / 500.00 / 512.00");

        JsonNode r = okSplitWith("SPLIT4", EFF, 8, 1, adj(EXP, "5", "PUT", NEW), adj(EXP, "3", "PUT", NEW));
        assertThat(r.get("split").get("fraction").isNull()).as("16 / 8 = 2, no fraction").isTrue();
        assertThat(zexaRow("4").get("shares").asInt()).isEqualTo(2);
        JsonNode opts = r.get("split").get("options");
        assertThat(opts).hasSize(2);
        assertThat(opts.get(0).get("contractLabel").asText()).as("strike 3 before 5").isEqualTo("ZEXA 2027-01-15 3 P");
        assertThat(opts.get(0).get("direction").asText()).isEqualTo("LONG");
        assertThat(opts.get(0).get("openingNetTotal").asText()).isEqualTo("-8.00");
        assertThat(opts.get(1).get("direction").asText()).isEqualTo("SHORT");
        assertThat(opts.get(1).get("frozenCash").asText()).isEqualTo("500.00");
        assertThat(opts.get(1).get("coveredShares").isNull()).isTrue();

        int removes = 0;
        for (JsonNode i : okAs("4", TRADES + "?size=100&action=SPLIT_REMOVE").get("items")) {
            assertThat(i.get("realizedPnl").asText()).isEqualTo("0.00");
            removes++;
        }
        assertThat(removes).isEqualTo(2);
        JsonNode p5n = optRow("4", "ZEXA1 2027-01-15 5 P");
        assertThat(p5n.get("direction").asText()).isEqualTo("SHORT");
        assertThat(p5n.get("openingNetTotal").asText()).isEqualTo("20.00");
        assertThat(p5n.get("frozenCash").asText()).isEqualTo("500.00");
        JsonNode p3n = optRow("4", "ZEXA1 2027-01-15 3 P");
        assertThat(p3n.get("direction").asText()).isEqualTo("LONG");
        assertThat(p3n.get("openingNetTotal").asText()).isEqualTo("-8.00");
        assertThat(optRow("4", "ZEXA 2027-01-15 5 P")).isNull();
        assertThat(optRow("4", "ZEXA 2027-01-15 3 P")).isNull();
        assertThat(cash("4")).isEqualTo("1012.00 / 500.00 / 512.00");
        assertThat(p5).isNotEqualTo(p3);

        overrideUnderlying(SYM, "40.00");
        assertThat(valuation(optRow("4", "ZEXA1 2027-01-15 5 P")))
                .isEqualTo("-20.00 0.00 OK null | DELIVERABLE 按交割物估值、交割现金未定 20.00");
        assertThat(valuation(optRow("4", "ZEXA1 2027-01-15 3 P")))
                .isEqualTo("0.00 -8.00 OK null | DELIVERABLE 按交割物估值、交割现金未定 0.00");
    }

    // ============================================================================================== AC 8

    @Test
    @DisplayName("AC8 记 1 : 2 → ZEXA 200 股，ZEXA1 5C 每张交割 200 股、覆盖 200")
    void ac8_forwardSplit() {
        scenarioP();
        okSplitWith("SPLIT", EFF, 1, 2, adj(EXP, "5", "CALL", NEW));
        assertThat(zexaCover(ACC2)).isEqualTo("200 200 0");
        JsonNode row = optRow(ACC2, C5_NEW);
        assertThat(row.get("deliverableSharesPerContract").asInt()).isEqualTo(200);
        assertThat(row.get("lots").get(0).get("requiredShares").asInt()).isEqualTo(200);
        assertThat(row.get("adjustmentLabel").asText()).isEqualTo("调整后（每张 200 股 + 现金）");
    }

    @Test
    @DisplayName("AC8 新代码为空 → 请填写 ZEXA 2027-01-15 5C 调整后的代码；为 ZEXA → 调整后代码不能与标的相同；不填该项 → 422；都不产生记录")
    void ac8_newSymbolValidation() {
        scenarioP();
        Map<String, Object> before = snapshot();
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "")), before, SPLITS,
                "optionAdjustments[0].newSymbol=请填写 ZEXA 2027-01-15 5C 调整后的代码");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "  ")), before, SPLITS,
                "optionAdjustments[0].newSymbol=请填写 ZEXA 2027-01-15 5C 调整后的代码");
        rejected400(splitWithResp(EFF, 8, 1, adj(EXP, "5", "CALL", "zexa")), before, SPLITS,
                "optionAdjustments[0].newSymbol=调整后代码不能与标的相同");
        assertThat(rejected422(splitResp(EFF, 8, 1), before, "STOCK_SPLIT_OPTION_SYMBOL_REQUIRED", SPLITS))
                .isEqualTo("请填写 ZEXA 2027-01-15 5C 调整后的代码");
    }

    // ============================================================================================== AC 9

    @Test
    @DisplayName("AC9 已记 8 : 1：修改或删除 11-25 的 STO → R7（期权）；删除合股 → 恢复 ZEXA 100 股、ZEXA 5C 空头 1 张（13.80，覆盖 100），移除、结转、ZEXA1 消失")
    void ac9_lockAndDelete() {
        scenarioPWithSplit();
        long split = st.get("SPLIT");
        Map<String, Object> before = snapshot();
        com.fasterxml.jackson.databind.node.ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "14.00");
        edit.put("tradedAtLocal", "2026-11-25T10:00");
        edit.put("multiplier", 100);
        edit.putNull("note");
        assertThat(rejected422(exchange(HttpMethod.PUT, TRADES + "/1", edit.toString()), before, "STOCK_SPLIT_LOCKED",
                TRADES + "/1")).isEqualTo(R7_OPTION);
        assertThat(rejected422(exchange(HttpMethod.DELETE, TRADES + "/1", null), before, "STOCK_SPLIT_LOCKED",
                TRADES + "/1")).isEqualTo(R7_OPTION);

        Resp del = deleteSplit(split);
        assertThat(del.status()).as("DELETE split -> %s", del.body()).isEqualTo(204);
        assertThat(pos(zexaRow(ACC2))).isEqualTo("100 1000.00 10.0000 null");
        assertThat(zexaCover(ACC2)).isEqualTo("100 100 0");
        JsonNode row = optRow(ACC2, C5_OLD);
        assertThat(row).as("ZEXA 5C restored").isNotNull();
        assertThat(row.get("direction").asText()).isEqualTo("SHORT");
        assertThat(row.get("openingNetTotal").asText()).isEqualTo("13.80");
        assertThat(row.get("adjusted").asBoolean()).isFalse();
        assertThat(row.get("lots").get(0).get("tradeId").asLong()).isEqualTo(1);
        assertThat(row.get("lots").get(0).get("requiredShares").asInt()).isEqualTo(100);
        assertThat(optRow(ACC2, C5_NEW)).isNull();
        assertThat(get(TRADES + "/2").status()).isEqualTo(404);
        assertThat(get(TRADES + "/3").status()).isEqualTo(404);
        assertThat(optionList(ACC2, "")).containsExactly("1 STO ZEXA 2027-01-15 5 C 1 13.80 null");
        assertThat(cash(ACC2)).isEqualTo(CASH_X);

        JsonNode a = audits(ACC2, split).get(0);
        assertThat(a.get("operation").asText()).isEqualTo("DELETE");
        assertThat(a.get("before").get("options")).isEqualTo(parse("""
                [ { "contractLabel": "ZEXA 2027-01-15 5 C", "direction": "SHORT", "contracts": 1,
                    "newContractLabel": "ZEXA1 2027-01-15 5 C", "deliverableSharesPerContract": 12,
                    "deliverableCashPerContract": null } ]"""));
    }

    @Test
    @DisplayName("AC9 ZEXA1 已作废后删除合股 → 请先删除 ZEXA1 2027-01-15 5C 的到期作废")
    void ac9_deleteAfterExpiration() {
        scenarioPWithSplit();
        long split = st.get("SPLIT");
        setNow("2027-01-15T17:30");
        assertThat(expireResp(NEW, EXP, "5", "CALL").status()).isEqualTo(201);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(deleteSplit(split), before, "STOCK_SPLIT_ADJUSTED_OPTION_USED", SPLITS + "/" + split))
                .isEqualTo("请先删除 ZEXA1 2027-01-15 5C 的到期作废");
    }
}
