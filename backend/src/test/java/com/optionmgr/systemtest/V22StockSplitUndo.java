package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-028's {@code V22__stock_split.sql} to the V21 schema (used by the migration
 * system tests that re-run earlier migrations): removes SPLIT / FRACTION_CASH rows, the 4 new constraints and the 3
 * new columns, restores the V21 definitions of the 3 CHECK constraints, and forgets V22 in the Flyway history.
 */
final class V22StockSplitUndo {

    private V22StockSplitUndo() {
    }

    static final List<String> SQL = List.of(
            "DELETE FROM stock_trade WHERE type = 'FRACTION_CASH'",
            "DELETE FROM stock_trade WHERE type = 'SPLIT'",
            "ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_split_ref",
            "ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_split_ratio",
            "ALTER TABLE stock_trade DROP CONSTRAINT uq_stock_trade_split",
            "ALTER TABLE stock_trade DROP CONSTRAINT fk_stock_trade_split",
            "ALTER TABLE stock_trade DROP COLUMN split_trade_id",
            "ALTER TABLE stock_trade DROP COLUMN ratio_new",
            "ALTER TABLE stock_trade DROP COLUMN ratio_old",
            "ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_type",
            "ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_type CHECK (type IN ('BUY', 'SELL', 'TRANSFER_IN', "
                    + "'ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL'))",
            "ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_shares",
            "ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_shares CHECK (shares > 0 AND shares <= 10000000)",
            "ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_amount",
            "ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_amount CHECK (amount > 0)",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '22'");
}
