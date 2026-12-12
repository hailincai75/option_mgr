package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;

/**
 * QA system tests for FEAT-061 被指派 / 行权时权利金不转入股票成本 (docs/requirements/FEAT-061-premium-not-in-stock-cost.md,
 * contract docs/api/FEAT-061.md, Q328–Q332 all A): the option side of an assignment / exercise realizes the covered lots'
 * opening net (short +, long −); the stock side is strike × shares (CEILING / DOWN) ± the fee. Acceptance 1–7 and 9 over
 * HTTP; acceptance 8 (migration V24) in {@link Feat061PremiumMigrationSystemTest}.
 *
 * <p>Profiles {@code test} + {@code e2e}, random port (never 8080), in-memory H2, clock 2026-12-08 10:00 New York.
 * Fictional ticker ZEXA, multiplier 100, fees 0.00 unless noted; each scenario in its own new account (account 1 stays
 * empty):
 * <ul>
 *   <li>P: deposit 10,000.00; 2026-09-15 STO 1 ZEXA 2026-10-16 40 P net 150.00; 2026-10-16 assigned; 2026-11-10 sell 100
 *       ZEXA net 4,200.00.</li>
 *   <li>C: 2026-10-01 transfer in 100 ZEXA cost 3,900.00; 2026-10-20 STO 1 ZEXA 2026-11-20 42 C net 80.00; 2026-11-20
 *       assigned.</li>
 *   <li>LC: deposit 10,000.00; 2026-10-01 BTO 1 ZEXA 2026-11-20 35 C net 260.00; 2026-11-20 exercised.</li>
 *   <li>LP: deposit 1,000.00; 2026-10-01 transfer in 100 ZEXA 3,900.00; BTO 1 ZEXA 2026-11-20 38 P net 120.00;
 *       2026-11-20 exercised.</li>
 * </ul>
 */
@DisplayName("FEAT-061 被指派 / 行权时权利金不转入股票成本（验收标准与边界）")
class Feat061PremiumSystemTest extends Feat035AllAccountsSystemTestBase {

    static final String SYM = "ZEXA";
    static final String NOW = "2026-12-08T10:00";
    static final String PNL = "/api/pnl-summary";
    static final String CLOSED = "/api/closed-trades";
    static final String STATS = "/api/statistics";
    static final String AUDIT = "/api/audit-log";

    // =========================================================================================== scenarios

    /** New account named {@code name}, made the API account. */
    String newAccount(String name) {
        String id = createAccount(name);
        accountId = id;
        return id;
    }

    /** Scenario P up to the STO; returns the STO id. */
    long scenarioPOpen() {
        setNow(NOW);
        newAccount("P");
        depositId("10000.00", "2026-09-01T10:00");
        return open("STO", SYM, "2026-10-16", "40", "PUT", "150.00", "2026-09-15T10:00");
    }

    Resp assign(String exp, String strike, String type, int contracts, String date, String fee) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", SYM);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("assignmentDate", date);
        n.put("assignmentFee", fee);
        n.putNull("note");
        return post(TRADES + "/assignments", n.toString());
    }

    Resp exercise(String exp, String strike, String type, int contracts, String date, String fee) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", SYM);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("exerciseDate", date);
        n.put("exerciseFee", fee);
        n.putNull("note");
        return post(TRADES + "/exercises", n.toString());
    }

    JsonNode ok201(Resp r) {
        assertThat(r.status()).as("-> %s", r.body()).isEqualTo(201);
        return r.body();
    }

    JsonNode getOk(String path) {
        Resp r = get(path);
        assertThat(r.status()).as("GET %s -> %s", path, r.body()).isEqualTo(200);
        return r.body();
    }

    String cashLine() {
        JsonNode s = getOk("/api/cash/summary");
        return s.get("totalCash").asText() + " / " + s.get("frozenCash").asText() + " / " + s.get("availableCash").asText();
    }

    /** "type id realizedPnl" of every closed row, newest first, then "count total". */
    List<String> closed(String query) {
        JsonNode c = getOk(CLOSED + "?size=100" + query);
        List<String> out = new ArrayList<>();
        c.get("items").forEach(i -> out.add(i.get("type").asText() + " " + i.get("id").asLong() + " "
                + i.get("realizedPnl").asText()));
        out.add(c.get("filteredCount").asInt() + " " + c.get("filteredRealizedPnlTotal").asText());
        return out;
    }

    /** "option count pnl | stock count pnl | total" of the pnl summary for the range. */
    String pnl(String start, String end) {
        JsonNode p = getOk(PNL + "?startDate=" + start + "&endDate=" + end);
        return part(p.get("option")) + " | " + part(p.get("stock")) + " | " + p.get("realizedPnlTotal").asText();
    }

    static String part(JsonNode p) {
        return p.get("closedCount").asInt() + " " + p.get("realizedPnl").asText();
    }

    JsonNode stockTrade(long id) {
        return getOk(STOCK_TRADES + "/" + id);
    }

    /** "shares originalCost remainingCost costPerShare" of the ZEXA lot {@code tradeId}. */
    String lot(long tradeId) {
        for (JsonNode p : getOk("/api/stock-positions").get("positions")) {
            for (JsonNode l : p.get("lots")) {
                if (l.get("tradeId").asLong() == tradeId) {
                    return l.get("remainingShares").asInt() + " " + l.get("originalCost").asText() + " "
                            + l.get("remainingCost").asText() + " " + l.get("costPerShare").asText();
                }
            }
        }
        return null;
    }

    // =========================================================================================== AC 1–3

    @Test
    @DisplayName("AC1 场景 P 被指派 → 期权已实现 +150.00；批次 100 股、成本 4,000.00、每股 40.0000；现金 −4,000.00、冻结 −4,000.00")
    void ac1_putAssigned() {
        long sto = scenarioPOpen();
        assertThat(cashLine()).isEqualTo("10150.00 / 4000.00 / 6150.00");
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        assertThat(a.get("realizedPnl").asText()).isEqualTo("150.00");
        assertThat(a.get("cashChange").asText()).isEqualTo("-4000.00");
        assertThat(a.get("frozenChange").asText()).isEqualTo("-4000.00");
        assertThat(a.get("tradedAtLocal").asText()).isEqualTo("2026-10-16T16:00:00");
        assertThat(a.get("coveredLots").get(0).get("tradeId").asLong()).isEqualTo(sto);
        JsonNode as = a.get("assignment");
        assertThat(as.get("premium").asText()).isEqualTo("150.00");
        assertThat(as.get("shares").asInt()).isEqualTo(100);
        assertThat(as.get("purchaseAmount").asText()).isEqualTo("4000.00");
        assertThat(as.get("stockCost").asText()).isEqualTo("4000.00");
        assertThat(as.get("stockCostPerShare").asText()).isEqualTo("40.0000");
        long stockId = as.get("stockTradeId").asLong();
        JsonNode s = stockTrade(stockId);
        assertThat(s.get("type").asText()).isEqualTo("ASSIGN_BUY");
        assertThat(s.get("amount").asText()).isEqualTo("4000.00");
        assertThat(s.get("pricePerShare").asText()).isEqualTo("40.0000");
        assertThat(lot(stockId)).isEqualTo("100 4000.00 4000.00 40.0000");
        assertThat(getOk(TRADES + "/" + a.get("id").asLong()).get("realizedPnl").asText()).isEqualTo("150.00");
        assertThat(cashLine()).isEqualTo("6150.00 / 0.00 / 6150.00");
    }

    @Test
    @DisplayName("AC2 指派费 5.00 → 批次成本 4,005.00（每股 40.0500），期权 +150.00，现金 −4,005.00")
    void ac2_putAssignedWithFee() {
        scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "5.00"));
        assertThat(a.get("realizedPnl").asText()).isEqualTo("150.00");
        assertThat(a.get("cashChange").asText()).isEqualTo("-4005.00");
        assertThat(a.get("assignment").get("stockCost").asText()).isEqualTo("4005.00");
        assertThat(a.get("assignment").get("stockCostPerShare").asText()).isEqualTo("40.0500");
        assertThat(stockTrade(a.get("assignment").get("stockTradeId").asLong()).get("amount").asText())
                .isEqualTo("4005.00");
    }

    @Test
    @DisplayName("AC3 场景 P 全部记录 → 卖出 +200.00；10 月期权 1 笔 +150.00、11 月股票 1 笔 +200.00、全年 +350.00；已平仓 2 笔 +350.00")
    void ac3_periods() {
        scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        long sell = sellSharesId(SYM, 100, "4200.00", "2026-11-10T10:00");
        JsonNode s = stockTrade(sell);
        assertThat(s.get("soldCost").asText()).isEqualTo("4000.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("200.00");
        assertThat(pnl("2026-10-01", "2026-10-31")).isEqualTo("1 150.00 | 0 0.00 | 150.00");
        assertThat(pnl("2026-11-01", "2026-11-30")).isEqualTo("0 0.00 | 1 200.00 | 200.00");
        assertThat(pnl("2026-01-01", "2026-12-31")).isEqualTo("1 150.00 | 1 200.00 | 350.00");
        JsonNode p = getOk(PNL);
        List<String> months = new ArrayList<>();
        p.get("byMonth").forEach(m -> months.add(m.get("month").asText() + " " + part(m.get("option")) + " | "
                + part(m.get("stock"))));
        assertThat(months).containsExactly("2026-11 0 0.00 | 1 200.00", "2026-10 1 150.00 | 0 0.00");
        assertThat(closed("")).containsExactly(
                "STOCK " + sell + " 200.00", "OPTION " + a.get("id").asLong() + " 150.00", "2 350.00");
        JsonNode optionRow = getOk(CLOSED + "?size=100&type=OPTION").get("items").get(0);
        assertThat(optionRow.get("openingNetTotal").asText()).isEqualTo("150.00");
        assertThat(optionRow.get("closeNetAmount").asText()).isEqualTo("0.00");
        assertThat(optionRow.get("assignment").get("stockCost").asText()).isEqualTo("4000.00");
        assertThat(cashLine()).isEqualTo("10350.00 / 0.00 / 10350.00");
    }

    // =========================================================================================== AC 4–6

    @Test
    @DisplayName("AC4 场景 C call 被指派 → 期权 +80.00；指派卖出实收 4,200.00、股票盈亏 +300.00；现金 +4,200.00；已平仓 2 笔 +380.00")
    void ac4_callAssigned() {
        setNow(NOW);
        newAccount("C");
        long t = transferInId(SYM, 100, "3900.00", "2026-10-01");
        open("STO", SYM, "2026-11-20", "42", "CALL", "80.00", "2026-10-20T10:00");
        JsonNode a = ok201(assign("2026-11-20", "42", "CALL", 1, "2026-11-20", "0.00"));
        assertThat(a.get("realizedPnl").asText()).isEqualTo("80.00");
        assertThat(a.get("cashChange").asText()).isEqualTo("4200.00");
        JsonNode as = a.get("assignment");
        assertThat(as.get("premium").asText()).isEqualTo("80.00");
        assertThat(as.get("saleAmount").asText()).isEqualTo("4200.00");
        assertThat(as.get("proceeds").asText()).isEqualTo("4200.00");
        assertThat(as.get("soldCost").asText()).isEqualTo("3900.00");
        assertThat(as.get("stockRealizedPnl").asText()).isEqualTo("300.00");
        long sell = as.get("stockTradeId").asLong();
        JsonNode s = stockTrade(sell);
        assertThat(s.get("type").asText()).isEqualTo("ASSIGN_SELL");
        assertThat(s.get("amount").asText()).isEqualTo("4200.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("300.00");
        assertThat(s.get("soldLots").get(0).get("tradeId").asLong()).isEqualTo(t);
        assertThat(closed("")).containsExactlyInAnyOrder(
                "OPTION " + a.get("id").asLong() + " 80.00", "STOCK " + sell + " 300.00", "2 380.00");
        assertThat(cashLine()).isEqualTo("4280.00 / 0.00 / 4280.00");
    }

    @Test
    @DisplayName("AC5 场景 LC call 行权 → 期权 −260.00；批次成本 3,500.00（35.0000）；现金 −3,500.00")
    void ac5_callExercised() {
        setNow(NOW);
        newAccount("LC");
        depositId("10000.00", "2026-09-01T10:00");
        open("BTO", SYM, "2026-11-20", "35", "CALL", "260.00", "2026-10-01T10:00");
        JsonNode e = ok201(exercise("2026-11-20", "35", "CALL", 1, "2026-11-20", "0.00"));
        assertThat(e.get("realizedPnl").asText()).isEqualTo("-260.00");
        assertThat(e.get("cashChange").asText()).isEqualTo("-3500.00");
        JsonNode x = e.get("exercise");
        assertThat(x.get("premium").asText()).isEqualTo("260.00");
        assertThat(x.get("purchaseAmount").asText()).isEqualTo("3500.00");
        assertThat(x.get("stockCost").asText()).isEqualTo("3500.00");
        assertThat(x.get("stockCostPerShare").asText()).isEqualTo("35.0000");
        long stockId = x.get("stockTradeId").asLong();
        assertThat(stockTrade(stockId).get("type").asText()).isEqualTo("EXERCISE_BUY");
        assertThat(stockTrade(stockId).get("amount").asText()).isEqualTo("3500.00");
        assertThat(lot(stockId)).isEqualTo("100 3500.00 3500.00 35.0000");
        assertThat(closed("")).containsExactly("OPTION " + e.get("id").asLong() + " -260.00", "1 -260.00");
        assertThat(cashLine()).isEqualTo("6240.00 / 0.00 / 6240.00");
    }

    @Test
    @DisplayName("AC6 场景 LP put 行权 → 期权 −120.00；行权卖出实收 3,800.00、股票 −100.00；现金 +3,800.00")
    void ac6_putExercised() {
        setNow(NOW);
        newAccount("LP");
        depositId("1000.00", "2026-09-01T10:00");
        transferInId(SYM, 100, "3900.00", "2026-10-01");
        open("BTO", SYM, "2026-11-20", "38", "PUT", "120.00", "2026-10-01T10:00");
        JsonNode e = ok201(exercise("2026-11-20", "38", "PUT", 1, "2026-11-20", "0.00"));
        assertThat(e.get("realizedPnl").asText()).isEqualTo("-120.00");
        assertThat(e.get("cashChange").asText()).isEqualTo("3800.00");
        JsonNode x = e.get("exercise");
        assertThat(x.get("premium").asText()).isEqualTo("120.00");
        assertThat(x.get("saleAmount").asText()).isEqualTo("3800.00");
        assertThat(x.get("proceeds").asText()).isEqualTo("3800.00");
        assertThat(x.get("soldCost").asText()).isEqualTo("3900.00");
        assertThat(x.get("stockRealizedPnl").asText()).isEqualTo("-100.00");
        JsonNode s = stockTrade(x.get("stockTradeId").asLong());
        assertThat(s.get("type").asText()).isEqualTo("EXERCISE_SELL");
        assertThat(s.get("amount").asText()).isEqualTo("3800.00");
        assertThat(s.get("realizedPnl").asText()).isEqualTo("-100.00");
        assertThat(cashLine()).isEqualTo("4680.00 / 0.00 / 4680.00");
    }

    // =========================================================================================== AC 7

    @Test
    @DisplayName("AC7 已被指派、已卖出后把 STO 净额改为 160.00 → 期权 +160.00；批次成本仍 4,000.00，卖出仍 +200.00；审计无 stockCost 连带变化")
    void ac7_editOpeningKeepsStockSide() {
        long sto = scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        long stockId = a.get("assignment").get("stockTradeId").asLong();
        long sell = sellSharesId(SYM, 100, "4200.00", "2026-11-10T10:00");
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "160.00");
        edit.put("tradedAtLocal", "2026-09-15T10:00");
        edit.put("multiplier", 100);
        edit.putNull("note");
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + sto, edit.toString());
        assertThat(r.status()).as("edit STO -> %s", r.body()).isEqualTo(200);
        assertThat(getOk(TRADES + "/" + a.get("id").asLong()).get("realizedPnl").asText()).isEqualTo("160.00");
        assertThat(getOk(TRADES + "/" + a.get("id").asLong()).get("assignment").get("premium").asText())
                .isEqualTo("160.00");
        assertThat(stockTrade(stockId).get("amount").asText()).isEqualTo("4000.00");
        assertThat(stockTrade(sell).get("realizedPnl").asText()).isEqualTo("200.00");
        assertThat(pnl("2026-01-01", "2026-12-31")).isEqualTo("1 160.00 | 1 200.00 | 360.00");
        JsonNode audit = null;
        for (JsonNode i : getOk(AUDIT + "?size=100&objectType=OPTION_TRADE&objectId=" + sto).get("items")) {
            if (i.get("operation").asText().equals("UPDATE")) {
                audit = i;
            }
        }
        assertThat(audit).as("UPDATE audit of the STO").isNotNull();
        audit.get("sideEffects").forEach(se ->
                assertThat(se.toString()).as("no stockCost / proceeds side effect").doesNotContain("stockCost", "proceeds"));
    }

    @Test
    @DisplayName("规则 4：put 被指派后把 STO 净额改得很大（9,000.00）→ 不再被拒（旧口径会使股票成本 ≤ 0），股票成本仍 4,000.00")
    void rule4_noStockCostNotPositive() {
        long sto = scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        ObjectNode edit = json.createObjectNode();
        edit.put("contracts", 1);
        edit.put("netAmount", "9000.00");
        edit.put("tradedAtLocal", "2026-09-15T10:00");
        edit.put("multiplier", 100);
        edit.putNull("note");
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + sto, edit.toString());
        assertThat(r.status()).as("edit STO -> %s", r.body()).isEqualTo(200);
        assertThat(getOk(TRADES + "/" + a.get("id").asLong()).get("realizedPnl").asText()).isEqualTo("9000.00");
        assertThat(stockTrade(a.get("assignment").get("stockTradeId").asLong()).get("amount").asText())
                .isEqualTo("4000.00");
    }

    // =========================================================================================== AC 9

    @Test
    @DisplayName("AC9 统计胜负：场景 P 被指派（+150.00）计入胜场，excludedCount 0、excluded []")
    void ac9_winLoss() {
        scenarioPOpen();
        ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        JsonNode w = getOk(STATS + "?range=ALL").get("winLoss");
        assertThat(w.get("includedCount").asInt()).isEqualTo(1);
        assertThat(w.get("winCount").asInt()).isEqualTo(1);
        assertThat(w.get("lossCount").asInt()).isZero();
        assertThat(w.get("excludedCount").asInt()).isZero();
        assertThat(w.get("excluded")).isEmpty();
        assertThat(w.get("largestWin").asText()).isEqualTo("150.00");
    }

    @Test
    @DisplayName("Q330：行权（−260.00）计入负场")
    void q330_exerciseIsLoss() {
        setNow(NOW);
        newAccount("LC");
        depositId("10000.00", "2026-09-01T10:00");
        open("BTO", SYM, "2026-11-20", "35", "CALL", "260.00", "2026-10-01T10:00");
        ok201(exercise("2026-11-20", "35", "CALL", 1, "2026-11-20", "0.00"));
        JsonNode w = getOk(STATS + "?range=ALL").get("winLoss");
        assertThat(w.get("includedCount").asInt()).isEqualTo(1);
        assertThat(w.get("lossCount").asInt()).isEqualTo(1);
        assertThat(w.get("largestLoss").asText()).isEqualTo("-260.00");
        assertThat(w.get("excludedCount").asInt()).isZero();
    }

    // =========================================================================================== edges

    @Test
    @DisplayName("边界：一次被指派覆盖两笔开仓（150.00 + 130.00）→ 期权 +280.00，200 股成本 8,000.00")
    void severalLots() {
        setNow(NOW);
        newAccount("P2");
        depositId("10000.00", "2026-09-01T10:00");
        open("STO", SYM, "2026-10-16", "40", "PUT", "150.00", "2026-09-15T10:00");
        open("STO", SYM, "2026-10-16", "40", "PUT", "130.00", "2026-09-16T10:00");
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 2, "2026-10-16", "0.00"));
        assertThat(a.get("realizedPnl").asText()).isEqualTo("280.00");
        assertThat(a.get("coveredLots")).hasSize(2);
        assertThat(a.get("assignment").get("stockCost").asText()).isEqualTo("8000.00");
        assertThat(a.get("assignment").get("stockCostPerShare").asText()).isEqualTo("40.0000");
    }

    @Test
    @DisplayName("边界：提前指派（2026-10-14）→ 盈亏归属 10-14；股票未卖时期权已实现 +150、股票未实现按 4,000.00 成本（现价 38 → −200.00），合计 −50.00 不变")
    void earlyAssignmentAndUnrealized() {
        scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-14", "0.00"));
        assertThat(a.get("tradedAtLocal").asText()).isEqualTo("2026-10-14T16:00:00");
        assertThat(pnl("2026-10-14", "2026-10-14")).isEqualTo("1 150.00 | 0 0.00 | 150.00");
        overrideUnderlying(SYM, "38.00");
        JsonNode row = null;
        for (JsonNode p : getOk("/api/stock-positions").get("positions")) {
            if (p.get("symbol").asText().equals(SYM)) {
                row = p;
            }
        }
        assertThat(row).isNotNull();
        assertThat(row.get("totalCost").asText()).isEqualTo("4000.00");
        assertThat(row.get("unrealizedPnl").asText()).isEqualTo("-200.00");
    }

    @Test
    @DisplayName("边界：call 被指派，指派费 ≥ 行权金额 → ASSIGNMENT_PROCEEDS_NOT_POSITIVE（只与费用有关）；开仓净额不影响实收")
    void callProceedsOnlyFee() {
        setNow(NOW);
        newAccount("C");
        transferInId(SYM, 100, "3900.00", "2026-10-01");
        open("STO", SYM, "2026-11-20", "42", "CALL", "80.00", "2026-10-20T10:00");
        Resp r = assign("2026-11-20", "42", "CALL", 1, "2026-11-20", "4205.00");
        assertThat(r.status()).as("-> %s", r.body()).isEqualTo(422);
        assertThat(r.body().get("code").asText()).isEqualTo("ASSIGNMENT_PROCEEDS_NOT_POSITIVE");
        assertThat(r.body().get("message").asText()).isEqualTo("被指派后股票卖出实收将为 −5.00，请检查指派费");
        JsonNode a = ok201(assign("2026-11-20", "42", "CALL", 1, "2026-11-20", "10.00"));
        assertThat(a.get("assignment").get("proceeds").asText()).isEqualTo("4190.00");
        assertThat(a.get("assignment").get("stockRealizedPnl").asText()).isEqualTo("290.00");
        assertThat(a.get("realizedPnl").asText()).isEqualTo("80.00");
    }

    @Test
    @DisplayName("边界：put 行权，行权费 = 行权金额 → EXERCISE_PROCEEDS_NOT_POSITIVE「行权后股票卖出实收将为 0.00，请检查行权费」")
    void putExerciseProceedsZero() {
        setNow(NOW);
        newAccount("LP");
        depositId("1000.00", "2026-09-01T10:00");
        transferInId(SYM, 100, "3900.00", "2026-10-01");
        open("BTO", SYM, "2026-11-20", "38", "PUT", "120.00", "2026-10-01T10:00");
        Resp r = exercise("2026-11-20", "38", "PUT", 1, "2026-11-20", "3800.00");
        assertThat(r.status()).as("-> %s", r.body()).isEqualTo(422);
        assertThat(r.body().get("code").asText()).isEqualTo("EXERCISE_PROCEEDS_NOT_POSITIVE");
        assertThat(r.body().get("message").asText()).isEqualTo("行权后股票卖出实收将为 0.00，请检查行权费");
    }

    @Test
    @DisplayName("边界：指派得到的股票部分卖出（60 股 2,520.00）→ 成本按 4,000.00 分摊 2,400.00，盈亏 +120.00，剩余 40 股 1,600.00")
    void partialSale() {
        scenarioPOpen();
        JsonNode a = ok201(assign("2026-10-16", "40", "PUT", 1, "2026-10-16", "0.00"));
        long sell = sellSharesId(SYM, 60, "2520.00", "2026-11-10T10:00");
        assertThat(stockTrade(sell).get("soldCost").asText()).isEqualTo("2400.00");
        assertThat(stockTrade(sell).get("realizedPnl").asText()).isEqualTo("120.00");
        assertThat(lot(a.get("assignment").get("stockTradeId").asLong())).isEqualTo("40 4000.00 1600.00 40.0000");
    }
}
