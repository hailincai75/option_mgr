package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpMethod;

/**
 * Shared helpers of the QA system tests for FEAT-024 展期链 (requirement docs/requirements/FEAT-024-single-leg-roll.md,
 * contract docs/api/FEAT-024.md, decisions Q350–Q353).
 *
 * <p>Reuses the FEAT-064 / 062 / 028 / 035 / 016 QA bases (profiles {@code test} + {@code e2e}, random port — never
 * 8080, in-memory H2, fake quote sources, settable clock, reset before / after every test).
 *
 * <p>Requirement scenario R, clock 2026-12-28 10:00 New York, fictional tickers. Account 甲 (1): Z1…C6 get the option
 * trade ids 1–18 of the contract examples (Z1, Z0, Z2–Z5, B1–B5, C1, C2, C3, C3b, C4–C6). Account 乙 (2): Y1–Y3 with
 * the 8 : 1 reverse split QFZ → QFZ1, X1–X4 and the expiration XE. QFZ has no quote in the scenario. Expected amounts
 * are literals from the requirement / contract or worked out by hand in the comments.
 */
abstract class Feat024RollChainSystemTestBase extends Feat064ValueHistorySystemTestBase {

    static final String R_NOW = "2026-12-28T10:00";
    static final String ROLLS = "/api/option-rolls";
    static final String CHAINS = ROLLS + "/chains";
    static final String SUGGESTIONS = ROLLS + "/suggestions";
    static final String CLOSES = ROLLS + "/closes";
    static final String LINKS = ROLLS + "/links";
    static final String DISMISSALS = ROLLS + "/dismissals";

    static final String IN_PROGRESS = "进行中";
    static final String JAN = "2027-01-15";

    static final List<String> CHAIN_FIELDS = List.of("chainId", "accountId", "accountName", "symbol", "optionType",
            "direction", "status", "endReason", "statusLabel", "rollCount", "cumulativeNet", "realizedPnl",
            "currentPnl", "currentPnlStatus", "currentPnlLabel", "finalPnl", "openContracts", "startedAt", "startDate",
            "endedAt", "endDate", "rows");
    static final List<String> OPEN_CONTRACT_FIELDS = List.of("symbol", "expirationDate", "strike", "optionType",
            "contractLabel", "adjustmentLabel", "direction", "contracts", "unrealizedPnl", "unrealizedStatus",
            "unrealizedLabel");
    static final List<String> ROW_FIELDS = List.of("tradeId", "type", "typeLabel", "action", "tradedAt",
            "tradedAtLocal", "symbol", "expirationDate", "strike", "optionType", "contractLabel",
            "adjustedContractLabel", "splitRatio", "contracts", "cashChange", "realizedPnl", "rollNumber",
            "rollNetAmount", "links");
    static final List<String> LINK_FIELDS = List.of("tradeId", "action", "contractLabel", "contracts", "tradedAt",
            "tradedAtLocal", "source");
    static final List<String> SUMMARY_TRADE_FIELDS = List.of("tradeId", "action", "tradedAt", "tradedAtLocal", "symbol",
            "expirationDate", "strike", "optionType", "contractLabel", "contracts", "cashChange");
    static final Map<String, String> TYPE_LABELS = Map.of("OPEN", "开仓", "CLOSE", "平仓", "SPLIT_ADJUSTMENT", "拆股调整",
            "EXPIRED", "作废", "ASSIGNED", "被指派", "EXERCISED", "行权");

    // ---- chain lines of the requirement, see chainLine()
    static final String ZEXA_AC1 = "ZEXA 进行中 2 244.75 54.40 124.75 null [ZEXA 2027-01-15 52 C SHORT 1]";
    static final String QRTV_AC2 = "QRTV 已结束 · 被指派 1 80.05 80.05 null 80.05 []";
    static final String IXQZ_AC3 = "IXQZ 进行中 2 230.00 20.00 80.00 null [IXQZ 2027-01-15 32 C SHORT 3]";
    static final String QFZ_AC4 = "QFZ 进行中 1 55.05 9.70 null null [QFZ1 2027-01-15 5 C SHORT 1]";
    static final String ZWLK_AC5 = "ZWLK 已结束 · 作废 1 85.05 85.05 null 85.05 []";

    // =========================================================================================== scenario R

    /** Account 甲 of scenario R + the 10:00 quotes; clock 2026-12-28 10:00, API account 甲. */
    void scenarioJia() {
        setNow(R_NOW);
        renameAccount(JIA, "甲");
        accountId = JIA;
        depositId("50000.00", "2026-10-01T09:00");
        transferInId("ZEXA", 300, "15000.00", "2026-10-01");
        transferInId("IXQZ", 300, "9000.00", "2026-10-01");
        sto("Z1", 1, "ZEXA", "2026-11-20", "50", "CALL", "85.35", "2026-10-20T10:00");
        sto("Z0", 1, "ZEXA", "2027-02-19", "60", "CALL", "70.35", "2026-11-02T10:00");
        btc("Z2", 1, "ZEXA", "2026-11-20", "50", "CALL", "120.65", "2026-11-18T10:00");
        sto("Z3", 1, "ZEXA", "2026-12-18", "52", "CALL", "150.35", "2026-11-18T10:05");
        z4("Z4");
        btc("Z5", 1, "ZEXA", "2026-12-18", "52", "CALL", "60.65", "2026-12-16T10:08");
        sto("B1", 1, "QRTV", "2026-11-20", "45", "PUT", "60.35", "2026-11-02T10:05");
        btc("B2", 1, "QRTV", "2026-11-20", "45", "PUT", "90.65", "2026-11-16T10:00");
        sto("B3", 1, "QRTV", "2026-12-18", "44", "PUT", "110.35", "2026-11-24T10:00");
        Resp asg = post(ASSIGNMENTS, assignBody("QRTV", "2026-12-18", "44", "PUT", "2026-12-18").toString());
        assertThat(asg.status()).as("B4 -> %s", asg.body()).isEqualTo(201);
        ids.put("B4", asg.body().get("id").asLong());
        sto("B5", 1, "QRTV", JAN, "46", "CALL", "95.35", "2026-12-21T10:00");
        sto("C1", 3, "IXQZ", "2026-11-20", "30", "CALL", "180.00", "2026-11-03T10:00");
        btc("C2", 3, "IXQZ", "2026-11-20", "30", "CALL", "240.00", "2026-11-17T10:00");
        sto("C3", 1, "IXQZ", "2026-12-18", "31", "CALL", "76.00", "2026-11-25T10:00");
        sto("C3b", 1, "IXQZ", "2026-12-18", "31", "CALL", "74.00", "2026-11-25T10:01");
        btc("C4", 1, "IXQZ", "2026-12-18", "31", "CALL", "40.00", "2026-12-14T10:00");
        btc("C5", 1, "IXQZ", "2026-12-18", "31", "CALL", "30.00", "2026-12-16T10:00");
        c6("C6");
        assertThat(ids.get("Z1")).isEqualTo(1L);
        assertThat(ids.get("C6")).as("ids as in the contract examples").isEqualTo(18L);
        sources()
                .cboe("ZEXA", quoted("ZEXA", "50.00", "2026-12-28T09:45", mk("ZEXA270115C00052000", "1.20"),
                        mk("ZEXA270219C00060000", "0.50")))
                .cboe("IXQZ", quoted("IXQZ", "30.00", "2026-12-28T09:45", mk("IXQZ270115C00032000", "0.50")))
                .apply();
        tickAt(R_NOW, "SCHEDULED");
    }

    void z4(String label) {
        sto(label, 1, "ZEXA", JAN, "52", "CALL", "190.35", "2026-12-16T10:00");
    }

    void c6(String label) {
        sto(label, 3, "IXQZ", JAN, "32", "CALL", "210.00", "2026-12-16T10:10");
    }

    /** Account 乙 of scenario R; clock as set before (≥ 2026-12-28 10:00), API account 乙. */
    void scenarioYi() {
        setNow(R_NOW);
        assertThat(createAccount("乙")).isEqualTo(YI);
        accountId = YI;
        depositId("10000.00", "2026-10-01T09:00");
        transferInId("QFZ", 800, "8000.00", "2026-10-01");
        sto("Y1", 1, "QFZ", "2026-12-18", "5", "CALL", "30.35", "2026-11-04T10:00");
        btc("Y2", 1, "QFZ", "2026-12-18", "5", "CALL", "20.65", "2026-11-25T10:00");
        sto("Y3", 1, "QFZ", JAN, "5", "CALL", "45.35", "2026-11-25T10:05");
        ObjectNode split = splitBodyWith("2026-12-07", 8, 1, adj(JAN, "5", "CALL", "QFZ1"));
        split.put("symbol", "QFZ");
        Resp r = post(SPLITS, split.toString());
        assertThat(r.status()).as("8 : 1 QFZ -> %s", r.body()).isEqualTo(201);
        st.put("QFZ_SPLIT", r.body().get("id").asLong());
        sto("X1", 1, "ZWLK", "2026-11-20", "20", "PUT", "55.35", "2026-11-02T10:00");
        btc("X2", 1, "ZWLK", "2026-11-20", "20", "PUT", "30.65", "2026-11-16T10:00");
        sto("X3", 1, "ZWLK", "2026-12-18", "20", "PUT", "60.35", "2026-11-16T10:05");
        sto("X4", 1, "ZWLK", "2026-12-18", "20", "PUT", "40.35", "2026-11-30T10:00");
        expire("XE", 2, "ZWLK", "2026-12-18", "20", "PUT");
    }

    /** B2 → B3 (acceptance 2). */
    void linksOfAc2() {
        okLink("B2", "B3");
    }

    /** C2 → C3 + C3b, C4 → C6, C5 → C6 (acceptance 3). */
    void linksOfAc3() {
        okLink("C2", "C3", "C3b");
        okLink("C4", "C6");
        okLink("C5", "C6");
    }

    /** Account 甲 with 500,000.00 and nothing else, clock 2026-12-28 10:00 — for the short put boundary tests. */
    void plainAccount() {
        setNow(R_NOW);
        accountId = JIA;
        depositId("500000.00", "2026-10-01T09:00");
    }

    // =========================================================================================== trades

    private long trade(String label, String path, ObjectNode body) {
        Resp r = post(path, body.toString());
        assertThat(r.status()).as("%s POST %s %s -> %s", label, path, body, r.body()).isEqualTo(201);
        long id = r.body().get("id").asLong();
        ids.put(label, id);
        return id;
    }

    long sto(String label, int contracts, String symbol, String exp, String strike, String type, String net,
             String at) {
        return trade(label, TRADES, trade("STO", contracts, symbol, exp, strike, type, net, at));
    }

    long bto(String label, int contracts, String symbol, String exp, String strike, String type, String net,
             String at) {
        return trade(label, TRADES, trade("BTO", contracts, symbol, exp, strike, type, net, at));
    }

    long closing(String label, String action, int contracts, String symbol, String exp, String strike, String type,
                 String net, String at) {
        ObjectNode b = trade(action, contracts, symbol, exp, strike, type, net, at);
        b.remove("multiplier");
        return trade(label, TRADES + "/closes", b);
    }

    long btc(String label, int contracts, String symbol, String exp, String strike, String type, String net,
             String at) {
        return closing(label, "BTC", contracts, symbol, exp, strike, type, net, at);
    }

    /** ZWLK short put: open / close, 1 contract. */
    long put(String label, String exp, String strike, String net, String at) {
        return sto(label, 1, "ZWLK", exp, strike, "PUT", net, at);
    }

    long buyPut(String label, String exp, String strike, String net, String at) {
        return btc(label, 1, "ZWLK", exp, strike, "PUT", net, at);
    }

    void expire(String label, int contracts, String symbol, String exp, String strike, String type) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", symbol);
        n.put("expirationDate", exp);
        n.put("strike", strike);
        n.put("optionType", type);
        n.put("contracts", contracts);
        trade(label, EXPIRATIONS, n);
    }

    long id(String label) {
        Long id = ids.get(label);
        assertThat(id).as("known label %s", label).isNotNull();
        return id;
    }

    /** Label of an option trade id, or "#id". */
    String name(long id) {
        String found = null;
        for (Map.Entry<String, Long> e : ids.entrySet()) {
            if (e.getValue() == id) {
                found = e.getKey();
            }
        }
        return found == null ? "#" + id : found;
    }

    /** PUT the trade with the same content except the given time / note; expects 200. */
    void editTrade(String label, String tradedAtLocal, String note) {
        JsonNode t = optionTrade(id(label));
        ObjectNode b = json.createObjectNode();
        b.put("contracts", t.get("contracts").asInt());
        b.put("netAmount", t.get("netAmount").asText());
        b.put("tradedAtLocal", tradedAtLocal == null ? t.get("tradedAtLocal").asText().substring(0, 16) : tradedAtLocal);
        b.put("note", note);
        Resp r = exchange(HttpMethod.PUT, TRADES + "/" + id(label), b.toString());
        assertThat(r.status()).as("PUT %s %s -> %s", label, b, r.body()).isEqualTo(200);
    }

    void delete(String label) {
        deleteOption(id(label));
    }

    // =========================================================================================== rolls: writes

    String linkBody(Object close, Object... opens) {
        ObjectNode n = json.createObjectNode();
        n.put("closeTradeId", idOf(close));
        ArrayNode a = n.putArray("openTradeIds");
        for (Object o : opens) {
            a.add(idOf(o));
        }
        return n.toString();
    }

    private long idOf(Object labelOrId) {
        return labelOrId instanceof Number n ? n.longValue() : id(labelOrId.toString());
    }

    Resp link(Object close, Object... opens) {
        return post(LINKS, linkBody(close, opens));
    }

    /** 200; returns the links of the close after saving. */
    JsonNode okLink(String close, String... opens) {
        Resp r = link(close, (Object[]) opens);
        assertThat(r.status()).as("link %s → %s -> %s", close, List.of(opens), r.body()).isEqualTo(200);
        assertThat(fieldNames(r.body())).containsExactlyInAnyOrder("closeTradeId", "links");
        assertThat(r.body().get("closeTradeId").asLong()).isEqualTo(id(close));
        return r.body().get("links");
    }

    Resp unlink(Object close, Object open) {
        return exchange(HttpMethod.DELETE, LINKS + "/" + idOf(close) + "/" + idOf(open), null);
    }

    void okUnlink(String close, String open) {
        Resp r = unlink(close, open);
        assertThat(r.status()).as("unlink %s → %s -> %s", close, open, r.body()).isEqualTo(204);
        assertThat(r.body()).isNull();
    }

    Resp dismiss(Object close, Object... opens) {
        return post(DISMISSALS, linkBody(close, opens));
    }

    void okDismiss(String close, String... opens) {
        Resp r = dismiss(close, (Object[]) opens);
        assertThat(r.status()).as("dismiss %s → %s -> %s", close, List.of(opens), r.body()).isEqualTo(204);
        assertThat(r.body()).isNull();
    }

    /** 422 ROLL_LINK_INVALID with exactly these "field=message" details; message = the first; nothing stored. */
    void linksRejected(Object close, Object[] opens, String... expectedDetails) {
        Map<String, Object> before = rollState();
        Resp r = link(close, opens);
        assertErrorShape(r, 422, "ROLL_LINK_INVALID", LINKS);
        assertThat(details(r)).containsExactly(expectedDetails);
        String first = expectedDetails[0];
        assertThat(r.body().get("message").asText()).isEqualTo(first.substring(first.indexOf('=') + 1));
        assertThat(rollState()).as("nothing stored after a rejected link").isEqualTo(before);
    }

    void linkRejected(Object close, Object open, String message) {
        linksRejected(close, new Object[] {open}, "openTradeIds[0]=" + message);
    }

    /** Stored links and the reads of the current account. */
    Map<String, Object> rollState() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("rows", jdbc.queryForList("SELECT account_id, close_trade_id, open_trade_id, kind FROM option_roll_link "
                + "ORDER BY close_trade_id, open_trade_id"));
        for (String p : List.of(CHAINS, SUGGESTIONS, CLOSES)) {
            m.put(p, get(p).body());
        }
        return m;
    }

    // =========================================================================================== rolls: reads

    /** The chains of {@code account} (or ALL); field sets and all invariants of the contract asserted. */
    JsonNode chains(String account, String query) {
        JsonNode b = okAs(account, CHAINS + query);
        assertThat(fieldNames(b)).containsExactlyInAnyOrder("asOfDate", "chains");
        List<String> keys = new ArrayList<>();
        boolean ended = false;
        for (JsonNode c : b.get("chains")) {
            assertChain(c);
            keys.add(c.get("chainId").asText());
            boolean isEnded = c.get("status").asText().equals("ENDED");
            assertThat(ended && !isEnded).as("IN_PROGRESS before ENDED").isFalse();
            ended = isEnded;
        }
        assertThat(keys).doesNotHaveDuplicates();
        return b.get("chains");
    }

    JsonNode chains() {
        return chains(accountId, "");
    }

    List<String> chainLines() {
        return chainLines(chains());
    }

    /** "symbol statusLabel rollCount cumulativeNet realizedPnl currentPnl finalPnl [open contracts]" per chain. */
    static List<String> chainLines(JsonNode chains) {
        List<String> out = new ArrayList<>();
        chains.forEach(c -> out.add(chainLine(c)));
        return out;
    }

    static String chainLine(JsonNode c) {
        List<String> open = new ArrayList<>();
        c.get("openContracts").forEach(o -> open.add(o.get("contractLabel").asText() + " " + o.get("direction").asText()
                + " " + o.get("contracts").asInt()));
        return c.get("symbol").asText() + " " + c.get("statusLabel").asText() + " " + c.get("rollCount").asInt() + " "
                + c.get("cumulativeNet").asText() + " " + c.get("realizedPnl").asText() + " "
                + text(c.get("currentPnl")) + " " + text(c.get("finalPnl")) + " " + open;
    }

    /** The only chain of the current account with this symbol. */
    JsonNode chain(String symbol) {
        List<JsonNode> found = new ArrayList<>();
        chains().forEach(c -> {
            if (c.get("symbol").asText().equals(symbol)) {
                found.add(c);
            }
        });
        assertThat(found).as("exactly one %s chain", symbol).hasSize(1);
        return found.get(0);
    }

    /** "label typeLabel contracts cashChange realizedPnl rollNumber rollNetAmount" per detail row. */
    List<String> rows(JsonNode chain) {
        List<String> out = new ArrayList<>();
        chain.get("rows").forEach(r -> out.add(name(r.get("tradeId").asLong()) + " " + r.get("typeLabel").asText() + " "
                + r.get("contracts").asInt() + " " + r.get("cashChange").asText() + " " + text(r.get("realizedPnl"))
                + " " + text(r.get("rollNumber")) + " " + text(r.get("rollNetAmount"))));
        return out;
    }

    /** "close→open source" of every link shown on the closing rows of the chain. */
    List<String> links(JsonNode chain) {
        List<String> out = new ArrayList<>();
        for (JsonNode r : chain.get("rows")) {
            if (r.get("type").asText().equals("CLOSE")) {
                r.get("links").forEach(l -> out.add(name(r.get("tradeId").asLong()) + "→"
                        + name(l.get("tradeId").asLong()) + " " + l.get("source").asText()));
            }
        }
        return out;
    }

    /** "rollNumber rollNetAmount" once per roll, in order. */
    static List<String> rollNets(JsonNode chain) {
        Map<Integer, String> m = new java.util.TreeMap<>();
        chain.get("rows").forEach(r -> {
            if (!r.get("rollNumber").isNull()) {
                m.put(r.get("rollNumber").asInt(), r.get("rollNetAmount").asText());
            }
        });
        List<String> out = new ArrayList<>();
        m.forEach((k, v) -> out.add(k + " " + v));
        return out;
    }

    /** "close [candidates]" per suggestion; count and item shapes asserted. */
    List<String> suggestions() {
        JsonNode b = okAs(accountId, SUGGESTIONS);
        assertThat(fieldNames(b)).containsExactlyInAnyOrder("count", "items");
        assertThat(b.get("count").asInt()).isEqualTo(b.get("items").size());
        List<String> out = new ArrayList<>();
        for (JsonNode i : b.get("items")) {
            assertThat(fieldNames(i)).containsExactlyInAnyOrder("close", "candidates");
            assertThat(fieldNames(i.get("close"))).containsExactlyInAnyOrderElementsOf(SUMMARY_TRADE_FIELDS);
            assertThat(i.get("candidates")).as("no close without a candidate").isNotEmpty();
            List<String> c = new ArrayList<>();
            for (JsonNode o : i.get("candidates")) {
                assertThat(fieldNames(o)).containsExactlyInAnyOrderElementsOf(SUMMARY_TRADE_FIELDS);
                c.add(name(o.get("tradeId").asLong()));
            }
            out.add(name(i.get("close").get("tradeId").asLong()) + " " + c);
        }
        return out;
    }

    /** "close [links]" of the closes offered for a manual link. */
    List<String> closes() {
        JsonNode b = okAs(accountId, CLOSES);
        assertThat(fieldNames(b)).containsExactly("closes");
        List<String> out = new ArrayList<>();
        for (JsonNode c : b.get("closes")) {
            List<String> fields = new ArrayList<>(SUMMARY_TRADE_FIELDS);
            fields.add("links");
            assertThat(fieldNames(c)).containsExactlyInAnyOrderElementsOf(fields);
            List<String> l = new ArrayList<>();
            for (JsonNode x : c.get("links")) {
                assertThat(fieldNames(x)).containsExactlyInAnyOrderElementsOf(LINK_FIELDS);
                l.add(name(x.get("tradeId").asLong()) + " " + x.get("source").asText());
            }
            out.add(name(c.get("tradeId").asLong()) + " " + l);
        }
        return out;
    }

    /** "open link dismissed" per open that can be linked to {@code close}. */
    List<String> opens(String close) {
        JsonNode b = okAs(accountId, CLOSES + "/" + id(close) + "/opens");
        assertThat(fieldNames(b)).containsExactlyInAnyOrder("closeTradeId", "opens");
        assertThat(b.get("closeTradeId").asLong()).isEqualTo(id(close));
        List<String> out = new ArrayList<>();
        for (JsonNode o : b.get("opens")) {
            List<String> fields = new ArrayList<>(SUMMARY_TRADE_FIELDS);
            fields.addAll(List.of("link", "dismissed"));
            assertThat(fieldNames(o)).containsExactlyInAnyOrderElementsOf(fields);
            out.add(name(o.get("tradeId").asLong()) + " " + text(o.get("link")) + " " + o.get("dismissed").asBoolean());
        }
        return out;
    }

    // =========================================================================================== audit

    /** Texts of the {@code rollLink} side effects of the newest audit record of the trade id. */
    List<String> rollLinkEffects(long tradeId) {
        List<String> out = new ArrayList<>();
        for (JsonNode e : newestAudit(tradeId).get("sideEffects")) {
            if (e.get("field").asText().equals("rollLink")) {
                out.add(e.get("text").asText());
            }
        }
        return out;
    }

    JsonNode newestAudit(long tradeId) {
        JsonNode items = okAs(accountId, AUDIT + "?objectType=OPTION_TRADE&objectId=" + tradeId).get("items");
        assertThat(items).as("audit of trade %d", tradeId).isNotEmpty();
        return items.get(0);
    }

    // =========================================================================================== invariants

    private static BigDecimal sum(BigDecimal a, JsonNode n) {
        return n.isNull() ? a : a.add(new BigDecimal(n.asText()));
    }

    /** Field sets, null rules, order and every sum the contract defines. */
    private void assertChain(JsonNode c) {
        assertThat(fieldNames(c)).containsExactlyInAnyOrderElementsOf(CHAIN_FIELDS);
        boolean ended = c.get("status").asText().equals("ENDED");
        assertThat(c.get("status").asText()).isIn("IN_PROGRESS", "ENDED");
        assertThat(c.get("statusLabel").asText()).isEqualTo(ended ? "已结束 · " + switch (c.get("endReason").asText()) {
            case "CLOSED" -> "平仓";
            case "EXPIRED" -> "作废";
            case "ASSIGNED" -> "被指派";
            case "EXERCISED" -> "行权";
            default -> "?";
        } : IN_PROGRESS);
        for (String f : List.of("endReason", "finalPnl", "endedAt", "endDate")) {
            assertThat(c.get(f).isNull()).as("%s null iff in progress: %s", f, c).isEqualTo(!ended);
        }
        assertThat(c.get("currentPnlStatus").isNull()).isEqualTo(ended);
        assertThat(c.get("openContracts").isEmpty()).isEqualTo(ended);
        assertThat(c.get("rollCount").asInt()).isPositive();

        BigDecimal cash = BigDecimal.ZERO;
        BigDecimal realized = BigDecimal.ZERO;
        Map<Integer, BigDecimal> rollSums = new java.util.TreeMap<>();
        Map<Integer, String> rollNets = new java.util.TreeMap<>();
        List<String> closeSide = new ArrayList<>();
        List<String> openSide = new ArrayList<>();
        long minOpen = Long.MAX_VALUE;
        String previous = "";
        for (JsonNode r : c.get("rows")) {
            assertThat(fieldNames(r)).containsExactlyInAnyOrderElementsOf(ROW_FIELDS);
            String type = r.get("type").asText();
            assertThat(r.get("typeLabel").asText()).isEqualTo(TYPE_LABELS.get(type));
            String key = ny(r.get("tradedAtLocal").asText()) + String.format(" %09d", r.get("tradeId").asLong());
            assertThat(key).as("rows by time, id").isGreaterThan(previous);
            previous = key;
            assertThat(r.get("cashChange").asText()).matches("-?\\d+\\.\\d{2}");
            assertThat(r.get("realizedPnl").isNull()).as("realized null iff OPEN").isEqualTo(type.equals("OPEN"));
            boolean split = type.equals("SPLIT_ADJUSTMENT");
            assertThat(r.get("splitRatio").isNull()).isEqualTo(!split);
            assertThat(r.get("adjustedContractLabel").isNull()).isEqualTo(!split);
            cash = sum(cash, r.get("cashChange"));
            realized = sum(realized, r.get("realizedPnl"));
            assertThat(r.get("rollNumber").isNull()).as("roll number iff linked: %s", r)
                    .isEqualTo(r.get("links").isEmpty());
            assertThat(r.get("rollNetAmount").isNull()).isEqualTo(r.get("rollNumber").isNull());
            if (!r.get("rollNumber").isNull()) {
                int n = r.get("rollNumber").asInt();
                rollSums.merge(n, new BigDecimal(r.get("cashChange").asText()), BigDecimal::add);
                String net = rollNets.put(n, r.get("rollNetAmount").asText());
                assertThat(net == null || net.equals(r.get("rollNetAmount").asText())).isTrue();
            }
            if (type.equals("OPEN")) {
                minOpen = Math.min(minOpen, r.get("tradeId").asLong());
            }
            for (JsonNode l : r.get("links")) {
                assertThat(fieldNames(l)).containsExactlyInAnyOrderElementsOf(LINK_FIELDS);
                assertThat(l.get("source").asText()).isIn("AUTO", "MANUAL");
                long a = r.get("tradeId").asLong();
                long b = l.get("tradeId").asLong();
                if (type.equals("CLOSE")) {
                    closeSide.add(a + "→" + b + l.get("source").asText());
                } else {
                    assertThat(type).as("only opens and closes have links").isEqualTo("OPEN");
                    openSide.add(b + "→" + a + l.get("source").asText());
                }
            }
        }
        assertThat(openSide).as("links seen from both sides").containsExactlyInAnyOrderElementsOf(closeSide);
        assertThat(c.get("chainId").asText()).isEqualTo("R" + minOpen);
        assertThat(rollSums.keySet()).as("rolls numbered from 1").containsExactlyElementsOf(
                java.util.stream.IntStream.rangeClosed(1, c.get("rollCount").asInt()).boxed().toList());
        rollSums.forEach((n, s) -> assertThat(new BigDecimal(rollNets.get(n))).as("net of roll %d", n)
                .isEqualByComparingTo(s));
        assertThat(new BigDecimal(c.get("cumulativeNet").asText())).as("cumulative = sum of cash")
                .isEqualByComparingTo(cash);
        assertThat(new BigDecimal(c.get("realizedPnl").asText())).as("realized = sum of rows")
                .isEqualByComparingTo(realized);
        if (ended) {
            assertThat(c.get("finalPnl")).isEqualTo(c.get("cumulativeNet")).isEqualTo(c.get("realizedPnl"));
        }
        BigDecimal current = realized;
        boolean allOk = true;
        for (JsonNode o : c.get("openContracts")) {
            assertThat(fieldNames(o)).containsExactlyInAnyOrderElementsOf(OPEN_CONTRACT_FIELDS);
            allOk &= o.get("unrealizedStatus").asText().equals("OK");
            current = sum(current, o.get("unrealizedPnl"));
        }
        if (!ended) {
            assertThat(c.get("currentPnlStatus").asText().equals("OK")).isEqualTo(allOk);
            assertThat(c.get("currentPnl").isNull()).isEqualTo(!allOk);
            assertThat(c.get("currentPnlLabel").isNull()).isEqualTo(allOk);
            if (allOk) {
                assertThat(new BigDecimal(c.get("currentPnl").asText())).as("current = realized + unrealized")
                        .isEqualByComparingTo(current);
            }
        } else {
            assertThat(c.get("currentPnl").isNull()).isTrue();
            assertThat(c.get("currentPnlLabel").isNull()).isTrue();
        }
    }
}
