package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.OptionMgrApplication;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.TypeExcludeFilter;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.type.classreading.MetadataReader;
import org.springframework.core.type.classreading.MetadataReaderFactory;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * QA system test for FEAT-054 AC 9 / rule 7 (stock outflows entered before the upgrade keep the lots FIFO gave them;
 * realized P&L, cash, positions and ids unchanged; contract "迁移" V20 {@code stock_sell_lot} + V21 Java backfill by a
 * minimal FIFO). As the contract notes, "entered with the old version" can only be simulated at migration level.
 *
 * <p>Simulation on a temporary file database (JUnit temp dir — never backend/data): the application writes the data
 * through the API using FIFO only (what the old version would have produced), the test records every read and the
 * stored {@code stock_sell_lot} rows, then removes what V20 / V21 created (drops {@code stock_sell_lot}, forgets the
 * two {@code flyway_schema_history} rows; before that FEAT-061's V24 is undone by setting the 4 generated assignment /
 * exercise amounts back to the old formula, and V23 / V22 by their undo SQL) so the database is a V19 database with the same
 * business rows. The next start re-runs V20 + V21 … V28 (with the Q60 backup); every read must be identical and the backfilled rows must equal what the
 * application stored. Then AC 9 And: moving S1's date to 2026-11-04 succeeds and S4 keeps S1 100 + S2 50, +74.84
 * (Q296; the old FEAT-011 AC 8 result +74.51 no longer applies). Complements backend-dev's migration test
 * (target=19 with handcrafted old data).
 *
 * <p>Data (fictional tickers IXQZ / XYZ / QRTV / ZZQ; real clock, all dates in the past):
 * <ul>
 *   <li>甲 (id 1) = FEAT-011 scenario S: D1 10,000.00 (11-02); S1 转入 100 IXQZ 750.00 (2026-10-01) #1; S2 买入 200
 *       IXQZ 1,500.65 (11-03) #2; S3 买入 300 XYZ 1,000.00 (11-04) #3; S4 卖出 150 IXQZ 1,200.00 (11-05) #4 → S1 100
 *       750.00 + S2 50 375.16, +74.84; S5 卖出 100 XYZ 400.00 (11-06) #5. Plus: S6 卖出 50 XYZ 210.00 (11-07) #6 (same
 *       lot partially again); 转入 100 QRTV 800.00 (11-02) #7, 买入 100 QRTV 900.00 (11-03) #8, STO 1 QRTV 2026-11-20
 *       9 C → call ASG on 2026-11-20 (ASSIGN_SELL #9 ← #7), 卖出 50 QRTV (11-23) #10 ← #8; BTO 1 XYZ 2026-11-20 5 P →
 *       put EXR on 2026-11-20 (EXERCISE_SELL #11 ← #3 100); same time 2026-11-24 10:00: 买入 10 IXQZ #12 then
 *       卖出 10 IXQZ #13.</li>
 *   <li>乙 (id 2): deposit 5,000.00; STO 1 ZZQ 2026-11-20 20 P → put ASG (ASSIGN_BUY #14); 卖出 60 ZZQ (11-23) #15;
 *       BTO 1 ZZQ 2026-12-18 25 C → call EXR on 2026-11-24 (EXERCISE_BUY #16); 卖出 100 ZZQ (11-25) #17 ← #14 40 +
 *       #16 60.</li>
 * </ul>
 */
@DisplayName("FEAT-054 AC9 已有数据升级后不变（V20 / V21 回填）")
class Feat054StockLotsMigrationSystemTest {

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    static final class ExcludeTestConfigurations extends TypeExcludeFilter {
        @Override
        public boolean match(MetadataReader reader, MetadataReaderFactory factory) {
            var meta = reader.getAnnotationMetadata();
            return meta.hasAnnotation(TestConfiguration.class.getName())
                    || meta.hasAnnotation(TestComponent.class.getName());
        }

        @Override
        public boolean equals(Object o) {
            return o != null && o.getClass() == getClass();
        }

        @Override
        public int hashCode() {
            return getClass().hashCode();
        }
    }

    private ConfigurableApplicationContext start(String url) {
        return new SpringApplicationBuilder(OptionMgrApplication.class)
                .initializers(ctx -> ctx.getBeanFactory().registerSingleton("qaExcludeTestConfigurations",
                        new ExcludeTestConfigurations()))
                .run("--spring.datasource.url=" + url, "--server.port=0", "--spring.profiles.active=test");
    }

    private String fileUrl(String name) {
        return "jdbc:h2:file:" + dir.resolve(name).toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
    }

    private static void exec(String url, String... sql) throws Exception {
        try (Connection con = DriverManager.getConnection(url, "sa", ""); Statement st = con.createStatement()) {
            for (String s : sql) {
                st.execute(s);
            }
        }
    }

    private static List<String> rows(String url, String sql) throws Exception {
        List<String> out = new ArrayList<>();
        try (Connection con = DriverManager.getConnection(url, "sa", "");
             Statement st = con.createStatement(); ResultSet rs = st.executeQuery(sql)) {
            int n = rs.getMetaData().getColumnCount();
            while (rs.next()) {
                StringBuilder b = new StringBuilder();
                for (int i = 1; i <= n; i++) {
                    b.append(i == 1 ? "" : " ").append(rs.getString(i));
                }
                out.add(b.toString());
            }
        }
        return out;
    }

    private List<String> backups(String name) throws Exception {
        try (Stream<Path> files = Files.list(dir)) {
            return files.map(p -> p.getFileName().toString())
                    .filter(f -> f.matches(java.util.regex.Pattern.quote(name) + "-backup-before-V\\d+-.*")).toList();
        }
    }

    private JsonNode call(MockMvc mvc, MockHttpServletRequestBuilder req, Long account, int status) throws Exception {
        if (account != null) {
            req.header("X-Account-Id", account);
        }
        MvcResult r = mvc.perform(req).andReturn();
        String body = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(body).isEqualTo(status);
        return body.isEmpty() ? null : json.readTree(body);
    }

    private static MockMvc mvc(ConfigurableApplicationContext ctx) {
        return MockMvcBuilders.webAppContextSetup((WebApplicationContext) ctx).build();
    }

    private JsonNode postJson(MockMvc m, String path, String body, long account) throws Exception {
        return call(m, post(path).contentType(MediaType.APPLICATION_JSON).content(body), account, 201);
    }

    private static String deposit(String amount, String at) {
        return "{\"type\":\"DEPOSIT\",\"amount\":\"" + amount + "\",\"occurredAtLocal\":\"" + at + "\",\"remark\":null}";
    }

    /** FIFO stock record (no selectedLots) — what the old version accepted. */
    private static String stock(String type, String symbol, int shares, String amount, String time) {
        return "{\"type\":\"" + type + "\",\"symbol\":\"" + symbol + "\",\"shares\":" + shares + ",\"amount\":\""
                + amount + "\"," + (type.equals("TRANSFER_IN") ? "\"tradeDate\":\"" : "\"tradedAtLocal\":\"") + time
                + "\",\"note\":null}";
    }

    private static String open(String action, String symbol, String exp, String strike, String type, String net,
                               String at) {
        return "{\"symbol\":\"" + symbol + "\",\"expirationDate\":\"" + exp + "\",\"strike\":\"" + strike
                + "\",\"optionType\":\"" + type + "\",\"action\":\"" + action + "\",\"contracts\":1,\"netAmount\":\""
                + net + "\",\"tradedAtLocal\":\"" + at + "\",\"multiplier\":100,\"note\":null}";
    }

    private static String assign(String symbol, String exp, String strike, String type, String date) {
        return "{\"symbol\":\"" + symbol + "\",\"expirationDate\":\"" + exp + "\",\"strike\":\"" + strike
                + "\",\"optionType\":\"" + type + "\",\"contracts\":1,\"assignmentDate\":\"" + date
                + "\",\"assignmentFee\":\"0.00\",\"note\":null}";
    }

    private static String exercise(String symbol, String exp, String strike, String type, String date) {
        return "{\"symbol\":\"" + symbol + "\",\"expirationDate\":\"" + exp + "\",\"strike\":\"" + strike
                + "\",\"optionType\":\"" + type + "\",\"contracts\":1,\"exerciseDate\":\"" + date
                + "\",\"exerciseFee\":\"0.00\",\"note\":null}";
    }

    /** Every read that shows sold lots / P&L / cash / positions for both accounts, plus every record by id. */
    private Map<String, JsonNode> reads(MockMvc m, Map<Long, Long> stockAccount, Map<Long, Long> optionAccount)
            throws Exception {
        Map<String, JsonNode> w = new LinkedHashMap<>();
        for (long acc : List.of(1L, 2L)) {
            for (String p : List.of("/api/cash/summary", "/api/stock-positions", "/api/option-positions",
                    "/api/stock-trades?size=100", "/api/option-trades?size=100", "/api/closed-trades?size=100",
                    "/api/cash/ledger?size=100", "/api/pnl-summary", "/api/audit-log?size=100")) {
                w.put(acc + " " + p, call(m, get(p), acc, 200));
            }
        }
        for (Map.Entry<Long, Long> e : stockAccount.entrySet()) {
            w.put("stock " + e.getKey(), call(m, get("/api/stock-trades/" + e.getKey()), e.getValue(), 200));
        }
        for (Map.Entry<Long, Long> e : optionAccount.entrySet()) {
            w.put("option " + e.getKey(), call(m, get("/api/option-trades/" + e.getKey()), e.getValue(), 200));
        }
        return w;
    }

    private static List<String> soldLots(JsonNode sale) {
        List<String> out = new ArrayList<>();
        sale.get("soldLots").forEach(l -> out.add(l.get("tradeId").asLong() + " " + l.get("type").asText() + " "
                + l.get("shares").asInt() + " " + l.get("cost").asText()));
        return out;
    }

    private static final String GENERATED_SQL = "SELECT id, type, amount FROM stock_trade "
            + "WHERE type IN ('ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL') ORDER BY id";

    private static final String SELL_LOT_SQL = "SELECT sell_trade_id, lot_trade_id, account_id, shares, lot_mode "
            + "FROM stock_sell_lot ORDER BY sell_trade_id, lot_trade_id";

    @Test
    @DisplayName("AC9 旧数据（FEAT-011 场景 S + 多次部分扣、call 被指派 / put 行权交股、指派买入 / 行权买入批次被卖出、同一时间）升级后：S4 仍为 转入 100 750.00 + 买入 50 375.16、+74.84、FIFO；所有读接口与 id 一致；回填 = 原保存；把 S1 改到 2026-11-04 → S4 不变")
    void existingOutflowsUnchangedAfterBackfill() throws Exception {
        String url = fileUrl("feat054db");
        Map<Long, Long> stockAccount = new LinkedHashMap<>();
        Map<Long, Long> optionAccount = new LinkedHashMap<>();
        Map<String, JsonNode> before;
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            call(m, post("/api/accounts").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"乙\"}"), null,
                    201);
            String st = "/api/stock-trades";
            String ot = "/api/option-trades";
            // 甲: FEAT-011 scenario S
            postJson(m, "/api/cash/transfers", deposit("10000.00", "2026-11-02T10:00"), 1);
            String[][] s = {
                    {"TRANSFER_IN", "IXQZ", "100", "750.00", "2026-10-01"},
                    {"BUY", "IXQZ", "200", "1500.65", "2026-11-03T10:00"},
                    {"BUY", "XYZ", "300", "1000.00", "2026-11-04T10:00"},
                    {"SELL", "IXQZ", "150", "1200.00", "2026-11-05T10:00"},
                    {"SELL", "XYZ", "100", "400.00", "2026-11-06T10:00"},
                    {"SELL", "XYZ", "50", "210.00", "2026-11-07T10:00"},
                    {"TRANSFER_IN", "QRTV", "100", "800.00", "2026-11-02"},
                    {"BUY", "QRTV", "100", "900.00", "2026-11-03T10:00"}};
            for (String[] r : s) {
                long id = postJson(m, st, stock(r[0], r[1], Integer.parseInt(r[2]), r[3], r[4]), 1).get("id").asLong();
                stockAccount.put(id, 1L);
            }
            JsonNode s4 = call(m, get(st + "/4"), 1L, 200);
            assertThat(soldLots(s4)).containsExactly("1 TRANSFER_IN 100 750.00", "2 BUY 50 375.16");
            assertThat(s4.get("realizedPnl").asText()).isEqualTo("74.84");

            optionAccount.put(postJson(m, ot, open("STO", "QRTV", "2026-11-20", "9", "CALL", "30.00",
                    "2026-11-04T10:00"), 1).get("id").asLong(), 1L);
            JsonNode asg = postJson(m, ot + "/assignments", assign("QRTV", "2026-11-20", "9", "CALL", "2026-11-20"), 1);
            optionAccount.put(asg.get("id").asLong(), 1L);
            stockAccount.put(asg.get("assignment").get("stockTradeId").asLong(), 1L);
            stockAccount.put(postJson(m, st, stock("SELL", "QRTV", 50, "500.00", "2026-11-23T10:00"), 1).get("id")
                    .asLong(), 1L);
            optionAccount.put(postJson(m, ot, open("BTO", "XYZ", "2026-11-20", "5", "PUT", "20.00",
                    "2026-11-05T11:00"), 1).get("id").asLong(), 1L);
            JsonNode exr = postJson(m, ot + "/exercises", exercise("XYZ", "2026-11-20", "5", "PUT", "2026-11-20"), 1);
            optionAccount.put(exr.get("id").asLong(), 1L);
            stockAccount.put(exr.get("exercise").get("stockTradeId").asLong(), 1L);
            stockAccount.put(postJson(m, st, stock("BUY", "IXQZ", 10, "80.00", "2026-11-24T10:00"), 1).get("id")
                    .asLong(), 1L);
            stockAccount.put(postJson(m, st, stock("SELL", "IXQZ", 10, "85.00", "2026-11-24T10:00"), 1).get("id")
                    .asLong(), 1L);

            // 乙
            postJson(m, "/api/cash/transfers", deposit("5000.00", "2026-11-01T10:00"), 2);
            optionAccount.put(postJson(m, ot, open("STO", "ZZQ", "2026-11-20", "20", "PUT", "50.00",
                    "2026-11-03T10:00"), 2).get("id").asLong(), 2L);
            JsonNode pAsg = postJson(m, ot + "/assignments", assign("ZZQ", "2026-11-20", "20", "PUT", "2026-11-20"), 2);
            optionAccount.put(pAsg.get("id").asLong(), 2L);
            stockAccount.put(pAsg.get("assignment").get("stockTradeId").asLong(), 2L);
            stockAccount.put(postJson(m, st, stock("SELL", "ZZQ", 60, "1300.00", "2026-11-23T10:00"), 2).get("id")
                    .asLong(), 2L);
            optionAccount.put(postJson(m, ot, open("BTO", "ZZQ", "2026-12-18", "25", "CALL", "40.00",
                    "2026-11-23T11:00"), 2).get("id").asLong(), 2L);
            JsonNode cExr = postJson(m, ot + "/exercises", exercise("ZZQ", "2026-12-18", "25", "CALL", "2026-11-24"), 2);
            optionAccount.put(cExr.get("id").asLong(), 2L);
            stockAccount.put(cExr.get("exercise").get("stockTradeId").asLong(), 2L);
            long last = postJson(m, st, stock("SELL", "ZZQ", 100, "2600.00", "2026-11-25T10:00"), 2).get("id")
                    .asLong();
            stockAccount.put(last, 2L);

            assertThat(stockAccount.keySet()).as("stock ids 1–17 in the order of the class comment")
                    .containsExactly(1L, 2L, 3L, 4L, 5L, 6L, 7L, 8L, 9L, 10L, 11L, 12L, 13L, 14L, 15L, 16L, 17L);
            JsonNode l17 = call(m, get(st + "/17"), 2L, 200);
            assertThat(soldLots(l17)).containsExactly("14 ASSIGN_BUY 40 800.00", "16 EXERCISE_BUY 60 1500.00");
            assertThat(l17.get("lotMode").asText()).isEqualTo("FIFO");
            before = reads(m, stockAccount, optionAccount);
        }
        List<String> lotsBefore = rows(url, SELL_LOT_SQL);
        assertThat(lotsBefore).as("every outflow stored by FIFO").containsExactly(
                "4 1 1 100 FIFO", "4 2 1 50 FIFO",
                "5 3 1 100 FIFO",
                "6 3 1 50 FIFO",
                "9 7 1 100 FIFO",
                "10 8 1 50 FIFO",
                "11 3 1 100 FIFO",
                "13 2 1 10 FIFO",
                "15 14 2 60 FIFO",
                "17 14 2 40 FIFO", "17 16 2 60 FIFO");
        assertThat(rows(url, "SELECT COUNT(*) FROM \"flyway_schema_history\" WHERE CAST(version AS INT) > 28"))
                .as("V28 is the latest migration (adapt the undo below if a later one is added)").containsExactly("0");
        assertThat(rows(url, "SELECT COUNT(*) FROM \"flyway_schema_history\" WHERE version IN ('20', '21') AND success"))
                .as("V20 + V21 applied").containsExactly("2");

        // FEAT-024's V26 first (new table only), then FEAT-064's V25 (manual value columns of the close tables; no quote in this test)
        exec(url, V28DividendsInterestUndo.SQL.toArray(new String[0])); // FEAT-068
        exec(url, V27AccountFeeUndo.SQL.toArray(new String[0])); // FEAT-067
        exec(url, V26OptionRollLinkUndo.SQL.toArray(new String[0]));
        exec(url, V25ClosePriceManualUndo.SQL.toArray(new String[0]));
        // then FEAT-061's V24: the 4 generated records are stored under the new rule (no premium in the stock amount);
        // set them back to the old formula (buy = strike × shares − premium + fee, sell = strike × shares + premium − fee,
        // premium = cash-signed opening net, all fees 0.00) and forget V24 so the restart re-runs it
        assertThat(rows(url, GENERATED_SQL)).as("new-rule amounts (FEAT-061)").containsExactly(
                "9 ASSIGN_SELL 900.00", "11 EXERCISE_SELL 500.00", "14 ASSIGN_BUY 2000.00", "16 EXERCISE_BUY 2500.00");
        exec(url,
                "UPDATE stock_trade SET amount = 930.00 WHERE id = 9",   // 9C × 100 = 900 + STO 30.00
                "UPDATE stock_trade SET amount = 480.00 WHERE id = 11",  // 5P × 100 = 500 + BTO −20.00
                "UPDATE stock_trade SET amount = 1950.00 WHERE id = 14", // 20P × 100 = 2,000 − STO 50.00
                "UPDATE stock_trade SET amount = 2540.00 WHERE id = 16", // 25C × 100 = 2,500 − BTO −40.00
                "DELETE FROM \"flyway_schema_history\" WHERE version = '24'");
        // then FEAT-062's V23 (no SPLIT_REMOVE / SPLIT_OPEN rows in this scenario), then FEAT-028's V22
        // (no SPLIT / FRACTION_CASH rows, so no business row is removed)
        assertThat(rows(url, "SELECT COUNT(*) FROM option_trade WHERE action IN ('SPLIT_REMOVE', 'SPLIT_OPEN')"))
                .containsExactly("0");
        exec(url, V23SplitOptionUndo.SQL.toArray(new String[0]));
        assertThat(rows(url, "SELECT COUNT(*) FROM stock_trade WHERE type IN ('SPLIT', 'FRACTION_CASH')"))
                .containsExactly("0");
        exec(url, V22StockSplitUndo.SQL.toArray(new String[0]));
        // back to a V19 database with the same business rows: undo V20 (stock_sell_lot; V21 is the backfill into it)
        exec(url, "DROP TABLE stock_sell_lot", "DELETE FROM \"flyway_schema_history\" WHERE version IN ('20', '21')");
        List<String> backupsBefore = backups("feat054db");

        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            Map<String, JsonNode> after = reads(m, stockAccount, optionAccount);
            for (Map.Entry<String, JsonNode> e : before.entrySet()) {
                assertThat(after.get(e.getKey())).as("unchanged after V20/V21: %s", e.getKey()).isEqualTo(e.getValue());
            }
            JsonNode s4 = after.get("stock 4");
            assertThat(soldLots(s4)).containsExactly("1 TRANSFER_IN 100 750.00", "2 BUY 50 375.16");
            assertThat(s4.get("realizedPnl").asText()).isEqualTo("74.84");
            assertThat(s4.get("lotMode").asText()).isEqualTo("FIFO");
            JsonNode cash = after.get("1 /api/cash/summary");
            assertThat(cash.get("totalCash").asText()).as("cash of 甲 unchanged").isEqualTo(
                    before.get("1 /api/cash/summary").get("totalCash").asText());

            assertThat(rows(url, SELL_LOT_SQL)).as("backfill = what the application stored").isEqualTo(lotsBefore);


            assertThat(rows(url, GENERATED_SQL)).as("V24 recomputed the old-formula amounts").containsExactly(
                    "9 ASSIGN_SELL 900.00", "11 EXERCISE_SELL 500.00", "14 ASSIGN_BUY 2000.00", "16 EXERCISE_BUY 2500.00");

            // AC9 And: S1 date → 2026-11-04 (still before S4) succeeds, S4 keeps S1 100 + S2 50, +74.84 (Q296)
            JsonNode edited = call(m, put("/api/stock-trades/1").contentType(MediaType.APPLICATION_JSON).content(
                    "{\"shares\":100,\"amount\":\"750.00\",\"tradeDate\":\"2026-11-04\",\"note\":null}"), 1L, 200);
            assertThat(edited.get("tradeDate").asText()).isEqualTo("2026-11-04");
            JsonNode s4After = call(m, get("/api/stock-trades/4"), 1L, 200);
            assertThat(soldLots(s4After)).as("no FIFO re-matching (old FEAT-011 AC 8 result +74.51 no longer applies)")
                    .containsExactlyInAnyOrder("1 TRANSFER_IN 100 750.00", "2 BUY 50 375.16");
            assertThat(s4After.get("realizedPnl").asText()).isEqualTo("74.84");
            assertThat(s4After.get("soldLots").get(0).get("tradeId").asLong())
                    .as("soldLots in lot (tradedAt, id) order: S2 (11-03) before S1 (11-04)").isEqualTo(2);
        }
        assertThat(backups("feat054db")).as("Q60 backup before the pending migrations").hasSize(backupsBefore.size() + 1);
        assertThat(rows(url, "SELECT MAX(CAST(version AS INT)) FROM \"flyway_schema_history\" WHERE success"))
                .as("V20 to V28 re-applied").containsExactly("28");
    }
}
