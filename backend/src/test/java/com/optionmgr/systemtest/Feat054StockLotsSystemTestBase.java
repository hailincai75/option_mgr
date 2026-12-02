package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-054 股票按批次选择 (requirement
 * docs/requirements/FEAT-054-choose-stock-lots.md, contract docs/api/FEAT-054.md): stock outflows (SELL, call ASG →
 * ASSIGN_SELL, put EXR → EXERCISE_SELL) carry {@code selectedLots} (absent / null = FIFO), every outflow stores the
 * lots it took (table {@code stock_sell_lot}, Q296 A — FIFO re-matching of stock is cancelled), SELL can change its lots
 * via {@code PUT} with {@code lotMode} (Q301), {@code GET /api/stock-trades/lot-choices} and
 * {@code GET /api/stock-trades/{id}/lot-choices}, {@code lotMode} on every representation, new error code
 * {@code STOCK_LOTS_INVALID} (422).
 *
 * <p>Reuses the FEAT-035 QA base (profiles {@code test} + {@code e2e}, random port — never 8080, in-memory H2, no quote
 * source configured, settable clock, reset before / after every test). Fictional ticker QRTV, fictional accounts 甲
 * (id 1, the default account renamed) / 乙 (id 2). "Now" = 2026-11-25 17:00 New York (requirement: not earlier).
 *
 * <p>Requirement scenarios:
 * <pre>
 *  Q0 (甲) deposit 10,000.00 (11-01 10:00); T1 = 转入 300 QRTV 4,314.00 on 2026-11-05 (stock #1, 14.3800);
 *          STO 3 QRTV 2026-11-20 6 P net 36.00 (11-10 10:00, option #1); put ASG 3 on 2026-11-20 fee 0.00 (option #2)
 *          → A1 = ASSIGN_BUY 300 sh cost 1,764.00 (stock #2, 5.8800, 2026-11-20 16:00) → 8,236.00 / 0.00 / 8,236.00
 *  Q  = Q0 + STO 3 QRTV 2026-12-18 7 C net 45.00 (11-23 10:00, option #3) → 8,281.00 / 0 / 8,281.00; QRTV 600/300/300
 * </pre>
 * Record ids are taken from the responses and kept in {@link #ids} (stock: T1, A1, S, ...; option: P6, ASG6, C7, ...).
 */
abstract class Feat054StockLotsSystemTestBase extends Feat035AllAccountsSystemTestBase {

    static final String JIA = "甲";
    static final String YI = "乙";
    static final String NOW = "2026-11-25T17:00";
    static final String SYM = "QRTV";
    static final String AUDIT = "/api/audit-log";
    static final String CLOSED = "/api/closed-trades";
    static final String ASSIGNMENTS = TRADES + "/assignments";
    static final String EXERCISES = TRADES + "/exercises";
    static final String LOT_CHOICES = STOCK_TRADES + "/lot-choices";
    static final String LOTS_INVALID = "STOCK_LOTS_INVALID";

    /** Batch descriptions of the contract ("<批次>"). */
    static final String T1_DESC = "转入 2026-11-05";
    static final String A1_DESC = "指派买入 2026-11-20 16:00";

    /** Exact field set of a lot-choices response and of one of its lots (contract). */
    static final List<String> CHOICES_FIELDS = List.of("symbol", "sellTradeId", "lotMode", "tradedAt", "tradedAtLocal",
            "lots");
    static final List<String> CHOICE_LOT_FIELDS = List.of("tradeId", "type", "tradedAt", "tradedAtLocal", "tradeDate",
            "remainingShares", "remainingCost", "costPerShare", "fifoDefault", "selectedShares");

    // =========================================================================================== scenarios

    /** Scenario Q0 in 甲; clock 2026-11-25 17:00 NY, API account 甲. */
    void scenarioQ0() {
        setNow(NOW);
        renameAccount(A, JIA);
        accountId = A;
        ids.put("DEP", depositId("10000.00", "2026-11-01T10:00"));
        ids.put("T1", transferInId(SYM, 300, "4314.00", "2026-11-05"));
        ids.put("P6", openOpt("STO", 3, "2026-11-20", "6", "PUT", "36.00", "2026-11-10T10:00"));
        JsonNode asg = okPost(ASSIGNMENTS, assignBody("2026-11-20", "6", "PUT", 3, "2026-11-20", null).toString());
        ids.put("ASG6", asg.get("id").asLong());
        ids.put("A1", asg.get("assignment").get("stockTradeId").asLong());
        assertThat(ids.get("T1")).as("T1 = stock #1 after the reset").isEqualTo(1L);
        assertThat(ids.get("A1")).as("A1 = stock #2 after the reset").isEqualTo(2L);
        assertThat(cash(A)).isEqualTo("8236.00 / 0.00 / 8236.00");
        assertThat(lots(A)).containsExactly("T1 TRANSFER_IN 300 4314.00", "A1 ASSIGN_BUY 300 1764.00");
    }

    /** Scenario Q = Q0 + STO 3 QRTV 2026-12-18 7 C 45.00 (11-23 10:00). */
    void scenarioQ() {
        scenarioQ0();
        ids.put("C7", openOpt("STO", 3, "2026-12-18", "7", "CALL", "45.00", "2026-11-23T10:00"));
        assertThat(cash(A)).isEqualTo("8281.00 / 0.00 / 8281.00");
        assertThat(stock(A, SYM)).isEqualTo("600/300/300");
    }

    /** AC6: 乙 (id 2) with 转入 100 QRTV; returns the stock id of that lot; API account back to 甲. */
    long accountYiWithLot() {
        String b = createAccount(YI);
        assertThat(b).as("乙 gets id 2 after the reset").isEqualTo(B);
        accountB = b;
        accountId = B;
        long lot = transferInId(SYM, 100, "800.00", "2026-11-05");
        ids.put("YI_LOT", lot);
        accountId = A;
        return lot;
    }

    // =========================================================================================== writes

    long openOpt(String action, int contracts, String exp, String strike, String type, String net, String at) {
        ObjectNode body = trade(action, contracts, SYM, exp, strike, type, net, at);
        Resp r = post(TRADES, body.toString());
        assertThat(r.status()).as("POST %s -> %s", body, r.body()).isEqualTo(201);
        return r.body().get("id").asLong();
    }

    JsonNode okPost(String path, String body) {
        Resp r = post(path, body);
        assertThat(r.status()).as("POST %s %s -> %s", path, body, r.body()).isEqualTo(201);
        return r.body();
    }

    /** {"tradeId":id,"shares":n} pairs: lotsArr(parent, id1, n1, id2, n2, ...). */
    static ArrayNode lotsArr(ObjectNode parent, long... idShares) {
        ArrayNode arr = parent.putArray("selectedLots");
        for (int i = 0; i < idShares.length; i += 2) {
            ObjectNode l = arr.addObject();
            l.put("tradeId", idShares[i]);
            l.put("shares", idShares[i + 1]);
        }
        return arr;
    }

    /** SELL body; {@code shares} null = field absent; {@code lots} null = selectedLots absent (FIFO). */
    ObjectNode sellBody(Integer shares, String amount, String at, long[] lots) {
        ObjectNode n = json.createObjectNode();
        n.put("type", "SELL");
        n.put("symbol", SYM);
        if (shares != null) {
            n.put("shares", shares);
        }
        if (lots != null) {
            lotsArr(n, lots);
        }
        n.put("amount", amount);
        n.put("tradedAtLocal", at);
        n.putNull("note");
        return n;
    }

    Resp sellResp(Integer shares, String amount, String at, long... lots) {
        return post(STOCK_TRADES, sellBody(shares, amount, at, lots.length == 0 ? null : lots).toString());
    }

    /** Specified-lots sale (no shares field). */
    JsonNode okSellLots(String label, String amount, String at, long... lots) {
        Resp r = post(STOCK_TRADES, sellBody(null, amount, at, lots).toString());
        assertThat(r.status()).as("SELL lots %s -> %s", java.util.Arrays.toString(lots), r.body()).isEqualTo(201);
        if (label != null) {
            ids.put(label, r.body().get("id").asLong());
        }
        return r.body();
    }

    /** FIFO sale (shares, no selectedLots). */
    JsonNode okSellFifo(String label, int shares, String amount, String at) {
        Resp r = post(STOCK_TRADES, sellBody(shares, amount, at, null).toString());
        assertThat(r.status()).as("SELL FIFO %d -> %s", shares, r.body()).isEqualTo(201);
        if (label != null) {
            ids.put(label, r.body().get("id").asLong());
        }
        return r.body();
    }

    /** Assignment body (QRTV), {@code lots} null = selectedLots absent. */
    ObjectNode assignBody(String exp, String strike, String type, int contracts, String date, long[] lots) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", SYM);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("assignmentDate", date);
        n.put("assignmentFee", "0.00");
        if (lots != null) {
            lotsArr(n, lots);
        }
        n.putNull("note");
        return n;
    }

    /** 7 C (2026-12-18) assignment of {@code contracts} on 2026-11-25. */
    Resp assignC7(int contracts, long... lots) {
        return post(ASSIGNMENTS, assignBody("2026-12-18", "7", "CALL", contracts, "2026-11-25",
                lots.length == 0 ? null : lots).toString());
    }

    ObjectNode exerciseBody(String exp, String strike, String type, int contracts, String date, long[] lots) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", SYM);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        n.put("exerciseDate", date);
        n.put("exerciseFee", "0.00");
        if (lots != null) {
            lotsArr(n, lots);
        }
        n.putNull("note");
        return n;
    }

    /** SELL edit body; nulls = field absent. */
    ObjectNode sellEdit(String lotMode, Integer shares, String amount, String at, long[] lots) {
        ObjectNode n = json.createObjectNode();
        if (lotMode != null) {
            n.put("lotMode", lotMode);
        }
        if (lots != null) {
            lotsArr(n, lots);
        }
        if (shares != null) {
            n.put("shares", shares);
        }
        n.put("amount", amount);
        n.put("tradedAtLocal", at);
        n.putNull("note");
        return n;
    }

    /** TRANSFER_IN edit body (FEAT-011). */
    ObjectNode transferEdit(int shares, String amount, String date) {
        ObjectNode n = json.createObjectNode();
        n.put("shares", shares);
        n.put("amount", amount);
        n.put("tradeDate", date);
        n.putNull("note");
        return n;
    }

    Resp putStock(long id, ObjectNode body) {
        return exchange(HttpMethod.PUT, STOCK_TRADES + "/" + id, body.toString());
    }

    Resp deleteStock(long id) {
        return exchange(HttpMethod.DELETE, STOCK_TRADES + "/" + id, null);
    }

    Resp deleteOption(long id) {
        return exchange(HttpMethod.DELETE, TRADES + "/" + id, null);
    }

    // =========================================================================================== reads

    JsonNode stockById(long id) {
        Resp r = get(STOCK_TRADES + "/" + id);
        assertThat(r.status()).as("GET stock %d -> %s", id, r.body()).isEqualTo(200);
        return r.body();
    }

    JsonNode optionById(long id) {
        Resp r = get(TRADES + "/" + id);
        assertThat(r.status()).as("GET option %d -> %s", id, r.body()).isEqualTo(200);
        return r.body();
    }

    /** "total / frozen / available" of the cash summary of {@code account}. */
    String cash(String account) {
        JsonNode s = okAs(account, CASH_SUMMARY);
        return s.get("totalCash").asText() + " / " + s.get("frozenCash").asText() + " / "
                + s.get("availableCash").asText();
    }

    /** "shares/covered/available" of the QRTV-like stock row in {@code account}. */
    String stock(String account, String symbol) {
        JsonNode p = stockRowOf(okAs(account, STOCK_POSITIONS), Long.parseLong(account), symbol);
        return p.get("shares").asInt() + "/" + p.get("coveredShares").asInt() + "/" + p.get("availableShares").asInt();
    }

    /** The QRTV stock position row of {@code account}, or null when it holds none. */
    JsonNode qrtvRow(String account) {
        for (JsonNode p : okAs(account, STOCK_POSITIONS).get("positions")) {
            if (p.get("accountId").asLong() == Long.parseLong(account) && p.get("symbol").asText().equals(SYM)) {
                return p;
            }
        }
        return null;
    }

    /** Label of a stock record id in {@link #ids} (stock labels only), or "#id". */
    String stockLabel(long id) {
        for (Map.Entry<String, Long> e : ids.entrySet()) {
            if (STOCK_LABELS.contains(e.getKey()) && e.getValue() == id) {
                return e.getKey();
            }
        }
        return "#" + id;
    }

    /** Labels of {@link #ids} that are stock records (others are option trades / deposits with their own ids). */
    static final java.util.Set<String> STOCK_LABELS = java.util.Set.of("T1", "A1", "S", "S2", "S3", "X", "YI_LOT",
            "ASELL", "ESELL", "T0");

    /** "label type remainingShares remainingCost" per QRTV position lot of {@code account} (FIFO order). */
    List<String> lots(String account) {
        List<String> out = new ArrayList<>();
        JsonNode row = qrtvRow(account);
        if (row == null) {
            return out;
        }
        row.get("lots").forEach(l -> out.add(stockLabel(l.get("tradeId").asLong()) + " " + l.get("type").asText()
                + " " + l.get("remainingShares").asInt() + " " + l.get("remainingCost").asText()));
        return out;
    }

    /** "label type tradedAtLocal tradeDate shares cost" per sold lot (stock record or assignment / exercise). */
    List<String> sold(JsonNode soldLots) {
        List<String> out = new ArrayList<>();
        soldLots.forEach(l -> out.add(stockLabel(l.get("tradeId").asLong()) + " " + l.get("type").asText() + " "
                + l.get("tradedAtLocal").asText() + " " + text(l.get("tradeDate")) + " " + l.get("shares").asInt()
                + " " + l.get("cost").asText()));
        return out;
    }

    static final String T1_SOLD = "T1 TRANSFER_IN 2026-11-05T00:00:00 2026-11-05";
    static final String A1_SOLD = "A1 ASSIGN_BUY 2026-11-20T16:00:00 null";

    /** "label type tradedAtLocal tradeDate remainingShares remainingCost costPerShare fifoDefault selectedShares". */
    List<String> choices(JsonNode body) {
        List<String> out = new ArrayList<>();
        body.get("lots").forEach(l -> out.add(stockLabel(l.get("tradeId").asLong()) + " " + l.get("type").asText()
                + " " + l.get("tradedAtLocal").asText() + " " + text(l.get("tradeDate")) + " "
                + l.get("remainingShares").asInt() + " " + l.get("remainingCost").asText() + " "
                + l.get("costPerShare").asText() + " " + l.get("fifoDefault").asBoolean() + " "
                + text(l.get("selectedShares"))));
        return out;
    }

    Resp choicesResp(String symbol, String tradedAtLocal) {
        StringBuilder q = new StringBuilder(LOT_CHOICES);
        String sep = "?";
        if (symbol != null) {
            q.append(sep).append("symbol=").append(symbol);
            sep = "&";
        }
        if (tradedAtLocal != null) {
            q.append(sep).append("tradedAtLocal=").append(tradedAtLocal);
        }
        return get(q.toString());
    }

    JsonNode okChoices(String symbol, String tradedAtLocal) {
        Resp r = choicesResp(symbol, tradedAtLocal);
        assertThat(r.status()).as("GET lot-choices %s %s -> %s", symbol, tradedAtLocal, r.body()).isEqualTo(200);
        assertChoicesShape(r.body());
        return r.body();
    }

    Resp sellChoicesResp(long sellId, String tradedAtLocal) {
        return get(STOCK_TRADES + "/" + sellId + "/lot-choices"
                + (tradedAtLocal == null ? "" : "?tradedAtLocal=" + tradedAtLocal));
    }

    JsonNode okSellChoices(long sellId, String tradedAtLocal) {
        Resp r = sellChoicesResp(sellId, tradedAtLocal);
        assertThat(r.status()).as("GET %d/lot-choices -> %s", sellId, r.body()).isEqualTo(200);
        assertChoicesShape(r.body());
        return r.body();
    }

    void assertChoicesShape(JsonNode b) {
        assertThat(fieldNames(b)).containsExactlyInAnyOrderElementsOf(CHOICES_FIELDS);
        for (JsonNode l : b.get("lots")) {
            assertThat(fieldNames(l)).containsExactlyInAnyOrderElementsOf(CHOICE_LOT_FIELDS);
            assertThat(l.get("remainingCost").isTextual()).as("remainingCost is a string").isTrue();
            assertThat(l.get("remainingCost").asText()).matches("-?\\d+\\.\\d{2}");
            assertThat(l.get("costPerShare").asText()).matches("\\d+\\.\\d{4}");
            assertThat(l.get("fifoDefault").isBoolean()).isTrue();
            assertThat(l.get("remainingShares").isIntegralNumber()).isTrue();
            assertThat(l.get("tradedAt").asText()).endsWith("Z");
        }
        int i = 0;
        for (JsonNode l : b.get("lots")) {
            assertThat(l.get("fifoDefault").asBoolean()).as("only the first lot is the FIFO default").isEqualTo(i == 0);
            i++;
        }
    }

    /** The closed-trades STOCK item of stock record {@code id} in {@code account}'s list (may be ALL). */
    JsonNode closedStock(String account, long id) {
        for (JsonNode i : okAs(account, CLOSED + "?type=STOCK&size=100").get("items")) {
            if (i.get("type").asText().equals("STOCK") && i.get("id").asLong() == id) {
                return i;
            }
        }
        throw new AssertionError("closed stock item " + id + " not in " + account);
    }

    /** The stock-trade list item {@code id} in {@code account}'s list (may be ALL). */
    JsonNode stockListItem(String account, long id) {
        for (JsonNode i : okAs(account, STOCK_TRADES + "?size=100").get("items")) {
            if (i.get("id").asLong() == id && (account.equals(ALL) ? i.get("accountId").asLong() == 1 : true)) {
                return i;
            }
        }
        throw new AssertionError("stock item " + id + " not in " + account);
    }

    JsonNode auditItems(String objectType) {
        return okAs(accountId, AUDIT + "?objectType=" + objectType + "&size=100").get("items");
    }

    static List<String> texts(JsonNode arr) {
        List<String> out = new ArrayList<>();
        arr.forEach(x -> out.add(x.get("text").asText()));
        return out;
    }

    /** "label type tradedAtLocal tradeDate shares" per audit selectedLots entry; also checks there is no cost. */
    List<String> auditLots(JsonNode snapshot) {
        List<String> out = new ArrayList<>();
        snapshot.get("selectedLots").forEach(l -> {
            assertThat(fieldNames(l)).as("audit selectedLots item fields (no cost)")
                    .containsExactlyInAnyOrder("tradeId", "type", "tradedAt", "tradedAtLocal", "tradeDate", "shares");
            out.add(stockLabel(l.get("tradeId").asLong()) + " " + l.get("type").asText() + " "
                    + l.get("tradedAtLocal").asText() + " " + text(l.get("tradeDate")) + " " + l.get("shares").asInt());
        });
        return out;
    }

    /** Stored lots of an outflow from the table: "lotLabel shares mode account". */
    List<String> stored(long sellId) {
        List<String> out = new ArrayList<>();
        for (Map<String, Object> row : jdbc.queryForList("SELECT lot_trade_id, shares, lot_mode, account_id "
                + "FROM stock_sell_lot WHERE sell_trade_id = ? ORDER BY lot_trade_id", sellId)) {
            out.add(stockLabel(((Number) row.get("lot_trade_id")).longValue()) + " " + row.get("shares") + " "
                    + row.get("lot_mode") + " " + row.get("account_id"));
        }
        return out;
    }

    List<Map<String, Object>> sellLotRows() {
        return jdbc.queryForList("SELECT sell_trade_id, lot_trade_id, account_id, shares, lot_mode "
                + "FROM stock_sell_lot ORDER BY sell_trade_id, lot_trade_id");
    }

    // =========================================================================================== rejections

    /** Everything observable incl. closed trades, audit and the stored stock lots; must not change on a rejection. */
    Map<String, Object> snapshot() {
        Map<String, Object> w = new LinkedHashMap<>();
        for (String t : List.of("account", "cash_transfer", "cash_ledger_entry", "option_trade", "stock_trade",
                "audit_record")) {
            w.put(t, count(t));
        }
        List<String> accounts = accountB == null ? List.of(A) : List.of(A, B);
        for (String acc : accounts) {
            for (String p : List.of(CASH_SUMMARY, OPTION_POSITIONS, STOCK_POSITIONS, PNL)) {
                w.put(acc + " " + p, okAs(acc, p));
            }
            w.put(acc + " ledger", okAs(acc, "/api/cash/ledger?size=100"));
            w.put(acc + " trades", okAs(acc, TRADES + "?size=100"));
            w.put(acc + " stock-trades", okAs(acc, STOCK_TRADES + "?size=100"));
            w.put(acc + " audit", okAs(acc, AUDIT + "?size=100"));
            w.put(acc + " closed", okAs(acc, CLOSED + "?size=100"));
        }
        w.put("stock_sell_lot", sellLotRows());
        return w;
    }

    /** 422 with {@code code}, empty details, nothing changed; returns the message. */
    String rejected422(Resp r, Map<String, Object> before, String code, String path) {
        assertErrorShape(r, 422, code, path);
        assertThat(r.body().get("details")).as("details of %s", code).isEmpty();
        assertThat(snapshot()).as("nothing changed after rejected %s", code).isEqualTo(before);
        return r.body().get("message").asText();
    }

    String rejectedLots(Resp r, Map<String, Object> before, String path) {
        return rejected422(r, before, LOTS_INVALID, path);
    }

    /** 400 VALIDATION_ERROR with exactly these "field=message" details; nothing changed. */
    void rejected400(Resp r, Map<String, Object> before, String path, String... details) {
        assertErrorShape(r, 400, "VALIDATION_ERROR", path);
        assertThat(details(r)).containsExactlyInAnyOrder(details);
        assertThat(snapshot()).isEqualTo(before);
    }

    static long[] l(long... v) {
        return v;
    }
}
