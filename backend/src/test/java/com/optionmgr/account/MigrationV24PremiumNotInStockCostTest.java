package com.optionmgr.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.optionmgr.OptionMgrApplication;
import com.optionmgr.account.web.AccountRef;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * FEAT-061 rule 6 (Q331): V24 recomputes the stored amount of every ASSIGN_BUY / ASSIGN_SELL / EXERCISE_BUY /
 * EXERCISE_SELL record without the premium; nothing else changes. A database whose recomputed proceeds would not be
 * positive makes V24 fail and nothing is changed.
 *
 * <p>How the pre-V24 data is produced: the four kinds are entered through the API of the current code (so the stored
 * amounts already follow FEAT-061), then the amounts are set back to the old formula (cost − premium, proceeds +
 * premium) and the V24 row is removed from {@code flyway_schema_history}, which is the state of a database whose
 * last migration was V23. ZEXA is a fictional symbol.
 */
class MigrationV24PremiumNotInStockCostTest {

    static final Instant NOW = Instant.parse("2026-11-25T15:00:00Z");

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @TestConfiguration
    static class FixedClock {
        @Bean
        @Primary
        Clock migrationV24TestClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    static ConfigurableApplicationContext start(String url) {
        return new SpringApplicationBuilder(OptionMgrApplication.class, FixedClock.class)
                .initializers(ctx -> ctx.getBeanFactory().registerSingleton("excludeTestConfigurations",
                        new MigrationFromM1Test.ExcludeTestConfigurations()))
                .run("--spring.datasource.url=" + url, "--server.port=0", "--spring.profiles.active=test");
    }

    private String fileUrl(String name) {
        return "jdbc:h2:file:" + dir.resolve(name).toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
    }

    // ---------------------------------------------------------------- API client

    private final class Api {
        private final MockMvc mvc;

        Api(ConfigurableApplicationContext ctx) {
            this.mvc = MockMvcBuilders.webAppContextSetup((WebApplicationContext) ctx).build();
        }

        JsonNode call(MockHttpServletRequestBuilder req, ObjectNode body, int status) throws Exception {
            req.header(AccountRef.HEADER, "1");
            if (body != null) {
                req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
            }
            MvcResult r = mvc.perform(req).andReturn();
            String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
            assertThat(r.getResponse().getStatus()).as(raw).isEqualTo(status);
            return raw.isEmpty() ? null : json.readTree(raw);
        }

        JsonNode get(String url) throws Exception {
            return call(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(URI.create(url)), null,
                    200);
        }
    }

    private ObjectNode contract(String strike, String type) {
        ObjectNode n = json.createObjectNode();
        n.put("symbol", "ZEXA");
        n.put("expirationDate", "2026-11-20");
        n.put("strike", strike);
        n.put("optionType", type);
        return n;
    }

    private void open(Api api, String action, String strike, String type, String net, String nyTime)
            throws Exception {
        ObjectNode n = contract(strike, type);
        n.put("action", action);
        n.put("contracts", 1);
        n.put("multiplier", 100);
        n.put("netAmount", net);
        n.put("tradedAtLocal", nyTime);
        api.call(post("/api/option-trades"), n, 201);
    }

    /** Records an assignment / exercise of 1 contract on 2026-11-20 and returns its generated stock record id. */
    private long event(Api api, String kind, String strike, String type, String fee) throws Exception {
        ObjectNode n = contract(strike, type);
        n.put("contracts", 1);
        boolean asg = kind.equals("assignments");
        n.put(asg ? "assignmentDate" : "exerciseDate", "2026-11-20");
        n.put(asg ? "assignmentFee" : "exerciseFee", fee);
        JsonNode r = api.call(post("/api/option-trades/" + kind), n, 201);
        return r.get(asg ? "assignment" : "exercise").get("stockTradeId").asLong();
    }

    /** Stock record ids by kind; values: amount under FEAT-061, amount under the old formula. */
    private final Map<String, Long> ids = new LinkedHashMap<>();

    private void buildScenario(Api api) throws Exception {
        ObjectNode dep = json.createObjectNode();
        dep.put("type", "DEPOSIT");
        dep.put("amount", "50000.00");
        dep.put("occurredAtLocal", "2026-11-02T10:00");
        api.call(post("/api/cash/transfers"), dep, 201);
        ObjectNode buy = json.createObjectNode();
        buy.put("type", "BUY");
        buy.put("symbol", "ZEXA");
        buy.put("shares", 200);
        buy.put("amount", "8000.00");
        buy.put("tradedAtLocal", "2026-11-03T10:00");
        ids.put("BUY", api.call(post("/api/stock-trades"), buy, 201).get("id").asLong());

        open(api, "STO", "40", "PUT", "150.00", "2026-11-04T10:00");
        open(api, "STO", "45", "CALL", "80.00", "2026-11-04T10:05");
        open(api, "BTO", "30", "CALL", "120.00", "2026-11-04T10:10");
        open(api, "BTO", "50", "PUT", "60.00", "2026-11-04T10:15");
        ids.put("ASSIGN_BUY", event(api, "assignments", "40", "PUT", "5.00"));
        ids.put("ASSIGN_SELL", event(api, "assignments", "45", "CALL", "0.00"));
        ids.put("EXERCISE_BUY", event(api, "exercises", "30", "CALL", "0.00"));
        ids.put("EXERCISE_SELL", event(api, "exercises", "50", "PUT", "2.00"));
    }

    /** FEAT-061 amounts and the pre-FEAT-061 amounts (premium 150 / 80 / −120 / −60) of the generated records. */
    private static final Map<String, String[]> AMOUNTS = Map.of(
            "ASSIGN_BUY", new String[] {"4005.00", "3855.00"},     // 40 x 100 + 5 ; − 150
            "ASSIGN_SELL", new String[] {"4500.00", "4580.00"},    // 45 x 100 − 0 ; + 80
            "EXERCISE_BUY", new String[] {"3000.00", "3120.00"},   // 30 x 100 + 0 ; + 120
            "EXERCISE_SELL", new String[] {"4998.00", "4938.00"}); // 50 x 100 − 2 ; − 60

    private Map<String, JsonNode> snapshot(Api api) throws Exception {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String url : List.of("/api/stock-positions", "/api/stock-trades?size=100", "/api/closed-trades?size=100",
                "/api/cash/summary", "/api/cash/ledger?size=100", "/api/pnl-summary", "/api/option-trades?size=100")) {
            out.put(url, api.get(url));
        }
        return out;
    }

    private static BigDecimal amount(JdbcTemplate db, long id) {
        return db.queryForObject("SELECT amount FROM stock_trade WHERE id = ?", BigDecimal.class, id);
    }

    /** Undoes V25 (FEAT-064), which the current code has also run: its manual value columns and history row. */
    private static final List<String> UNDO_V25 = List.of(
            "ALTER TABLE underlying_quote_close DROP CONSTRAINT ck_underlying_quote_close_manual",
            "ALTER TABLE underlying_quote_close DROP COLUMN manual_price",
            "ALTER TABLE underlying_quote_close DROP COLUMN manual_entered_at",
            "ALTER TABLE option_quote_close DROP CONSTRAINT ck_option_quote_close_manual",
            "ALTER TABLE option_quote_close DROP COLUMN manual_mark",
            "ALTER TABLE option_quote_close DROP COLUMN manual_entered_at",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '25'");

    /** Undoes V26 (FEAT-024): its table and history row. */
    private static final List<String> UNDO_V26 = List.of("DROP TABLE option_roll_link",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '26'");

    /** Undoes V27 (FEAT-067): only the history row, its wider check does not matter here and it can run again. */
    private static final List<String> UNDO_V27 =
            List.of("DELETE FROM \"flyway_schema_history\" WHERE version = '27'");

    /** Undoes V28 (FEAT-068): its column (not re-runnable otherwise), its checks and history row. */
    private static final List<String> UNDO_V28 = List.of(
            "ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_symbol",
            "ALTER TABLE cash_transfer DROP COLUMN symbol",
            "ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type",
            "ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type "
                    + "CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE'))",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '28'");

    /** Puts the database back to "last migration V23, old amounts". */
    private static void backToPreV24(JdbcTemplate db, Map<String, Long> ids) {
        AMOUNTS.forEach((kind, a) -> db.update("UPDATE stock_trade SET amount = ? WHERE id = ?", new BigDecimal(a[1]),
                ids.get(kind)));
        UNDO_V28.forEach(db::execute);
        UNDO_V27.forEach(db::execute);
        UNDO_V26.forEach(db::execute);
        UNDO_V25.forEach(db::execute);
        assertThat(db.update("DELETE FROM \"flyway_schema_history\" WHERE version = '24'")).isEqualTo(1);
    }

    private static Flyway flyway(String url) {
        return Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").load();
    }

    @Test
    void v24_recomputesTheGeneratedStockAmountsAndNothingElse() throws Exception {
        String url = fileUrl("optionmgr");
        Map<String, JsonNode> expected;
        try (ConfigurableApplicationContext c = start(url)) {
            Api api = new Api(c);
            buildScenario(api);
            expected = snapshot(api);
        }
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        AMOUNTS.forEach((kind, a) -> assertThat(amount(db, ids.get(kind))).as(kind).isEqualByComparingTo(a[0]));
        backToPreV24(db, ids);
        List<Map<String, Object>> ledgerBefore = db.queryForList("SELECT * FROM cash_ledger_entry ORDER BY id");
        List<Map<String, Object>> optionsBefore = db.queryForList("SELECT * FROM option_trade ORDER BY id");
        List<Map<String, Object>> lotsBefore = db.queryForList("SELECT * FROM stock_sell_lot ORDER BY sell_trade_id, "
                + "lot_trade_id");

        assertThat(flyway(url).migrate().migrationsExecuted).as("V24 to V28").isEqualTo(5);

        AMOUNTS.forEach((kind, a) -> assertThat(amount(db, ids.get(kind))).as(kind).isEqualByComparingTo(a[0]));
        assertThat(amount(db, ids.get("BUY"))).isEqualByComparingTo("8000.00");
        assertThat(db.queryForList("SELECT * FROM cash_ledger_entry ORDER BY id")).isEqualTo(ledgerBefore);
        assertThat(db.queryForList("SELECT * FROM option_trade ORDER BY id")).isEqualTo(optionsBefore);
        assertThat(db.queryForList("SELECT * FROM stock_sell_lot ORDER BY sell_trade_id, lot_trade_id"))
                .isEqualTo(lotsBefore);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM audit_record", Integer.class)).isZero();

        // the application reads exactly what it returned before the amounts were set back
        try (ConfigurableApplicationContext c = start(url)) {
            Api api = new Api(c);
            Map<String, JsonNode> actual = snapshot(api);
            expected.forEach((u, body) -> assertThat(actual.get(u)).as(u).isEqualTo(body));
            JsonNode pnl = actual.get("/api/pnl-summary").get("bySymbol").get(0);
            // option: 150 + 80 − 120 − 60 = 50.00
            assertThat(pnl.get("option").get("realizedPnl").asText()).isEqualTo("50.00");
        }
    }

    @Test
    void v24_failsWhenRecomputedProceedsAreNotPositiveAndChangesNothing() throws Exception {
        String url = fileUrl("broken");
        try (ConfigurableApplicationContext c = start(url)) {
            buildScenario(new Api(c));
        }
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        backToPreV24(db, ids);
        // a call assignment whose fee is not less than the strike amount (cannot be entered through the API)
        db.update("UPDATE option_trade SET assignment_fee = 4500.00 WHERE id = (SELECT option_trade_id FROM stock_trade "
                + "WHERE id = ?)", ids.get("ASSIGN_SELL"));

        assertThatThrownBy(() -> flyway(url).migrate())
                .hasStackTraceContaining("V24：股票记录 #" + ids.get("ASSIGN_SELL") + "（ASSIGN_SELL）重算后实收将为 0.00，不能迁移");
        assertThat(db.queryForObject("SELECT version FROM \"flyway_schema_history\" WHERE success "
                + "ORDER BY installed_rank DESC LIMIT 1", String.class)).isEqualTo("23");
        AMOUNTS.forEach((kind, a) -> assertThat(amount(db, ids.get(kind))).as(kind).isEqualByComparingTo(a[1]));
    }
}
