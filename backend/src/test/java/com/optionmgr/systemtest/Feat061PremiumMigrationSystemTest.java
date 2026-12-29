package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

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
 * QA system test for FEAT-061 AC 8 / rule 5 (contract "迁移" V24 Java migration): records saved under the old rule
 * (put assignment lot cost = strike × shares − premium, call assignment proceeds = strike × shares + premium, the same
 * for exercises) are recomputed on upgrade; the Q60 backup is made first; cash, frozen and transfer-in lots unchanged.
 *
 * <p>"Saved by the old version" can only be simulated at migration level: on a temporary file database (JUnit temp dir —
 * never backend/data) the application records the data through the API, then the test writes the old-rule amounts into
 * the generated stock records and forgets V24 in {@code flyway_schema_history}; the next start re-runs V24.
 *
 * <p>Data (fictional ticker ZEXA, real clock, all dates in the past): account 1 = scenario P (deposit 10,000.00; STO 1
 * ZEXA 2026-10-16 40 P 150.00 on 09-15; assigned 2026-10-16 → ASSIGN_BUY, old cost 3,850.00; sold 100 on 11-10 for
 * 4,200.00); account 2 = scenario C (transfer in 100 ZEXA 3,900.00 on 10-01; STO 1 ZEXA 2026-11-20 42 C 80.00; assigned
 * 2026-11-20 → ASSIGN_SELL, old proceeds 4,280.00) plus scenario LC (deposit 10,000.00; BTO 1 ZEXC 2026-11-20 35 C 260.00; exercised
 * 2026-11-20 → EXERCISE_BUY, old cost 3,760.00) and LP (transfer in 100 ZEXB 3,900.00; BTO 1 ZEXB 2026-11-20 38 P 120.00; exercised
 * 2026-11-20 → EXERCISE_SELL, old proceeds 3,680.00).
 */
@DisplayName("FEAT-061 AC8 升级时重算已存的被指派 / 行权股票金额（V24）")
class Feat061PremiumMigrationSystemTest {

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

    /** "id type amount" of the generated stock records (ASSIGN_* / EXERCISE_*), by id. */
    private static final String GENERATED_SQL = "SELECT id, type, amount FROM stock_trade "
            + "WHERE type IN ('ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL') ORDER BY id";

    private static String cashLine(JsonNode s) {
        return s.get("totalCash").asText() + " / " + s.get("frozenCash").asText() + " / " + s.get("availableCash").asText();
    }

    @Test
    @DisplayName("AC8 旧口径保存的指派买入 3,850.00 / 指派卖出 4,280.00 / 行权买入 3,760.00 / 行权卖出 3,680.00 升级后 → 4,000.00 / 4,200.00 / 3,500.00 / 3,800.00；期权 +150 / +80 / −260 / −120；卖出 +200；转入批次 3,900.00；现金、冻结不变；先备份")
    void oldAmountsRecomputed() throws Exception {
        String url = fileUrl("feat061db");
        String st = "/api/stock-trades";
        String ot = "/api/option-trades";
        long buyP;
        long sellP;
        long asgP;
        long asgC;
        long exrLc;
        long exrLp;
        long tC;
        Map<String, JsonNode> cashBefore = new LinkedHashMap<>();
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            call(m, post("/api/accounts").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"乙\"}"), null, 201);
            // account 1: scenario P
            postJson(m, "/api/cash/transfers", deposit("10000.00", "2026-09-01T10:00"), 1);
            postJson(m, ot, open("STO", "ZEXA", "2026-10-16", "40", "PUT", "150.00", "2026-09-15T10:00"), 1);
            JsonNode a = postJson(m, ot + "/assignments", assign("ZEXA", "2026-10-16", "40", "PUT", "2026-10-16"), 1);
            asgP = a.get("id").asLong();
            buyP = a.get("assignment").get("stockTradeId").asLong();
            sellP = postJson(m, st, stock("SELL", "ZEXA", 100, "4200.00", "2026-11-10T10:00"), 1).get("id").asLong();
            // account 2: scenarios C, LC, LP
            postJson(m, "/api/cash/transfers", deposit("10000.00", "2026-09-01T10:00"), 2);
            tC = postJson(m, st, stock("TRANSFER_IN", "ZEXA", 100, "3900.00", "2026-10-01"), 2).get("id").asLong();
            postJson(m, ot, open("STO", "ZEXA", "2026-11-20", "42", "CALL", "80.00", "2026-10-20T10:00"), 2);
            asgC = postJson(m, ot + "/assignments", assign("ZEXA", "2026-11-20", "42", "CALL", "2026-11-20"), 2)
                    .get("id").asLong();
            postJson(m, ot, open("BTO", "ZEXC", "2026-11-20", "35", "CALL", "260.00", "2026-10-01T10:00"), 2);
            exrLc = postJson(m, ot + "/exercises", exercise("ZEXC", "2026-11-20", "35", "CALL", "2026-11-20"), 2)
                    .get("id").asLong();
            postJson(m, st, stock("TRANSFER_IN", "ZEXB", 100, "3900.00", "2026-10-01"), 2);
            postJson(m, ot, open("BTO", "ZEXB", "2026-11-20", "38", "PUT", "120.00", "2026-10-01T10:00"), 2);
            exrLp = postJson(m, ot + "/exercises", exercise("ZEXB", "2026-11-20", "38", "PUT", "2026-11-20"), 2)
                    .get("id").asLong();
            for (long acc : List.of(1L, 2L)) {
                cashBefore.put(acc + " summary", call(m, get("/api/cash/summary"), acc, 200));
                cashBefore.put(acc + " ledger", call(m, get("/api/cash/ledger?size=100"), acc, 200));
            }
        }
        List<String> generated = rows(url, GENERATED_SQL);
        assertThat(generated).as("saved by the new version").hasSize(4);
        assertThat(rows(url, "SELECT MAX(CAST(version AS INT)) FROM \"flyway_schema_history\" WHERE success"))
                .as("V28 is the latest migration (adapt this test if a later one is added)").containsExactly("28");

        // FEAT-024's V26 first (new table only), then FEAT-064's V25 (manual value columns of the close tables; no quote in this test)
        exec(url, V28DividendsInterestUndo.SQL.toArray(new String[0])); // FEAT-068
        exec(url, V27AccountFeeUndo.SQL.toArray(new String[0])); // FEAT-067
        exec(url, V26OptionRollLinkUndo.SQL.toArray(new String[0]));
        exec(url, V25ClosePriceManualUndo.SQL.toArray(new String[0]));
        // back to "saved by the old version": old-rule amounts, V24 not yet applied
        exec(url,
                "UPDATE stock_trade SET amount = 3850.00 WHERE type = 'ASSIGN_BUY'",
                "UPDATE stock_trade SET amount = 4280.00 WHERE type = 'ASSIGN_SELL'",
                "UPDATE stock_trade SET amount = 3760.00 WHERE type = 'EXERCISE_BUY'",
                "UPDATE stock_trade SET amount = 3680.00 WHERE type = 'EXERCISE_SELL'",
                "DELETE FROM \"flyway_schema_history\" WHERE version = '24'");
        List<String> ledgerRows = rows(url, "SELECT * FROM cash_ledger_entry ORDER BY id");
        List<String> otherStock = rows(url, "SELECT id, type, shares, amount FROM stock_trade "
                + "WHERE type NOT IN ('ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL') ORDER BY id");
        List<String> optionRows = rows(url, "SELECT * FROM option_trade ORDER BY id");
        List<String> auditRows = rows(url, "SELECT * FROM audit_record ORDER BY id");
        List<String> backupsBefore = backups("feat061db");

        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            assertThat(rows(url, GENERATED_SQL)).as("recomputed").isEqualTo(generated);
            assertThat(rows(url, GENERATED_SQL)).extracting(r -> r.substring(r.indexOf(' ') + 1)).containsExactly(
                    "ASSIGN_BUY 4000.00", "ASSIGN_SELL 4200.00", "EXERCISE_BUY 3500.00", "EXERCISE_SELL 3800.00");

            JsonNode buy = call(m, get(st + "/" + buyP), 1L, 200);
            assertThat(buy.get("amount").asText()).isEqualTo("4000.00");
            assertThat(call(m, get(ot + "/" + asgP), 1L, 200).get("realizedPnl").asText()).isEqualTo("150.00");
            assertThat(call(m, get(st + "/" + sellP), 1L, 200).get("realizedPnl").asText()).isEqualTo("200.00");
            JsonNode ac = call(m, get(ot + "/" + asgC), 2L, 200);
            assertThat(ac.get("realizedPnl").asText()).isEqualTo("80.00");
            assertThat(ac.get("assignment").get("proceeds").asText()).isEqualTo("4200.00");
            assertThat(ac.get("assignment").get("stockRealizedPnl").asText()).isEqualTo("300.00");
            assertThat(call(m, get(ot + "/" + exrLc), 2L, 200).get("realizedPnl").asText()).isEqualTo("-260.00");
            assertThat(call(m, get(ot + "/" + exrLp), 2L, 200).get("realizedPnl").asText()).isEqualTo("-120.00");
            assertThat(call(m, get(st + "/" + tC), 2L, 200).get("amount").asText()).as("transfer-in unchanged")
                    .isEqualTo("3900.00");
            for (long acc : List.of(1L, 2L)) {
                assertThat(cashLine(call(m, get("/api/cash/summary"), acc, 200))).as("cash of %d", acc)
                        .isEqualTo(cashLine(cashBefore.get(acc + " summary")));
                assertThat(call(m, get("/api/cash/ledger?size=100"), acc, 200)).as("ledger of %d", acc)
                        .isEqualTo(cashBefore.get(acc + " ledger"));
            }
        }
        assertThat(rows(url, "SELECT * FROM cash_ledger_entry ORDER BY id")).isEqualTo(ledgerRows);
        assertThat(rows(url, "SELECT id, type, shares, amount FROM stock_trade "
                + "WHERE type NOT IN ('ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL') ORDER BY id"))
                .as("other stock records unchanged").isEqualTo(otherStock);
        assertThat(rows(url, "SELECT * FROM option_trade ORDER BY id")).as("option records unchanged").isEqualTo(optionRows);
        assertThat(rows(url, "SELECT * FROM audit_record ORDER BY id")).as("no audit written (Q331)").isEqualTo(auditRows);
        assertThat(backups("feat061db")).as("Q60 backup before V24").hasSize(backupsBefore.size() + 1);
        assertThat(rows(url, "SELECT MAX(CAST(version AS INT)) FROM \"flyway_schema_history\" WHERE success"))
                .containsExactly("28");
    }

    @Test
    @DisplayName("AC8 边界：旧数据中指派卖出重算后实收 ≤ 0 → 迁移失败、应用不启动，提示带股票记录 id")
    void nonPositiveProceedsFails() throws Exception {
        String url = fileUrl("feat061bad");
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            postJson(m, "/api/stock-trades", stock("TRANSFER_IN", "ZEXA", 100, "3900.00", "2026-10-01"), 1);
            postJson(m, "/api/option-trades", open("STO", "ZEXA", "2026-11-20", "42", "CALL", "80.00", "2026-10-20T10:00"), 1);
            postJson(m, "/api/option-trades/assignments", assign("ZEXA", "2026-11-20", "42", "CALL", "2026-11-20"), 1);
        }
        exec(url, V28DividendsInterestUndo.SQL.toArray(new String[0])); // FEAT-068
        exec(url, V27AccountFeeUndo.SQL.toArray(new String[0])); // FEAT-067
        exec(url, V26OptionRollLinkUndo.SQL.toArray(new String[0]));
        exec(url, V25ClosePriceManualUndo.SQL.toArray(new String[0]));
        // a fee as large as the sale amount (impossible through the API) and V24 not yet applied
        exec(url,
                "UPDATE option_trade SET assignment_fee = 4200.00 WHERE action = 'ASG'",
                "DELETE FROM \"flyway_schema_history\" WHERE version = '24'");
        Throwable t = org.assertj.core.api.Assertions.catchThrowable(() -> start(url).close());
        assertThat(t).as("start must fail").isNotNull();
        StringBuilder all = new StringBuilder();
        for (Throwable x = t; x != null; x = x.getCause()) {
            all.append(x.getMessage()).append('\n');
        }
        assertThat(all.toString()).contains("V24").contains("ASSIGN_SELL").contains("0.00");
        assertThat(rows(url, "SELECT COUNT(*) FROM \"flyway_schema_history\" WHERE version = '24' AND success"))
                .containsExactly("0");
    }
}
