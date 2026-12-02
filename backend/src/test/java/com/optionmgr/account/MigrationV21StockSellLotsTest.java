package com.optionmgr.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.optionmgr.stock.domain.LotMode;
import com.optionmgr.stock.domain.LotSale;
import com.optionmgr.stock.domain.StockReplay;
import com.optionmgr.stock.domain.StockRecord;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.stock.service.StockPositionService;
import com.optionmgr.stock.service.StockSellLotStore;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * FEAT-054 rule 7 (Q296 A): V20 creates {@code stock_sell_lot}; V21 stores the FIFO lots every existing stock outflow
 * took before FEAT-054 (partial lots, several lots per outflow, per account and symbol, replay order (traded_at, id))
 * with lot_mode FIFO, and the application then reads the same sold lots and positions. A database whose outflow is
 * not covered makes V21 fail. QRTV / ZZQ are fictional.
 */
class MigrationV21StockSellLotsTest {

    @TempDir
    Path dir;

    private String fileUrl(String name) {
        return "jdbc:h2:file:" + dir.resolve(name).toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
    }

    private static void stock(JdbcTemplate db, long id, long account, String type, String symbol, int shares,
                              String amount, String at) {
        db.update("INSERT INTO stock_trade (id, account_id, type, symbol, shares, amount, traded_at, created_at) "
                + "VALUES (?, ?, ?, ?, ?, ?, TIMESTAMP WITH TIME ZONE '" + at + "+00', "
                + "TIMESTAMP WITH TIME ZONE '2026-11-01 00:00:00+00')", id, account, type, symbol, shares,
                new java.math.BigDecimal(amount));
    }

    private JdbcTemplate atV19(String url) {
        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").target("19").load()
                .migrate();
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        db.update("INSERT INTO account (id, name, name_key, created_at) VALUES (2, '乙', '乙', CURRENT_TIMESTAMP)");
        return db;
    }

    @Test
    void v21_storesTheFifoLotsOfEveryOutflow() {
        String url = fileUrl("optionmgr");
        JdbcTemplate db = atV19(url);
        // account 1 QRTV: lots 10 (100) and 11 (100, same instant as 12 but a lower id); sale 12 takes 10 + 11 part
        stock(db, 10, 1, "TRANSFER_IN", "QRTV", 100, "1000.00", "2026-11-02 05:00:00");
        stock(db, 13, 1, "SELL", "QRTV", 50, "700.00", "2026-11-06 15:00:00");
        stock(db, 11, 1, "BUY", "QRTV", 100, "1200.00", "2026-11-05 15:00:00");
        stock(db, 12, 1, "SELL", "QRTV", 130, "1700.00", "2026-11-05 15:00:00");
        // account 1 ZZQ and account 2 QRTV are separate
        stock(db, 20, 1, "BUY", "ZZQ", 10, "100.00", "2026-11-03 15:00:00");
        stock(db, 21, 2, "BUY", "QRTV", 40, "400.00", "2026-11-01 15:00:00");
        stock(db, 22, 2, "SELL", "QRTV", 40, "500.00", "2026-11-04 15:00:00");

        Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration").load().migrate();

        List<Map<String, Object>> rows = db.queryForList("SELECT sell_trade_id, lot_trade_id, account_id, shares, "
                + "lot_mode FROM stock_sell_lot ORDER BY sell_trade_id, lot_trade_id");
        assertThat(rows).extracting(r -> r.get("sell_trade_id") + "/" + r.get("lot_trade_id") + "/"
                + r.get("account_id") + "/" + r.get("shares") + "/" + r.get("lot_mode"))
                .containsExactly("12/10/1/100/FIFO", "12/11/1/30/FIFO", "13/11/1/50/FIFO", "22/21/2/40/FIFO");
        // stock rows themselves are not changed
        assertThat(db.queryForObject("SELECT COUNT(*) FROM stock_trade", Integer.class)).isEqualTo(7);

        try (ConfigurableApplicationContext c = MigrationV18CloseLotsTest.start(url)) {
            StockSellLotStore store = c.getBean(StockSellLotStore.class);
            StockTradeRepository trades = c.getBean(StockTradeRepository.class);
            List<StockRecord> records = store.records(trades.findByAccountIdOrderByTradedAtAscIdAsc(1L).stream()
                    .filter(t -> t.getSymbol().equals("QRTV")).toList());
            StockReplay.History stored = StockReplay.replay(records);
            List<StockRecord> plain = records.stream().map(r -> r.type() == StockTradeType.SELL
                    ? r.withSelection(null, LotMode.FIFO) : r).toList();
            StockReplay.History fifo = StockReplay.replay(plain);
            for (long id : new long[] {12, 13}) {
                var a = stored.step(id).orElseThrow().sale().orElseThrow();
                var b = fifo.step(id).orElseThrow().sale().orElseThrow();
                assertThat(a.mode()).isEqualTo(LotMode.FIFO);
                assertThat(a.lots()).extracting(LotSale::sourceId).isEqualTo(b.lots().stream()
                        .map(LotSale::sourceId).toList());
                assertThat(a.soldCost()).isEqualByComparingTo(b.soldCost());
                assertThat(a.realizedPnl()).isEqualByComparingTo(b.realizedPnl());
            }
            assertThat(stored.step(12).orElseThrow().sale().orElseThrow().soldCost()).isEqualByComparingTo("1360.00");
            assertThat(c.getBean(StockPositionService.class).currentPositions(1))
                    .extracting(p -> p.symbol() + " " + p.shares())
                    .containsExactly("QRTV 20", "ZZQ 10");
            assertThat(c.getBean(StockPositionService.class).currentPositions(2)).isEmpty();
        }
    }

    @Test
    void v21_failsWhenAnOutflowIsNotCovered() {
        String url = fileUrl("broken");
        JdbcTemplate db = atV19(url);
        stock(db, 10, 1, "BUY", "QRTV", 100, "1000.00", "2026-11-02 15:00:00");
        stock(db, 11, 1, "SELL", "QRTV", 150, "1700.00", "2026-11-05 15:00:00");
        assertThatThrownBy(() -> Flyway.configure().dataSource(url, "sa", "").locations("classpath:db/migration")
                .load().migrate()).hasStackTraceContaining("V21");
        assertThat(db.queryForObject("SELECT version FROM \"flyway_schema_history\" WHERE success "
                + "ORDER BY installed_rank DESC LIMIT 1",
                String.class)).isEqualTo("20");
    }
}
