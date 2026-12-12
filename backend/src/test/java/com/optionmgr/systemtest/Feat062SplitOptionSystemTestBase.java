package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-062 拆股 / 合股时的期权处理 (requirement
 * docs/requirements/FEAT-062-split-option-adjustment.md, contract docs/api/FEAT-062.md, decisions Q333–Q338): the
 * FEAT-028 split now removes each open option position on the split symbol at the split time ({@code SPLIT_REMOVE})
 * and carries every remaining lot to a user-named adjusted contract ({@code SPLIT_OPEN}) with a deliverable
 * (symbol, shares per contract, optional cash per contract); adjusted contracts are valued from the deliverable,
 * cover by deliverable shares, cannot be assigned / exercised / reopened / have their expiration adjusted.
 *
 * <p>Reuses the FEAT-028 QA base (profiles {@code test} + {@code e2e}, random port — never 8080, in-memory H2, no real
 * quote source, settable clock). ZEXA / ZEXA1 are fictional; accounts 2 / 4 are fictional.
 *
 * <p>Requirement scenario P (clock 2026-12-08 10:00 New York, account 2):
 * <pre>
 *  T1 转入 ZEXA 100 shares cost 1,000.00 (2026-10-01)                            = stock #1
 *  C5 STO ZEXA 2027-01-15 5C 1 contract, net 13.80 (11-25 10:00, covered by 100) = option #1
 *  → cash X = 13.80 / 0.00 / 13.80 (no deposit)
 * </pre>
 * "记 8 : 1" = split 2026-12-07 8 : 1 with new symbol ZEXA1 → stock #2, SPLIT_REMOVE option #2, SPLIT_OPEN #3,
 * adjusted contract #1. 100 / 8 = 12.5 → 12 shares, fraction 0.5 cost 1,000.00 × 0.5 / 12.5 = 40.00, 12 shares 960.00;
 * deliverable ⌊100 × 1 / 8⌋ = 12 shares per contract.
 */
abstract class Feat062SplitOptionSystemTestBase extends Feat028StockSplitSystemTestBase {

    static final String EXP = "2027-01-15";
    static final String NEW = "ZEXA1";
    static final String ADJ_CASH = "/api/adjusted-contracts/deliverable-cash";
    static final String GREEKS = "/api/positions/greeks-summary";
    static final String EXPIRATIONS = TRADES + "/expirations";
    static final String ASSIGNMENTS = TRADES + "/assignments";
    static final String C5_OLD = "ZEXA 2027-01-15 5 C";
    static final String C5_NEW = "ZEXA1 2027-01-15 5 C";
    static final String CASH_X = "13.80 / 0.00 / 13.80";

    /** Scenario P in account 2; clock 2026-12-08 10:00 NY, API account 2. */
    void scenarioP() {
        setNow(NOW);
        assertThat(createAccount("账户2")).isEqualTo(ACC2);
        accounts.add(ACC2);
        accountId = ACC2;
        st.put("T1", transferInId(SYM, 100, "1000.00", "2026-10-01"));
        ids.put("C5", open("STO", SYM, EXP, "5", "CALL", "13.80", "2026-11-25T10:00"));
        assertThat(st.get("T1")).isEqualTo(1L);
        assertThat(ids.get("C5")).isEqualTo(1L);
        assertThat(cash(ACC2)).isEqualTo(CASH_X);
        assertThat(zexaRow(ACC2).get("coveredShares").asInt()).isEqualTo(100);
    }

    /** Scenario P + "记 8 : 1" with ZEXA1 (stock #2); returns the SPLIT record. */
    JsonNode scenarioPWithSplit() {
        scenarioP();
        return okSplitWith("SPLIT", EFF, 8, 1, adj(EXP, "5", "CALL", NEW));
    }

    // =========================================================================================== requests

    /** One optionAdjustments item. */
    ObjectNode adj(String exp, String strike, String type, String newSymbol) {
        ObjectNode n = json.createObjectNode();
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        if (newSymbol == null) {
            n.putNull("newSymbol");
        } else {
            n.put("newSymbol", newSymbol);
        }
        return n;
    }

    ObjectNode splitBodyWith(String effectiveDate, int ratioOld, int ratioNew, ObjectNode... adjustments) {
        ObjectNode b = splitBody(effectiveDate, ratioOld, ratioNew);
        ArrayNode arr = b.putArray("optionAdjustments");
        for (ObjectNode a : adjustments) {
            arr.add(a);
        }
        return b;
    }

    Resp splitWithResp(String effectiveDate, int ratioOld, int ratioNew, ObjectNode... adjustments) {
        return post(SPLITS, splitBodyWith(effectiveDate, ratioOld, ratioNew, adjustments).toString());
    }

    Resp previewWithResp(String effectiveDate, int ratioOld, int ratioNew, ObjectNode... adjustments) {
        return post(PREVIEW, splitBodyWith(effectiveDate, ratioOld, ratioNew, adjustments).toString());
    }

    JsonNode okSplitWith(String label, String effectiveDate, int ratioOld, int ratioNew, ObjectNode... adjustments) {
        Resp r = splitWithResp(effectiveDate, ratioOld, ratioNew, adjustments);
        assertThat(r.status()).as("split %s %d:%d -> %s", effectiveDate, ratioOld, ratioNew, r.body()).isEqualTo(201);
        assertSplitRecordShape(r.body());
        st.put(label, r.body().get("id").asLong());
        return r.body();
    }

    JsonNode okPreviewWith(String effectiveDate, int ratioOld, int ratioNew, ObjectNode... adjustments) {
        Resp r = previewWithResp(effectiveDate, ratioOld, ratioNew, adjustments);
        assertThat(r.status()).as("preview -> %s", r.body()).isEqualTo(200);
        assertDetailShape(r.body());
        return r.body();
    }

    ObjectNode cashReq(String symbol, String exp, String strike, String type, String cashPerContract) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        if (cashPerContract == null) {
            n.putNull("deliverableCashPerContract");
        } else {
            n.put("deliverableCashPerContract", cashPerContract);
        }
        return n;
    }

    Resp putDeliverableCash(ObjectNode body) {
        return exchange(HttpMethod.PUT, ADJ_CASH, body.toString());
    }

    JsonNode okDeliverableCash(String cashPerContract) {
        Resp r = putDeliverableCash(cashReq(NEW, EXP, "5", "CALL", cashPerContract));
        assertThat(r.status()).as("PUT deliverable cash %s -> %s", cashPerContract, r.body()).isEqualTo(200);
        return r.body();
    }

    long closeAdjusted(String action, String net, String at) {
        return closeId(action, NEW, EXP, "5", "CALL", net, at);
    }

    Resp expireResp(String symbol, String exp, String strike, String type) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", 1);
        return post(EXPIRATIONS, n.toString());
    }

    ObjectNode assignBody(String symbol, String exp, String strike, String type, String date) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", 1);
        n.put("assignmentDate", date);
        n.put("assignmentFee", "0.00");
        n.putNull("note");
        return n;
    }

    // =========================================================================================== reads

    JsonNode optionRows(String account) {
        return okAs(account, OPTION_POSITIONS).get("positions");
    }

    /** The option position row with this contractLabel in {@code account}, or null. */
    JsonNode optRow(String account, String contractLabel) {
        for (JsonNode p : optionRows(account)) {
            if (p.get("contractLabel").asText().equals(contractLabel)) {
                return p;
            }
        }
        return null;
    }

    JsonNode optionTrade(long id) {
        Resp r = get(TRADES + "/" + id);
        assertThat(r.status()).as("GET option %d -> %s", id, r.body()).isEqualTo(200);
        return r.body();
    }

    /** "id action contractLabel contracts netAmount realizedPnl" of the option trade list of {@code account}. */
    List<String> optionList(String account, String query) {
        List<String> out = new ArrayList<>();
        okAs(account, TRADES + "?size=100" + (query.isEmpty() ? "" : "&" + query)).get("items").forEach(i ->
                out.add(i.get("id").asLong() + " " + i.get("action").asText() + " " + i.get("contractLabel").asText()
                        + " " + i.get("contracts").asInt() + " " + i.get("netAmount").asText() + " "
                        + text(i.get("realizedPnl"))));
        return out;
    }

    /** "marketValue unrealizedPnl status label | valuationSource valuationLabel perContract" of an option row. */
    static String valuation(JsonNode row) {
        return text(row.get("marketValue")) + " " + text(row.get("unrealizedPnl")) + " "
                + row.get("unrealizedStatus").asText() + " " + text(row.get("unrealizedLabel")) + " | "
                + text(row.get("valuationSource")) + " " + text(row.get("valuationLabel")) + " "
                + text(row.get("deliverableValuePerContract"));
    }

    /** "shares covered available" of the ZEXA stock row. */
    String zexaCover(String account) {
        JsonNode r = zexaRow(account);
        return r.get("shares").asInt() + " " + r.get("coveredShares").asInt() + " " + r.get("availableShares").asInt();
    }

    JsonNode greeksGroup(String account, String symbol) {
        for (JsonNode g : okAs(account, GREEKS).get("groups")) {
            if (g.get("symbol").asText().equals(symbol)) {
                return g;
            }
        }
        return null;
    }

    /** Audit items about adjusted contract {@code id}, newest first. */
    JsonNode adjustedAudits(String account, long id) {
        return okAs(account, AUDIT + "?objectType=ADJUSTED_CONTRACT&objectId=" + id + "&size=100").get("items");
    }
}
