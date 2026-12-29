package com.optionmgr.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.cash.service.NonTradeItemService;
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

/**
 * FEAT-068 V28 on a V27 file database with every old kind of cash transfer, their ledger entries and an audit record:
 * the application backs it up, migrates it and starts; no old value changes (a deposit stays a deposit), the new column
 * is empty, and only dividends can have a symbol.
 */
class MigrationV28DividendsInterestTest {

    static final String T = "TIMESTAMP WITH TIME ZONE '2026-12-21 16:00:00+00'";

    @TempDir
    Path dir;

    static String insert(String type, String amount, String remark) {
        return "INSERT INTO cash_transfer (account_id, type, amount, occurred_at, remark, created_at, has_audit_log) "
                + "VALUES (1, '" + type + "', " + amount + ", " + T + ", '" + remark + "', " + T + ", TRUE)";
    }

    static String insertWithSymbol(String type, String symbol) {
        return "INSERT INTO cash_transfer (account_id, type, symbol, amount, occurred_at, created_at) VALUES (1, '"
                + type + "', " + symbol + ", 45.00, " + T + ", " + T + ")";
    }

    @Test
    void v28_changesNoOldValue_andAllowsDividendsAndInterest() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("optionmgr").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("27").load()
                .migrate();
        JdbcTemplate before = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        String[][] old = {{"DEPOSIT", "1000.00", "1000.00"}, {"DEPOSIT", "45.00", "45.00"},
                {"WITHDRAWAL", "10.00", "-10.00"}, {"FEE", "25.00", "-25.00"}};
        for (int i = 0; i < old.length; i++) {
            before.update(insert(old[i][0], old[i][1], "分红 " + i));
            before.update("INSERT INTO cash_ledger_entry (account_id, occurred_at, source_type, source_id, amount, "
                    + "frozen_change, remark, created_at) VALUES (1, " + T + ", '" + old[i][0] + "', " + (i + 1) + ", "
                    + old[i][2] + ", 0, '分红 " + i + "', " + T + ")");
        }
        before.update("INSERT INTO audit_record (account_id, operated_at, operation, object_type, object_id, summary, "
                + "before_json, after_json, changes_json, side_effects_json) VALUES (1, " + T
                + ", 'UPDATE', 'CASH_TRANSFER', 2, '入金 40.00', '{\"id\":2}', '{\"id\":2}', '[]', '[]')");
        assertThatThrownBy(() -> before.update(insert("DIVIDEND", "45.00", "x")))
                .hasMessageContaining("ck_cash_transfer_type");
        Map<String, List<Map<String, Object>>> rows = MigrationV27AccountFeeTest.rows(before);

        try (ConfigurableApplicationContext c = MigrationV18CloseLotsTest.start(url)) {
            JdbcTemplate after = c.getBean(JdbcTemplate.class);
            assertThat(after.queryForObject("SELECT COUNT(*) FROM \"flyway_schema_history\" WHERE version = '28' "
                    + "AND success", Integer.class)).isEqualTo(1);
            Map<String, List<Map<String, Object>>> now = MigrationV27AccountFeeTest.rows(after);
            assertThat(now.keySet()).isEqualTo(rows.keySet());
            assertThat(now.get("cash_transfer")).hasSize(4).allSatisfy(r -> {
                assertThat(r).containsKey("symbol");
                assertThat(r.remove("symbol")).isNull();
            });
            for (String t : List.of("account", "cash_account", "cash_transfer", "cash_ledger_entry", "audit_record",
                    "option_trade", "stock_trade")) {
                assertThat(now.get(t)).as(t).isEqualTo(rows.get(t));
            }
            assertThat(c.getBean(CashLedgerService.class).currentBalance(1).total()).hasToString("1010.00");
            assertThat(c.getBean(NonTradeItemService.class).items(List.of(1L)).totals(null, null))
                    .hasToString("Totals[dividends=null, interest=null, accountFees=-25.00]");

            assertThat(after.update(insertWithSymbol("DIVIDEND", "'ZEXA'"))).isEqualTo(1);
            assertThat(after.update(insertWithSymbol("DIVIDEND", "NULL"))).isEqualTo(1);
            assertThat(after.update(insertWithSymbol("INTEREST", "NULL"))).isEqualTo(1);
            for (String type : List.of("DEPOSIT", "WITHDRAWAL", "FEE", "INTEREST")) {
                assertThatThrownBy(() -> after.update(insertWithSymbol(type, "'ZEXA'"))).as(type)
                        .hasMessageContaining("ck_cash_transfer_symbol");
            }
            assertThatThrownBy(() -> after.update(insertWithSymbol("BONUS", "NULL")))
                    .hasMessageContaining("ck_cash_transfer_type");
        }
        try (Stream<Path> files = Files.list(dir)) {
            assertThat(files.map(p -> p.getFileName().toString())
                    .filter(n -> n.startsWith("optionmgr-backup-before-V28"))).hasSize(1);
        }
    }
}
