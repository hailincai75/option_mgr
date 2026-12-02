package db.migration;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import org.flywaydb.core.api.migration.BaseJavaMigration;
import org.flywaydb.core.api.migration.Context;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * V21 (FEAT-054, Q296 A): stores the lots and shares every existing stock outflow (SELL / ASSIGN_SELL /
 * EXERCISE_SELL) takes, as derived before FEAT-054 - FIFO in replay order {@code (traded_at, id)} per account and
 * symbol, a lot may be taken partly - with lot_mode 'FIFO'.
 *
 * <p>REAL-DATA MIGRATION: only inserts into {@code stock_sell_lot} (created by V20); no existing row of any table is
 * changed. Costs are still computed on read from the same lots and shares (Q69 / Q87), so every outflow keeps its sold
 * lots, sold cost and realized P&amp;L, and every position its lots.
 *
 * <p>The matcher is deliberately self-contained (it does not use the application's {@code StockReplay}). It fails -
 * the migration is rolled back and the application does not start; restore the Q60 backup
 * {@code <db>-backup-before-V21-...zip} - when an outflow takes more shares than held (Q15; should not occur).
 */
public class V21__Backfill_stock_sell_lots extends BaseJavaMigration {

    private static final Logger log = LoggerFactory.getLogger(V21__Backfill_stock_sell_lots.class);

    private static final Set<String> OUTFLOWS = Set.of("SELL", "ASSIGN_SELL", "EXERCISE_SELL");

    private static final class Lot {
        final long id;
        int remaining;

        Lot(long id, int remaining) {
            this.id = id;
            this.remaining = remaining;
        }
    }

    @Override
    public void migrate(Context context) throws Exception {
        Connection con = context.getConnection();
        List<long[]> rows = new ArrayList<>(); // sell id, lot id, account id, shares
        int outflows = 0;
        try (Statement st = con.createStatement(); ResultSet rs = st.executeQuery(
                "SELECT id, account_id, symbol, type, shares FROM stock_trade "
                        + "ORDER BY account_id, symbol, traded_at, id")) {
            String key = null;
            List<Lot> lots = new ArrayList<>();
            while (rs.next()) {
                long id = rs.getLong("id");
                long accountId = rs.getLong("account_id");
                String k = accountId + "|" + rs.getString("symbol");
                if (!Objects.equals(k, key)) {
                    key = k;
                    lots.clear();
                }
                int shares = rs.getInt("shares");
                if (!OUTFLOWS.contains(rs.getString("type"))) {
                    lots.add(new Lot(id, shares));
                    continue;
                }
                outflows++;
                int toTake = shares;
                while (toTake > 0 && !lots.isEmpty()) {
                    Lot l = lots.get(0);
                    int take = Math.min(toTake, l.remaining);
                    rows.add(new long[] {id, l.id, accountId, take});
                    l.remaining -= take;
                    toTake -= take;
                    if (l.remaining == 0) {
                        lots.remove(0);
                    }
                }
                if (toTake > 0) {
                    throw new IllegalStateException("V21: stock outflow #" + id + " (" + shares + " shares, " + k
                            + ") takes more shares than held (" + toTake + " missing)");
                }
            }
        }

        try (PreparedStatement ps = con.prepareStatement("INSERT INTO stock_sell_lot "
                + "(sell_trade_id, lot_trade_id, account_id, shares, lot_mode) VALUES (?, ?, ?, ?, 'FIFO')")) {
            for (long[] r : rows) {
                ps.setLong(1, r[0]);
                ps.setLong(2, r[1]);
                ps.setLong(3, r[2]);
                ps.setInt(4, (int) r[3]);
                ps.addBatch();
            }
            if (!rows.isEmpty()) {
                ps.executeBatch();
            }
        }
        log.warn("V21: stored the FIFO lots of {} existing stock outflows ({} rows)", outflows, rows.size());
    }
}
