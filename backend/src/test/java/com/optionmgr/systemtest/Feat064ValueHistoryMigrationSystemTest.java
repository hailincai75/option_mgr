package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.OptionMgrApplication;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.DisplayName;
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
 * QA system test for FEAT-064 AC 9 (Q344): a database of the previous version (Flyway target 24, temporary H2 file —
 * never backend/data) that already holds close quotes for 12-14 and 12-15 is upgraded on 12-16; the history of those
 * days is available at once, earlier holding days have no value.
 *
 * <p>Data = scenario V (see {@link Feat064ValueHistorySystemTestBase}) in account 1; account 2 holds 10 ZEXA (转入
 * 12-10, cost 480.00) and nothing else, so 12-10 and 12-11 are holding days before the first close quotes.
 */
@DisplayName("FEAT-064 AC9 上线前的历史（V25 升级）")
class Feat064ValueHistoryMigrationSystemTest {

    static final MutableClock CLOCK = new MutableClock(Feat016QuoteSystemTestBase.ny("2026-12-16T12:00"));

    static final String CLOSE_ROWS = "SELECT snapshot_date, symbol, expiration_date, strike, option_type, bid, ask, "
            + "quote_time, captured_at, quote_source FROM option_quote_close ORDER BY id";
    static final String CLOSE_PRICES = "SELECT snapshot_date, symbol, price, price_source, quote_time, captured_at "
            + "FROM underlying_quote_close ORDER BY id";

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock feat064TestClock() {
            return CLOCK;
        }
    }

    private static ConfigurableApplicationContext start(String url) {
        return new SpringApplicationBuilder(OptionMgrApplication.class, TestClock.class)
                .initializers(ctx -> ctx.getBeanFactory().registerSingleton("qaExcludeTestConfigurations",
                        new Feat061PremiumMigrationSystemTest.ExcludeTestConfigurations()))
                .run("--spring.datasource.url=" + url, "--server.port=0", "--spring.profiles.active=test");
    }

    /** UTC literal of a New York local time. */
    private static String ts(String nyLocal) {
        return "TIMESTAMP WITH TIME ZONE '" + Feat016QuoteSystemTestBase.ny(nyLocal).toString().replace("T", " ")
                .replace("Z", "+00") + "'";
    }

    private static void deposit(JdbcTemplate db, long id, String amount, String at) {
        db.update("INSERT INTO cash_transfer (id, account_id, type, amount, occurred_at, created_at) VALUES (" + id
                + ", 1, 'DEPOSIT', " + amount + ", " + ts(at) + ", " + ts(at) + ")");
        ledger(db, "DEPOSIT", id, amount, at);
    }

    private static void ledger(JdbcTemplate db, String source, long id, String amount, String at) {
        db.update("INSERT INTO cash_ledger_entry (account_id, occurred_at, source_type, source_id, amount, frozen_change, "
                + "created_at) VALUES (1, " + ts(at) + ", '" + source + "', " + id + ", " + amount + ", 0, " + ts(at)
                + ")");
    }

    private static void transferIn(JdbcTemplate db, long account, int shares, String cost, String date) {
        String at = ts(date + "T00:00");
        db.update("INSERT INTO stock_trade (account_id, type, symbol, shares, amount, traded_at, created_at) VALUES ("
                + account + ", 'TRANSFER_IN', 'ZEXA', " + shares + ", " + cost + ", " + at + ", " + at + ")");
    }

    private static void closeQuotes(JdbcTemplate db, String date, String price, String bid, String ask) {
        String quoted = ts(date + "T16:15");
        String captured = ts(date + "T16:20");
        db.update("INSERT INTO underlying_quote_close (snapshot_date, symbol, price, price_source, quote_time, captured_at) "
                + "VALUES (DATE '" + date + "', 'ZEXA', " + price + ", 'CBOE', " + quoted + ", " + captured + ")");
        db.update("INSERT INTO option_quote_close (snapshot_date, symbol, expiration_date, strike, option_type, occ_code, "
                + "bid, ask, quote_time, captured_at, quote_source) VALUES (DATE '" + date + "', 'ZEXA', "
                + "DATE '2027-01-15', 55, 'CALL', 'ZEXA270115C00055000', " + bid + ", " + ask + ", " + quoted + ", "
                + captured + ", 'CBOE')");
    }

    private JsonNode call(MockMvc m, MockHttpServletRequestBuilder req) throws Exception {
        MvcResult r = m.perform(req).andReturn();
        String body = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(body).isEqualTo(200);
        return json.readTree(body);
    }

    private List<String> lines(MockMvc m, String account) throws Exception {
        List<String> out = new ArrayList<>();
        for (JsonNode p : call(m, get("/api/account-value-history").header("X-Account-Id", account)).get("points")) {
            List<String> reasons = new ArrayList<>();
            p.get("reasons").forEach(r -> reasons.add(r.get("accountName").asText() + " " + r.get("message").asText()));
            out.add(Feat064ValueHistorySystemTestBase.line(p) + (reasons.isEmpty() ? "" : " " + reasons));
        }
        return out;
    }

    @Test
    @DisplayName("升级前已存 12-14、12-15 收盘报价 → 升级后两天的点同需求表；更早的持仓日 12-10、12-11 是缺口；已有收盘报价行不变、先备份；升级后 12-16 可照常记录")
    void ac9_historyBeforeUpgrade() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("feat064db").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("24").load().migrate();
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        db.update("UPDATE account SET name = '测试甲', name_key = '测试甲' WHERE id = 1");
        db.update("INSERT INTO account (id, name, name_key, created_at) VALUES (2, '测试乙', '测试乙', "
                + ts("2026-12-10T09:00") + ")");
        db.update("INSERT INTO cash_account (id, currency, created_at) VALUES (2, 'USD', " + ts("2026-12-10T09:00") + ")");
        transferIn(db, 2, 10, "480.00", "2026-12-10");
        deposit(db, 1, "20000.00", "2026-12-14T09:35");
        transferIn(db, 1, 100, "4800.00", "2026-12-14");
        db.update("INSERT INTO option_trade (id, account_id, symbol, expiration_date, strike, option_type, action, "
                + "contracts, multiplier, net_amount, traded_at, created_at, coverage_status) VALUES (1, 1, 'ZEXA', "
                + "DATE '2027-01-15', 55, 'CALL', 'STO', 1, 100, 149.35, " + ts("2026-12-14T10:00") + ", "
                + ts("2026-12-14T10:01") + ", 'CHECKED')");
        ledger(db, "OPTION_OPEN", 1, "149.35", "2026-12-14T10:00");
        deposit(db, 2, "5000.00", "2026-12-16T11:00");
        closeQuotes(db, "2026-12-14", "50.00", "1.45", "1.55");
        closeQuotes(db, "2026-12-15", "51.00", "1.75", "1.85");
        var optionRows = db.queryForList(CLOSE_ROWS);
        var priceRows = db.queryForList(CLOSE_PRICES);
        assertThat(optionRows).hasSize(2);

        CLOCK.set(Feat016QuoteSystemTestBase.ny("2026-12-16T12:00"));
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = MockMvcBuilders.webAppContextSetup((WebApplicationContext) c).build();
            JdbcTemplate after = c.getBean(JdbcTemplate.class);
            assertThat(after.queryForList(CLOSE_ROWS)).as("stored close quotes unchanged").isEqualTo(optionRows);
            assertThat(after.queryForList(CLOSE_PRICES)).isEqualTo(priceRows);
            assertThat(after.queryForObject("SELECT COUNT(*) FROM option_quote_close WHERE manual_mark IS NOT NULL "
                    + "OR manual_entered_at IS NOT NULL", Integer.class)).isZero();

            assertThat(lines(m, "1")).containsExactly(Feat064ValueHistorySystemTestBase.V14,
                    Feat064ValueHistorySystemTestBase.V15);
            assertThat(lines(m, "2")).containsExactly(
                    "2026-12-10 GAP null 0.00 null null 480.00 null [测试乙 当天没有收盘记录]",
                    "2026-12-11 GAP null 0.00 null null 480.00 null [测试乙 当天没有收盘记录]",
                    "2026-12-14 OK 500.00 0.00 500.00 0.00 480.00 20.00",
                    "2026-12-15 OK 510.00 0.00 510.00 0.00 480.00 30.00");
            JsonNode all = call(m, get("/api/account-value-history").header("X-Account-Id", "ALL"));
            assertThat(all.get("startDate").asText()).isEqualTo("2026-12-10");
            assertThat(all.get("firstValuedDate").asText()).isEqualTo("2026-12-14");
            assertThat(all.get("lastValuedDate").asText()).isEqualTo("2026-12-15");
            assertThat(all.get("summary").get("gapCount").asInt()).isEqualTo(2);

            // the upgraded database records the next close as well (manual values, no quote source needed)
            CLOCK.set(Feat016QuoteSystemTestBase.ny("2026-12-16T16:30"));
            call(m, put("/api/market-data/overrides/underlyings/ZEXA").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"price\":\"49.00\"}"));
            call(m, put("/api/market-data/overrides/options").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"symbol\":\"ZEXA\",\"expirationDate\":\"2027-01-15\",\"strike\":\"55\","
                            + "\"optionType\":\"CALL\",\"mark\":\"1.00\"}"));
            assertThat(lines(m, "1")).containsExactly(Feat064ValueHistorySystemTestBase.V14,
                    Feat064ValueHistorySystemTestBase.V15, Feat064ValueHistorySystemTestBase.V16);
        }
        try (Stream<Path> files = Files.list(dir)) {
            assertThat(files.map(p -> p.getFileName().toString()).filter(f -> f.contains("-backup-before-V")))
                    .as("Q60 backup before V25").hasSize(1);
        }
    }
}
