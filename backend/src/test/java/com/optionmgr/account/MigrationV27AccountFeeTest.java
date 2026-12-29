package com.optionmgr.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * FEAT-067 V27 on a V26 file database (migrated only to V27, later ones have their own tests): no row changes (a withdrawal stays a withdrawal, acceptance
 * 10), and afterwards FEE can be stored but no other new type.
 */
class MigrationV27AccountFeeTest {

    static final String T = "TIMESTAMP WITH TIME ZONE '2026-11-16 15:00:00+00'";

    @TempDir
    Path dir;

    static String insert(String type) {
        return "INSERT INTO cash_transfer (account_id, type, amount, occurred_at, remark, created_at) VALUES (1, '"
                + type + "', 25.00, " + T + ", '合股手续费', " + T + ")";
    }

    /** Every table except the Flyway history, whole rows. */
    static Map<String, List<Map<String, Object>>> rows(JdbcTemplate db) {
        Map<String, List<Map<String, Object>>> out = new LinkedHashMap<>();
        for (String t : db.queryForList("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' "
                + "AND table_type = 'BASE TABLE' AND table_name <> 'flyway_schema_history' ORDER BY table_name",
                String.class)) {
            out.put(t, db.queryForList("SELECT * FROM " + t + " ORDER BY 1"));
        }
        return out;
    }

    @Test
    void v27_changesNoRow_andAllowsFee() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("optionmgr").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("26").load()
                .migrate();
        JdbcTemplate before = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        before.update(insert("DEPOSIT"));
        before.update(insert("WITHDRAWAL"));
        assertThatThrownBy(() -> before.update(insert("FEE"))).hasMessageContaining("ck_cash_transfer_type");
        for (String[] e : new String[][] {{"DEPOSIT", "1", "25"}, {"WITHDRAWAL", "2", "-25"}}) {
            before.update("INSERT INTO cash_ledger_entry (account_id, occurred_at, source_type, source_id, amount, "
                    + "frozen_change, created_at) VALUES (1, " + T + ", '" + e[0] + "', " + e[1] + ", " + e[2]
                    + ", 0, " + T + ")");
        }
        Map<String, List<Map<String, Object>>> rows = rows(before);
        assertThat(rows.get("cash_transfer")).hasSize(2);
        assertThat(rows.get("cash_ledger_entry")).hasSize(2);

        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("27").load()
                .migrate();
        JdbcTemplate after = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        assertThat(rows(after)).isEqualTo(rows);
        assertThat(after.update(insert("FEE"))).isEqualTo(1);
        assertThatThrownBy(() -> after.update(insert("INTEREST"))).hasMessageContaining("ck_cash_transfer_type");
    }
}
