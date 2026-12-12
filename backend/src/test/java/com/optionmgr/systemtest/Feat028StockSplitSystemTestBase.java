package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-028 股票拆股 / 合股 (requirement
 * docs/requirements/FEAT-028-stock-split.md, contract docs/api/FEAT-028.md, decisions Q315–Q324): preview / save /
 * get / note edit / delete of a split ({@code /api/stock-splits}), fractional-share cash
 * ({@code /api/stock-splits/{id}/fraction-cash}), the new stock record types {@code SPLIT} / {@code FRACTION_CASH},
 * {@code pendingFractionalShares} / {@code pendingFractions[]} / {@code lots[].splitAdjustments[]} on the stock
 * positions and the R7 lock. FEAT-062 replaced the R6 open-option rejection (options are now carried to adjusted
 * contracts, see Feat062*SystemTest).
 *
 * <p>Reuses the FEAT-035 QA base (profiles {@code test} + {@code e2e}, random port — never 8080, in-memory H2, no
 * real quote source, settable clock, reset before / after every test). ZEXA is a fictional ticker; accounts 2 / 3 are
 * fictional ("账户2" / "账户3"; account 1 is the default account and holds nothing).
 *
 * <p>Requirement scenario S (clock 2026-12-08 Tue 10:00 New York, account 2):
 * <pre>
 *  D  deposit 5,000.00 (2026-10-01 00:00)
 *  T1 转入 ZEXA 100 shares cost 1,000.00 (2026-10-01)         = stock #1
 *  T2 BUY 34 shares 272.00 (2026-11-10 10:00)                  = stock #2
 *  S1 SELL 10 shares 120.00 (2026-11-20 10:00, FIFO from T1, +20.00) = stock #3
 *  → ZEXA 124 shares cost 1,172.00 (T1 90 900.00, T2 34 272.00); cash 4,848.00 / 0.00 / 4,848.00
 * </pre>
 * "记 8 : 1" = account 2, ZEXA, effective 2026-12-07, 8 : 1 → stock #4. Expected numbers are literals worked out by
 * hand from the requirement / contract, not taken from the implementation.
 */
abstract class Feat028StockSplitSystemTestBase extends Feat035AllAccountsSystemTestBase {

    static final String SYM = "ZEXA";
    static final String ACC2 = "2";
    static final String ACC3 = "3";
    static final String NOW = "2026-12-08T10:00";
    static final String EFF = "2026-12-07";

    static final String SPLITS = "/api/stock-splits";
    static final String PREVIEW = SPLITS + "/preview";
    static final String CLOSED = "/api/closed-trades";
    static final String AUDIT = "/api/audit-log";
    static final String LEDGER = "/api/cash/ledger";
    static final String UNDERLYING = "/api/positions/underlying-summary";
    static final String LOT_CHOICES = STOCK_TRADES + "/lot-choices";

    // ---- requirement / contract messages
    static final String R1 = "effectiveDate=生效日不能晚于今天（2026-12-08）";
    static final String R2 = "effectiveDate=生效日为今天时，美东 09:30 起才能记录";
    static final String R4 = "ZEXA 在 2026-12-07 已有拆股 / 合股记录";
    static final String R5_NEW = "ratioNew=比例两边须为 1–1000 的整数且不相等";
    /** FEAT-062: R7 for option records (replaces the FEAT-028 R6 checks on option writes). */
    static final String R7_OPTION = "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 期权记录；"
            + "如需更正，请先删除该记录";
    static final String R7 = "ZEXA 在 2026-12-07 有合股（8 : 1）记录，不能新增、修改或删除 2026-12-07 09:30 及之前的 ZEXA 股票记录；"
            + "如需更正，请先删除该记录";
    static final String R10 = "receivedDate=零股到账日期不能早于生效日（2026-12-07）";

    // ---- contract field sets
    static final List<String> DETAIL_FIELDS = List.of("kind", "ratioOld", "ratioNew", "ratioLabel", "effectiveDate",
            "effectiveAt", "effectiveAtLocal", "sharesBefore", "sharesAfter", "costBefore", "costAfter",
            "averageCostAfter", "fraction", "lots", "options");
    static final List<String> FRACTION_FIELDS = List.of("fractionalShares", "cost", "sourceLot", "status",
            "cashTradeId", "cashAmount", "receivedDate", "realizedPnl");
    static final List<String> SOURCE_LOT_FIELDS = List.of("tradeId", "type", "tradedAt", "tradedAtLocal", "tradeDate");
    static final List<String> DETAIL_LOT_FIELDS = List.of("tradeId", "type", "tradedAt", "tradedAtLocal", "tradeDate",
            "sharesBefore", "costBefore", "sharesAfter", "costAfter", "costPerShareAfter", "fractionSource");
    static final List<String> STOCK_RECORD_FIELDS = List.of("accountId", "accountName", "id", "type", "symbol",
            "shares", "fractionalShares", "amount", "cashChange", "pricePerShare", "tradedAt", "tradedAtLocal",
            "tradeDate", "note", "ledgerEntryId", "createdAt", "hasAuditLog", "soldCost", "realizedPnl", "lotMode",
            "soldLots", "assignmentTradeId", "exerciseTradeId", "splitTradeId", "editable", "deletable", "split");
    static final List<String> PENDING_FIELDS = List.of("splitTradeId", "effectiveDate", "ratioOld", "ratioNew",
            "ratioLabel", "fractionalShares", "cost", "sourceLot");
    static final List<String> ADJUSTMENT_FIELDS = List.of("splitTradeId", "effectiveDate", "ratioOld", "ratioNew",
            "ratioLabel", "sharesBefore", "sharesAfter", "costBefore", "costAfter");

    /** Stock record ids by label (T1, T2, S1, SPLIT, CASH, ...); kept apart from option / deposit ids. */
    final Map<String, Long> st = new LinkedHashMap<>();

    /** Accounts that exist in the current test (for snapshots). */
    final List<String> accounts = new ArrayList<>(List.of(A));

    // =========================================================================================== scenarios

    /** Scenario S in account 2; clock 2026-12-08 10:00 NY, API account 2. */
    void scenarioS() {
        setNow(NOW);
        String b = createAccount("账户2");
        assertThat(b).as("账户2 gets id 2 after the reset").isEqualTo(ACC2);
        accounts.add(ACC2);
        accountId = ACC2;
        ids.put("D", depositId("5000.00", "2026-10-01T00:00"));
        st.put("T1", transferInId(SYM, 100, "1000.00", "2026-10-01"));
        st.put("T2", buyId(SYM, 34, "272.00", "2026-11-10T10:00"));
        st.put("S1", sellSharesId(SYM, 10, "120.00", "2026-11-20T10:00"));
        assertThat(st.get("T1")).as("T1 = stock #1").isEqualTo(1L);
        assertThat(st.get("T2")).as("T2 = stock #2").isEqualTo(2L);
        assertThat(st.get("S1")).as("S1 = stock #3").isEqualTo(3L);
        assertThat(stockById(st.get("S1")).get("realizedPnl").asText()).isEqualTo("20.00");
        assertThat(cash(ACC2)).isEqualTo("4848.00 / 0.00 / 4848.00");
        assertThat(pos(zexaRow(ACC2))).isEqualTo("124 1172.00 9.4516 null");
    }

    /** Creates account 3 (fictional, empty); API account unchanged. */
    void createAccount3() {
        String c = createAccount("账户3");
        assertThat(c).as("账户3 gets id 3").isEqualTo(ACC3);
        accounts.add(ACC3);
    }

    /** Scenario S + "记 8 : 1" (stock #4); API account 2. */
    JsonNode scenarioSWithSplit() {
        scenarioS();
        return okSplit("SPLIT", EFF, 8, 1);
    }

    // =========================================================================================== writes

    long buyId(String symbol, int shares, String amount, String tradedAtLocal) {
        ObjectNode n = json.createObjectNode();
        n.put("type", "BUY");
        n.put("symbol", symbol);
        n.put("shares", shares);
        n.put("amount", amount);
        n.put("tradedAtLocal", tradedAtLocal);
        n.putNull("note");
        Resp r = post(STOCK_TRADES, n.toString());
        assertThat(r.status()).as("BUY %s -> %s", n, r.body()).isEqualTo(201);
        return r.body().get("id").asLong();
    }

    ObjectNode stockBody(String type, int shares, String amount, String tradedAtLocal) {
        ObjectNode n = json.createObjectNode();
        n.put("type", type);
        n.put("symbol", SYM);
        n.put("shares", shares);
        n.put("amount", amount);
        if (type.equals("TRANSFER_IN")) {
            n.put("tradeDate", tradedAtLocal);
        } else {
            n.put("tradedAtLocal", tradedAtLocal);
        }
        n.putNull("note");
        return n;
    }

    /** SELL edit body (FEAT-011 / FEAT-054, FIFO). */
    ObjectNode sellEdit(int shares, String amount, String at) {
        ObjectNode n = json.createObjectNode();
        n.put("lotMode", "FIFO");
        n.put("shares", shares);
        n.put("amount", amount);
        n.put("tradedAtLocal", at);
        n.putNull("note");
        return n;
    }

    Resp putStock(long id, ObjectNode body) {
        return exchange(HttpMethod.PUT, STOCK_TRADES + "/" + id, body.toString());
    }

    Resp deleteStock(long id) {
        return exchange(HttpMethod.DELETE, STOCK_TRADES + "/" + id, null);
    }

    /** Split request body; ratios are written as given (Integer → number, String → raw JSON token, null → null). */
    ObjectNode splitBody(String effectiveDate, Object ratioOld, Object ratioNew) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", SYM);
        if (effectiveDate == null) {
            n.putNull("effectiveDate");
        } else {
            n.put("effectiveDate", effectiveDate);
        }
        putRatio(n, "ratioOld", ratioOld);
        putRatio(n, "ratioNew", ratioNew);
        n.putNull("note");
        return n;
    }

    private void putRatio(ObjectNode n, String field, Object v) {
        if (v == null) {
            n.putNull(field);
        } else if (v instanceof Integer i) {
            n.put(field, i);
        } else if (v instanceof Double d) {
            n.put(field, d);
        } else {
            n.put(field, v.toString());
        }
    }

    Resp previewResp(String effectiveDate, Object ratioOld, Object ratioNew) {
        return post(PREVIEW, splitBody(effectiveDate, ratioOld, ratioNew).toString());
    }

    JsonNode okPreview(String effectiveDate, int ratioOld, int ratioNew) {
        Resp r = previewResp(effectiveDate, ratioOld, ratioNew);
        assertThat(r.status()).as("preview %s %d:%d -> %s", effectiveDate, ratioOld, ratioNew, r.body())
                .isEqualTo(200);
        List<String> expected = new ArrayList<>(DETAIL_FIELDS);
        expected.add("symbol");
        assertThat(fieldNames(r.body())).as("preview fields").containsExactlyInAnyOrderElementsOf(expected);
        assertThat(r.body().get("symbol").asText()).isEqualTo(SYM);
        assertDetailShape(r.body());
        return r.body();
    }

    Resp splitResp(String effectiveDate, Object ratioOld, Object ratioNew) {
        return post(SPLITS, splitBody(effectiveDate, ratioOld, ratioNew).toString());
    }

    /** Saves a split (201), stores its id under {@code label}; returns the SPLIT stock record representation. */
    JsonNode okSplit(String label, String effectiveDate, int ratioOld, int ratioNew) {
        Resp r = splitResp(effectiveDate, ratioOld, ratioNew);
        assertThat(r.status()).as("split %s %d:%d -> %s", effectiveDate, ratioOld, ratioNew, r.body())
                .isEqualTo(201);
        assertSplitRecordShape(r.body());
        if (label != null) {
            st.put(label, r.body().get("id").asLong());
        }
        return r.body();
    }

    Resp getSplit(long id) {
        return get(SPLITS + "/" + id);
    }

    JsonNode okGetSplit(long id) {
        Resp r = getSplit(id);
        assertThat(r.status()).as("GET split %d -> %s", id, r.body()).isEqualTo(200);
        assertSplitRecordShape(r.body());
        return r.body();
    }

    Resp putSplit(long id, ObjectNode body) {
        return exchange(HttpMethod.PUT, SPLITS + "/" + id, body.toString());
    }

    Resp deleteSplit(long id) {
        return exchange(HttpMethod.DELETE, SPLITS + "/" + id, null);
    }

    ObjectNode cashBody(String amount, String receivedDate, String note) {
        ObjectNode n = json.createObjectNode();
        if (amount == null) {
            n.putNull("amount");
        } else {
            n.put("amount", amount);
        }
        if (receivedDate == null) {
            n.putNull("receivedDate");
        } else {
            n.put("receivedDate", receivedDate);
        }
        if (note == null) {
            n.putNull("note");
        } else {
            n.put("note", note);
        }
        return n;
    }

    static String cashPath(long splitId) {
        return SPLITS + "/" + splitId + "/fraction-cash";
    }

    Resp postCash(long splitId, String amount, String receivedDate) {
        return post(cashPath(splitId), cashBody(amount, receivedDate, null).toString());
    }

    /** Settles the pending fraction of split {@code splitId} (201); stores the FRACTION_CASH id under {@code label}. */
    JsonNode okCash(String label, long splitId, String amount, String receivedDate) {
        Resp r = postCash(splitId, amount, receivedDate);
        assertThat(r.status()).as("fraction-cash %s %s -> %s", amount, receivedDate, r.body()).isEqualTo(201);
        assertThat(fieldNames(r.body())).containsExactlyInAnyOrderElementsOf(STOCK_RECORD_FIELDS);
        if (label != null) {
            st.put(label, r.body().get("id").asLong());
        }
        return r.body();
    }

    Resp putCash(long splitId, String amount, String receivedDate) {
        return exchange(HttpMethod.PUT, cashPath(splitId), cashBody(amount, receivedDate, null).toString());
    }

    Resp deleteCash(long splitId) {
        return exchange(HttpMethod.DELETE, cashPath(splitId), null);
    }

    // =========================================================================================== reads

    JsonNode stockById(long id) {
        Resp r = get(STOCK_TRADES + "/" + id);
        assertThat(r.status()).as("GET stock %d -> %s", id, r.body()).isEqualTo(200);
        return r.body();
    }

    /** "total / frozen / available" of {@code account}. */
    String cash(String account) {
        JsonNode s = okAs(account, CASH_SUMMARY);
        return s.get("totalCash").asText() + " / " + s.get("frozenCash").asText() + " / "
                + s.get("availableCash").asText();
    }

    /** The ZEXA stock position row of {@code account}, or null when there is none. */
    JsonNode zexaRow(String account) {
        for (JsonNode p : okAs(account, STOCK_POSITIONS).get("positions")) {
            if (p.get("accountId").asLong() == Long.parseLong(account) && p.get("symbol").asText().equals(SYM)) {
                return p;
            }
        }
        return null;
    }

    /** "shares totalCost averageCost pendingFractionalShares" of a stock position row. */
    static String pos(JsonNode row) {
        return row.get("shares").asInt() + " " + row.get("totalCost").asText() + " " + text(row.get("averageCost"))
                + " " + text(row.get("pendingFractionalShares"));
    }

    /** Label of a stock record id, or "#id". */
    String label(long id) {
        for (Map.Entry<String, Long> e : st.entrySet()) {
            if (e.getValue() == id) {
                return e.getKey();
            }
        }
        return "#" + id;
    }

    /** "label type originalShares remainingShares remainingCost costPerShare" per position lot. */
    List<String> lots(JsonNode row) {
        List<String> out = new ArrayList<>();
        row.get("lots").forEach(l -> out.add(label(l.get("tradeId").asLong()) + " " + l.get("type").asText() + " "
                + l.get("originalShares").asInt() + " " + l.get("remainingShares").asInt() + " "
                + l.get("remainingCost").asText() + " " + l.get("costPerShare").asText()));
        return out;
    }

    /** Per position lot: "label [adj; adj]" where adj = "split date old:new ratioLabel before→after cost→cost". */
    List<String> adjustments(JsonNode row) {
        List<String> out = new ArrayList<>();
        for (JsonNode l : row.get("lots")) {
            List<String> adj = new ArrayList<>();
            for (JsonNode a : l.get("splitAdjustments")) {
                assertThat(fieldNames(a)).containsExactlyInAnyOrderElementsOf(ADJUSTMENT_FIELDS);
                adj.add(label(a.get("splitTradeId").asLong()) + " " + a.get("effectiveDate").asText() + " "
                        + a.get("ratioOld").asInt() + ":" + a.get("ratioNew").asInt() + " "
                        + a.get("ratioLabel").asText() + " " + a.get("sharesBefore").asInt() + "→"
                        + a.get("sharesAfter").asInt() + " " + a.get("costBefore").asText() + "→"
                        + a.get("costAfter").asText());
            }
            out.add(label(l.get("tradeId").asLong()) + " " + adj);
        }
        return out;
    }

    /** Per pending fraction: "split date old:new ratioLabel shares cost sourceLabel". */
    List<String> pending(JsonNode row) {
        List<String> out = new ArrayList<>();
        for (JsonNode p : row.get("pendingFractions")) {
            assertThat(fieldNames(p)).containsExactlyInAnyOrderElementsOf(PENDING_FIELDS);
            assertThat(fieldNames(p.get("sourceLot"))).containsExactlyInAnyOrderElementsOf(SOURCE_LOT_FIELDS);
            out.add(label(p.get("splitTradeId").asLong()) + " " + p.get("effectiveDate").asText() + " "
                    + p.get("ratioOld").asInt() + ":" + p.get("ratioNew").asInt() + " " + p.get("ratioLabel").asText()
                    + " " + p.get("fractionalShares").asText() + " " + p.get("cost").asText() + " "
                    + label(p.get("sourceLot").get("tradeId").asLong()));
        }
        return out;
    }

    /** "kind ratioLabel effectiveDate effectiveAt effectiveAtLocal H→N costBefore→costAfter averageCostAfter". */
    static String head(JsonNode d) {
        return d.get("kind").asText() + " " + d.get("ratioLabel").asText() + " " + d.get("effectiveDate").asText() + " "
                + d.get("effectiveAt").asText() + " " + d.get("effectiveAtLocal").asText() + " "
                + d.get("sharesBefore").asInt() + "→" + d.get("sharesAfter").asInt() + " "
                + d.get("costBefore").asText() + "→" + d.get("costAfter").asText() + " "
                + text(d.get("averageCostAfter"));
    }

    /** "f cost sourceLabel status cashTradeId cashAmount receivedDate realizedPnl", or "null". */
    String fraction(JsonNode d) {
        JsonNode f = d.get("fraction");
        if (f == null || f.isNull()) {
            return "null";
        }
        String cashId = f.get("cashTradeId").isNull() ? "null" : label(f.get("cashTradeId").asLong());
        return f.get("fractionalShares").asText() + " " + f.get("cost").asText() + " "
                + label(f.get("sourceLot").get("tradeId").asLong()) + " " + text(f.get("status")) + " " + cashId + " "
                + text(f.get("cashAmount")) + " " + text(f.get("receivedDate")) + " " + text(f.get("realizedPnl"));
    }

    /** "label type sharesBefore costBefore → sharesAfter costAfter costPerShareAfter fractionSource" per detail lot. */
    List<String> detailLots(JsonNode d) {
        List<String> out = new ArrayList<>();
        d.get("lots").forEach(l -> out.add(label(l.get("tradeId").asLong()) + " " + l.get("type").asText() + " "
                + l.get("sharesBefore").asInt() + " " + l.get("costBefore").asText() + " → "
                + l.get("sharesAfter").asInt() + " " + l.get("costAfter").asText() + " "
                + text(l.get("costPerShareAfter")) + " " + l.get("fractionSource").asBoolean()));
        return out;
    }

    void assertDetailShape(JsonNode d) {
        for (String f : DETAIL_FIELDS) {
            assertThat(d.has(f)).as("split detail has %s: %s", f, d).isTrue();
        }
        assertThat(d.get("ratioOld").isIntegralNumber()).isTrue();
        assertThat(d.get("sharesBefore").isIntegralNumber()).isTrue();
        assertThat(d.get("sharesAfter").isIntegralNumber()).isTrue();
        assertThat(d.get("costBefore").isTextual()).as("money as string").isTrue();
        assertThat(d.get("costAfter").asText()).matches("\\d+\\.\\d{2}");
        assertThat(d.get("effectiveAt").asText()).endsWith("Z");
        if (!d.get("fraction").isNull()) {
            assertThat(fieldNames(d.get("fraction"))).containsExactlyInAnyOrderElementsOf(FRACTION_FIELDS);
            assertThat(fieldNames(d.get("fraction").get("sourceLot")))
                    .containsExactlyInAnyOrderElementsOf(SOURCE_LOT_FIELDS);
            assertThat(d.get("fraction").get("fractionalShares").asText()).matches("\\d+\\.\\d{4}");
            assertThat(d.get("fraction").get("cost").asText()).matches("\\d+\\.\\d{2}");
        }
        for (JsonNode l : d.get("lots")) {
            assertThat(fieldNames(l)).containsExactlyInAnyOrderElementsOf(DETAIL_LOT_FIELDS);
            assertThat(l.get("fractionSource").isBoolean()).isTrue();
        }
    }

    /** SPLIT record: contract table "股票记录表示的变化". */
    void assertSplitRecordShape(JsonNode r) {
        assertThat(fieldNames(r)).containsExactlyInAnyOrderElementsOf(STOCK_RECORD_FIELDS);
        assertThat(r.get("type").asText()).isEqualTo("SPLIT");
        assertThat(r.get("symbol").asText()).isEqualTo(SYM);
        for (String f : List.of("shares", "fractionalShares", "amount", "pricePerShare", "ledgerEntryId", "soldCost",
                "realizedPnl", "lotMode", "soldLots", "assignmentTradeId", "exerciseTradeId", "splitTradeId")) {
            assertThat(r.get(f).isNull()).as("SPLIT %s is null: %s", f, r).isTrue();
        }
        assertThat(r.get("cashChange").asText()).isEqualTo("0.00");
        assertThat(r.get("editable").asBoolean()).isFalse();
        assertThat(r.get("deletable").asBoolean()).isFalse();
        assertThat(r.get("tradeDate").asText()).isEqualTo(r.get("split").get("effectiveDate").asText());
        assertThat(r.get("tradedAt").asText()).isEqualTo(r.get("split").get("effectiveAt").asText());
        assertThat(fieldNames(r.get("split"))).containsExactlyInAnyOrderElementsOf(DETAIL_FIELDS);
        assertDetailShape(r.get("split"));
    }

    /** Stock-trade list items of {@code account} for {@code query} (may be ""). */
    JsonNode stockItems(String account, String query) {
        return okAs(account, STOCK_TRADES + "?size=100" + (query.isEmpty() ? "" : "&" + query)).get("items");
    }

    /** "label type" of the stock-trade list items, in list order. */
    List<String> stockList(String account, String query) {
        List<String> out = new ArrayList<>();
        stockItems(account, query).forEach(i -> out.add(label(i.get("id").asLong()) + " " + i.get("type").asText()));
        return out;
    }

    /** The closed STOCK row of stock record {@code id}, or null. */
    JsonNode closedStock(String account, long id) {
        for (JsonNode i : okAs(account, CLOSED + "?type=STOCK&size=100").get("items")) {
            if (i.get("type").asText().equals("STOCK") && i.get("id").asLong() == id) {
                return i;
            }
        }
        return null;
    }

    String closedTotal(String account) {
        JsonNode c = okAs(account, CLOSED + "?size=100");
        return c.get("filteredCount").asInt() + " " + c.get("filteredRealizedPnlTotal").asText();
    }

    /** The ledger row of {@code account} with this sourceType / sourceId, or null. */
    JsonNode ledgerRow(String account, String sourceType, long sourceId) {
        for (JsonNode row : okAs(account, LEDGER + "?size=100").get("items")) {
            if (row.get("sourceType").asText().equals(sourceType) && row.get("sourceId").asLong() == sourceId) {
                return row;
            }
        }
        return null;
    }

    /** "month closedCount realizedPnl | option count pnl | stock count pnl" of a pnl-summary byMonth row, or null. */
    String pnlMonth(String account, String month) {
        for (JsonNode x : okAs(account, PNL).get("byMonth")) {
            if (x.get("month").asText().equals(month)) {
                return month + " " + x.get("closedCount").asInt() + " " + x.get("realizedPnl").asText() + " | "
                        + part(x.get("option")) + " | " + part(x.get("stock"));
            }
        }
        return null;
    }

    static String part(JsonNode p) {
        return p.get("closedCount").asInt() + " " + p.get("realizedPnl").asText();
    }

    /** "total (count)" of a dashboard pnl object. */
    static String dashPnl(JsonNode o) {
        return o.get("total").asText() + " (" + o.get("closedCount").asInt() + ")";
    }

    /** Audit items of {@code account} about stock record {@code objectId}, newest first. */
    List<JsonNode> audits(String account, long objectId) {
        List<JsonNode> out = new ArrayList<>();
        for (JsonNode a : okAs(account, AUDIT + "?objectType=STOCK_TRADE&size=100").get("items")) {
            if (a.get("objectId").asLong() == objectId) {
                out.add(a);
            }
        }
        return out;
    }

    static List<String> changeTexts(JsonNode audit) {
        List<String> out = new ArrayList<>();
        audit.get("changes").forEach(c -> out.add(c.get("text").asText()));
        return out;
    }

    // =========================================================================================== rejections

    /** Everything observable for the accounts of this test; must not change on a rejected write or a preview. */
    Map<String, Object> snapshot() {
        Map<String, Object> w = new LinkedHashMap<>();
        for (String t : List.of("account", "cash_transfer", "cash_ledger_entry", "option_trade", "stock_trade",
                "stock_sell_lot", "audit_record")) {
            w.put(t, count(t));
        }
        for (String acc : accounts) {
            for (String p : List.of(CASH_SUMMARY, OPTION_POSITIONS, STOCK_POSITIONS, PNL, DASHBOARD)) {
                w.put(acc + " " + p, okAs(acc, p));
            }
            w.put(acc + " ledger", okAs(acc, LEDGER + "?size=100"));
            w.put(acc + " trades", okAs(acc, TRADES + "?size=100"));
            w.put(acc + " stock-trades", okAs(acc, STOCK_TRADES + "?size=100"));
            w.put(acc + " audit", okAs(acc, AUDIT + "?size=100"));
            w.put(acc + " closed", okAs(acc, CLOSED + "?size=100"));
        }
        return w;
    }

    /** 422 with {@code code}, empty details, nothing changed; returns the message. */
    String rejected422(Resp r, Map<String, Object> before, String code, String path) {
        assertErrorShape(r, 422, code, path);
        assertThat(r.body().get("details")).as("details of %s", code).isEmpty();
        assertThat(snapshot()).as("nothing changed after rejected %s", code).isEqualTo(before);
        return r.body().get("message").asText();
    }

    /** 400 VALIDATION_ERROR with exactly these "field=message" details; nothing changed. */
    void rejected400(Resp r, Map<String, Object> before, String path, String... details) {
        assertErrorShape(r, 400, "VALIDATION_ERROR", path);
        assertThat(details(r)).containsExactlyInAnyOrder(details);
        assertThat(snapshot()).as("nothing changed after 400").isEqualTo(before);
    }

    /** 400 BAD_REQUEST; nothing changed. */
    void badRequest(Resp r, Map<String, Object> before, String path) {
        assertErrorShape(r, 400, "BAD_REQUEST", path);
        assertThat(snapshot()).as("nothing changed after BAD_REQUEST").isEqualTo(before);
    }
}
