package com.optionmgr.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * FEAT-064 V25 on a V24 file database with stored FEAT-016 close quotes (acceptance 9, Q344): the backup is taken first,
 * no stored value changes, and the days before the upgrade are valued from them. Fictional ticker.
 */
class MigrationV25ClosePricesTest {

    static final String U = "SELECT snapshot_date, symbol, price, bid, ask, prev_close, price_source, quote_time, "
            + "captured_at FROM underlying_quote_close ORDER BY snapshot_date";

    @TempDir
    Path dir;

    @Test
    void v25_keepsStoredCloseQuotes_andTheyGiveTheHistory() throws Exception {
        // the test application runs at 2026-11-20 10:00 New York (FixedClock)
        String url = "jdbc:h2:file:" + dir.resolve("optionmgr").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("24").load()
                .migrate();
        JdbcTemplate before = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        before.update("INSERT INTO stock_trade (account_id, type, symbol, shares, amount, traded_at, created_at) VALUES "
                + "(1, 'TRANSFER_IN', 'ZEXA', 100, 4800.00, TIMESTAMP WITH TIME ZONE '2026-11-16 05:00:00+00', "
                + "TIMESTAMP WITH TIME ZONE '2026-11-16 05:00:00+00')");
        for (String[] r : new String[][] {{"2026-11-17", "50.00"}, {"2026-11-18", "51.00"}}) {
            before.update("INSERT INTO underlying_quote_close (snapshot_date, symbol, price, price_source, quote_time, "
                    + "captured_at) VALUES (DATE '" + r[0] + "', 'ZEXA', " + r[1] + ", 'YAHOO', TIMESTAMP WITH TIME ZONE '"
                    + r[0] + " 21:00:00+00', TIMESTAMP WITH TIME ZONE '" + r[0] + " 21:20:00+00')");
        }
        List<Map<String, Object>> rows = before.queryForList(U);

        try (ConfigurableApplicationContext c = MigrationV18CloseLotsTest.start(url)) {
            JdbcTemplate after = c.getBean(JdbcTemplate.class);
            assertThat(after.queryForList(U)).isEqualTo(rows);
            assertThat(after.queryForObject("SELECT COUNT(*) FROM underlying_quote_close WHERE manual_price IS NULL "
                    + "AND manual_entered_at IS NULL", Integer.class)).isEqualTo(2);
            for (String t : List.of("underlying_quote_close SET manual_price = 1",
                    "option_quote_close SET manual_mark = 1")) {
                if (t.startsWith("underlying")) {
                    assertThatThrownBy(() -> after.update("UPDATE " + t)).hasMessageContaining("quote_close_manual");
                } else {
                    assertThat(after.update("UPDATE " + t)).isZero();
                }
            }
            MockMvc mvc = MockMvcBuilders.webAppContextSetup((WebApplicationContext) c).build();
            JsonNode h = c.getBean(ObjectMapper.class).readTree(mvc.perform(MockMvcRequestBuilders
                    .get("/api/account-value-history").header("X-Account-Id", "1")).andReturn().getResponse()
                    .getContentAsString(StandardCharsets.UTF_8));
            assertThat(h.get("points")).extracting(p -> p.get("date").asText() + " " + p.get("status").asText() + " "
                    + p.get("cumulativePnl").asText()).containsExactly("2026-11-16 GAP null", "2026-11-17 OK 200.00",
                    "2026-11-18 OK 300.00", "2026-11-19 GAP null");
        }
        try (Stream<Path> files = Files.list(dir)) {
            assertThat(files.map(p -> p.getFileName().toString()).filter(n -> n.contains("-backup-before-V"))).hasSize(1);
        }
    }
}
