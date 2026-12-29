package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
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
 * QA system test for the FEAT-068 upgrade (V28: wider CHECK of {@code cash_transfer.type}, new nullable {@code symbol};
 * AC 10, rule 7) on a temporary H2 file — never backend/data. The V27 database is made by taking V28 back
 * ({@link V28DividendsInterestUndo}) and removing the {@code symbol} key V27 did not write from the audit snapshots.
 */
@DisplayName("FEAT-068 升级（V28）：已有资金记录、流水、审计不变，不自动转换；之后能记股息和利息")
class Feat068DividendsInterestMigrationSystemTest {

    static final MutableClock CLOCK = new MutableClock(Feat016QuoteSystemTestBase.ny("2026-12-16T17:00"));

    static final List<String> READS = List.of("/api/cash/summary", "/api/cash/ledger?size=100", "/api/pnl-summary",
            "/api/dashboard", "/api/account-value-history", "/api/option-trades?size=100", "/api/closed-trades?size=100",
            "/api/positions/underlying-summary", "/api/statistics?range=ALL");
    static final String INSERT = "INSERT INTO cash_transfer (account_id, type, symbol, amount, occurred_at, created_at) "
            + "VALUES (1, '%s', %s, 1.00, TIMESTAMP WITH TIME ZONE '2026-12-15 16:00:00+00', "
            + "TIMESTAMP WITH TIME ZONE '2026-12-15 16:00:00+00')";

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock feat068TestClock() {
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
                row.replaceAll((k, v) -> v instanceof byte[] b ? new String(b, StandardCharsets.UTF_8) : v);
                return new java.util.TreeMap<>(row).toString();
            }).sorted().toList());
        }
        return out;
    }

    private static String last(JsonNode history) {
        JsonNode points = history.get("points");
        return Feat064ValueHistorySystemTestBase.line(points.get(points.size() - 1));
    }

    @Test
    @DisplayName("V27 库 → V28：先备份；每张表每一行不变，只多一列空的 symbol；各接口逐字不变；旧审计没有 symbol 键也能读；入金改为股息；数据库约束")
    void upgrade() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("feat068db").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        long x;
        Map<String, JsonNode> before;
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            send(m, post("/api/cash/transfers"), transfer("DEPOSIT", "10000.00", "2026-12-14T09:35", "a"), 201);
            send(m, post("/api/option-trades"), trade("STO", "119.35", "2026-12-14T10:00"), 201);
            send(m, post("/api/option-trades/closes"), trade("BTC", "80.65", "2026-12-14T11:00"), 201);
            send(m, post("/api/cash/transfers"), transfer("WITHDRAWAL", "100.00", "2026-12-15T10:00", "b"), 201);
            send(m, post("/api/cash/transfers"), transfer("FEE", "25.00", "2026-12-15T11:00", "c"), 201);
            x = send(m, post("/api/cash/transfers"), transfer("DEPOSIT", "44.00", "2026-12-15T12:00", "分红"), 201)
                    .get("id").asLong();
            send(m, put("/api/cash/transfers/" + x), transfer("DEPOSIT", "45.00", "2026-12-15T12:00", "分红"), 200);
            before = reads(m);
        }
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        assertThat(db.queryForObject("SELECT MAX(CAST(version AS INT)) FROM \"flyway_schema_history\" WHERE success",
                Integer.class)).as("V28 is the latest migration (undo later ones here)").isEqualTo(28);
        V28DividendsInterestUndo.SQL.forEach(db::execute);
        for (String column : List.of("before_json", "after_json")) {
            ObjectNode snapshot = (ObjectNode) json.readTree(
                    db.queryForObject("SELECT " + column + " FROM audit_record", String.class));
            assertThat(snapshot.has("symbol")).as("written by this version").isTrue();
            snapshot.remove("symbol");
            db.update("UPDATE audit_record SET " + column + " = ?", json.writeValueAsString(snapshot));
        }
        for (String type : List.of("DIVIDEND", "INTEREST")) {
            assertThatThrownBy(() -> db.execute(INSERT.replace(" symbol,", "").replace(" %s,", "").formatted(type)))
                    .as("the V27 schema").isInstanceOf(DataIntegrityViolationException.class);
        }
        Map<String, List<String>> tables = allTables(db);
        assertThat(tables.get("cash_transfer")).hasSize(4).allSatisfy(r -> assertThat(r).doesNotContain("symbol"));
        assertThat(tables.get("cash_ledger_entry")).hasSize(6);
        assertThat(tables.get("audit_record")).hasSize(1);
        long backupsBefore = backups();

        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            JdbcTemplate after = c.getBean(JdbcTemplate.class);
            Map<String, List<String>> now = allTables(after);
            assertThat(now.get("cash_transfer")).allSatisfy(r -> assertThat(r).contains(", symbol=null, "));
            now.computeIfPresent("cash_transfer", (k, rows) -> rows.stream().map(r -> r.replace(", symbol=null", "")).toList());
            assertThat(now).as("same tables, same rows").isEqualTo(tables);
            Map<String, JsonNode> reads = reads(m);
            before.forEach((p, body) -> assertThat(reads.get(p)).as("unchanged by V28: %s", p).isEqualTo(body));
            assertThat(last(reads.get("/api/account-value-history"))).as("still a deposit")
                    .isEqualTo("2026-12-16 OK 9958.70 9958.70 0.00 0.00 9945.00 13.70");
            for (String f : List.of("dividends", "interest")) {
                assertThat(reads.get("/api/pnl-summary").get(f).isNull()).isTrue();
                assertThat(reads.get("/api/dashboard").get(f).isNull()).isTrue();
            }

            JsonNode old = call(m, get("/api/audit-log?objectType=CASH_TRANSFER&objectId=" + x), 200).get("items").get(0);
            assertThat(old.get("before").has("symbol")).as("an old snapshot stays as it was").isFalse();
            assertThat(old.get("summary").asText()).isEqualTo("入金 44.00");
            assertThat(old.get("changes").get(0).get("text").asText()).isEqualTo("金额：44.00 → 45.00");

            send(m, put("/api/cash/transfers/" + x), "{\"type\":\"DIVIDEND\",\"symbol\":\"ZEXA\",\"amount\":\"45.00\","
                    + "\"occurredAtLocal\":\"2026-12-15T12:00\",\"remark\":\"分红\"}", 200);
            send(m, post("/api/cash/transfers"), transfer("INTEREST", "1.30", "2026-12-16T10:00", "d"), 201);
            assertThat(last(call(m, get("/api/account-value-history"), 200)))
                    .isEqualTo("2026-12-16 OK 9960.00 9960.00 0.00 0.00 9900.00 60.00");
            JsonNode p = call(m, get("/api/pnl-summary"), 200);
            assertThat(p.get("dividends").asText() + " " + p.get("interest").asText()).isEqualTo("45.00 1.30");

            assertThatThrownBy(() -> after.execute(INSERT.formatted("BONUS", "NULL"))).as("only the five types")
                    .isInstanceOf(DataIntegrityViolationException.class);
            for (String type : List.of("DEPOSIT", "WITHDRAWAL", "FEE", "INTEREST")) {
                assertThatThrownBy(() -> after.execute(INSERT.formatted(type, "'ZEXA'"))).as("%s with a symbol", type)
                        .isInstanceOf(DataIntegrityViolationException.class);
            }
        }
        assertThat(backups()).as("Q60 backup before V28").isEqualTo(backupsBefore + 1);
    }
}
