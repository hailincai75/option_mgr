package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.OptionMgrApplication;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * QA system test for the FEAT-067 upgrade (V27, only the CHECK of {@code cash_transfer.type}; AC 10 / rule 8) on a
 * temporary H2 file — never backend/data. The V26 database is made by taking V28 and V27 back ({@link V28DividendsInterestUndo}, {@link V27AccountFeeUndo}).
 *
 * <p>Data of account 1: 12-14 deposit 10,000.00 (remark edited → one audit record), STO / BTC QRTV 2027-01-15 40P 119.35
 * / 80.65 (+38.70); 12-15 withdraw 25.00 "合股手续费".
 */
@DisplayName("FEAT-067 升级（V27）：已有资金记录不变、不自动转换，之后能写费用")
class Feat067AccountFeesMigrationSystemTest {

    static final MutableClock CLOCK = new MutableClock(Feat016QuoteSystemTestBase.ny("2026-12-16T17:00"));

    static final List<String> READS = List.of("/api/cash/summary", "/api/cash/ledger?size=100",
            "/api/audit-log?size=100", "/api/pnl-summary", "/api/dashboard", "/api/account-value-history",
            "/api/option-trades?size=100", "/api/closed-trades?size=100");
    static final String TRANSFER_ROWS = "SELECT * FROM cash_transfer ORDER BY id";
    static final String LEDGER_ROWS = "SELECT * FROM cash_ledger_entry ORDER BY id";
    static final String INSERT = "INSERT INTO cash_transfer (account_id, type, amount, occurred_at, created_at) VALUES "
            + "(1, '%s', 1.00, TIMESTAMP WITH TIME ZONE '2026-12-15 16:00:00+00', "
            + "TIMESTAMP WITH TIME ZONE '2026-12-15 16:00:00+00')";

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock feat067TestClock() {
            return CLOCK;
        }
    }

    private static ConfigurableApplicationContext start(String url) {
        return new SpringApplicationBuilder(OptionMgrApplication.class, TestClock.class)
                .initializers(ctx -> ctx.getBeanFactory().registerSingleton("qaExcludeTestConfigurations",
                        new Feat061PremiumMigrationSystemTest.ExcludeTestConfigurations()))
                .run("--spring.datasource.url=" + url, "--server.port=0", "--spring.profiles.active=test");
    }

    private static MockMvc mvc(ConfigurableApplicationContext c) {
        return MockMvcBuilders.webAppContextSetup((WebApplicationContext) c).build();
    }

    private JsonNode call(MockMvc m, MockHttpServletRequestBuilder req, int status) throws Exception {
        MvcResult r = m.perform(req.header("X-Account-Id", "1")).andReturn();
        String body = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(body).isEqualTo(status);
        return json.readTree(body);
    }

    private JsonNode send(MockMvc m, MockHttpServletRequestBuilder req, String body, int status) throws Exception {
        return call(m, req.contentType(MediaType.APPLICATION_JSON).content(body), status);
    }

    private static String transfer(String type, String amount, String at, String remark) {
        return "{\"type\":\"" + type + "\",\"amount\":\"" + amount + "\",\"occurredAtLocal\":\"" + at + "\",\"remark\":\""
                + remark + "\"}";
    }

    private static String trade(String action, String net, String at) {
        return "{\"symbol\":\"QRTV\",\"expirationDate\":\"2027-01-15\",\"strike\":\"40\",\"optionType\":\"PUT\",\"action\":\""
                + action + "\",\"contracts\":1,\"netAmount\":\"" + net + "\",\"tradedAtLocal\":\"" + at + "\",\"note\":null}";
    }

    private Map<String, JsonNode> reads(MockMvc m) throws Exception {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String p : READS) {
            out.put(p, call(m, get(p), 200));
        }
        return out;
    }

    private long backups() throws Exception {
        try (Stream<Path> files = Files.list(dir)) {
            return files.filter(p -> p.getFileName().toString().contains("-backup-before-V")).count();
        }
    }

    /** Every row of every table except the Flyway history, as sorted text. */
    private static Map<String, List<String>> allTables(JdbcTemplate db) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String t : db.queryForList("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' "
                + "AND table_type = 'BASE TABLE' AND table_name <> 'flyway_schema_history' ORDER BY table_name",
                String.class)) {
            out.put(t, db.queryForList("SELECT * FROM " + t).stream().map(row -> {
                if (t.equals("cash_transfer")) {
                    row.remove("symbol"); // V28, checked in the test
                }
                row.replaceAll((k, v) -> v instanceof byte[] b ? new String(b, StandardCharsets.UTF_8) : v);
                return row.toString();
            }).sorted().toList());
        }
        return out;
    }

    /** The rows without V28's column, which must be there. */
    private static List<Map<String, Object>> withoutSymbol(List<Map<String, Object>> rows) {
        rows.forEach(r -> {
            assertThat(r).containsKey("symbol");
            r.remove("symbol");
        });
        return rows;
    }

    private static String last(JsonNode history) {
        JsonNode points = history.get("points");
        return Feat064ValueHistorySystemTestBase.line(points.get(points.size() - 1));
    }

    @Test
    @DisplayName("V26 库不能存 FEE；升级先备份，资金记录、流水、各接口逐字不变，出金仍是出金；之后可新增费用、可把出金改为费用；其它类型仍被拒")
    void upgrade() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("feat067db").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        long withdrawal;
        Map<String, JsonNode> before;
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            long deposit = send(m, post("/api/cash/transfers"), transfer("DEPOSIT", "10000.00", "2026-12-14T09:35", "a"),
                    201).get("id").asLong();
            send(m, put("/api/cash/transfers/" + deposit), transfer("DEPOSIT", "10000.00", "2026-12-14T09:35", "b"), 200);
            send(m, post("/api/option-trades"), trade("STO", "119.35", "2026-12-14T10:00"), 201);
            send(m, post("/api/option-trades/closes"), trade("BTC", "80.65", "2026-12-14T11:00"), 201);
            withdrawal = send(m, post("/api/cash/transfers"),
                    transfer("WITHDRAWAL", "25.00", "2026-12-15T11:00", "合股手续费"), 201).get("id").asLong();
            before = reads(m);
        }
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        assertThat(db.queryForObject("SELECT MAX(CAST(version AS INT)) FROM \"flyway_schema_history\" WHERE success",
                Integer.class)).as("V28 is the latest migration (undo later ones here)").isEqualTo(28);
        V28DividendsInterestUndo.SQL.forEach(db::execute); // FEAT-068, applied after V27
        V27AccountFeeUndo.SQL.forEach(db::execute);
        assertThatThrownBy(() -> db.execute(INSERT.formatted("FEE"))).as("the V26 schema")
                .isInstanceOf(DataIntegrityViolationException.class);
        List<Map<String, Object>> transfers = db.queryForList(TRANSFER_ROWS);
        List<Map<String, Object>> ledger = db.queryForList(LEDGER_ROWS);
        assertThat(transfers).hasSize(2);
        assertThat(ledger).hasSize(4);
        Map<String, List<String>> tables = allTables(db);
        assertThat(tables.get("cash_transfer")).hasSize(2);
        assertThat(tables.get("audit_record")).hasSize(1);
        assertThat(tables.get("option_trade")).hasSize(2);
        long backupsBefore = backups();

        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            JdbcTemplate after = c.getBean(JdbcTemplate.class);
            // V28 (FEAT-068) runs too: a new cash_transfer.symbol, null in every old row; nothing else differs
            assertThat(after.queryForObject("SELECT COUNT(*) FROM cash_transfer WHERE symbol IS NOT NULL", Integer.class))
                    .isZero();
            assertThat(allTables(after)).as("same tables, same rows in every table").isEqualTo(tables);
            assertThat(withoutSymbol(after.queryForList(TRANSFER_ROWS))).as("transfers unchanged").isEqualTo(transfers);
            assertThat(after.queryForList(LEDGER_ROWS)).as("ledger unchanged").isEqualTo(ledger);
            Map<String, JsonNode> now = reads(m);
            before.forEach((p, body) -> assertThat(now.get(p)).as("unchanged by V27 (and V28): %s", p).isEqualTo(body));
            JsonNode history = now.get("/api/account-value-history");
            assertThat(last(history)).as("still a withdrawal")
                    .isEqualTo("2026-12-16 OK 10013.70 10013.70 0.00 0.00 9975.00 38.70");
            assertThat(history.get("summary").get("breakdown").get("accountFees").isNull()).isTrue();
            assertThat(now.get("/api/pnl-summary").get("accountFees").isNull()).isTrue();
            assertThat(now.get("/api/dashboard").get("accountFees").isNull()).isTrue();

            send(m, put("/api/cash/transfers/" + withdrawal),
                    transfer("FEE", "25.00", "2026-12-15T11:00", "合股手续费"), 200);
            assertThat(last(call(m, get("/api/account-value-history"), 200)))
                    .isEqualTo("2026-12-16 OK 10013.70 10013.70 0.00 0.00 10000.00 13.70");
            send(m, post("/api/cash/transfers"), transfer("FEE", "3.70", "2026-12-16T10:00", "c"), 201);
            assertThat(last(call(m, get("/api/account-value-history"), 200)))
                    .isEqualTo("2026-12-16 OK 10010.00 10010.00 0.00 0.00 10000.00 10.00");
            assertThat(call(m, get("/api/pnl-summary"), 200).get("accountFees").asText()).isEqualTo("-28.70");
            assertThat(after.queryForList("SELECT type FROM cash_transfer ORDER BY id", String.class))
                    .containsExactly("DEPOSIT", "FEE", "FEE");
            assertThatThrownBy(() -> after.execute(INSERT.formatted("BONUS"))).as("only the known types")
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
        assertThat(backups()).as("one Q60 backup before the pending migrations").isEqualTo(backupsBefore + 1);
    }
}
