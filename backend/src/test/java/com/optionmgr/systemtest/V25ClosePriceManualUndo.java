package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-064's {@code V25__close_price_manual_values.sql} to the V24 schema (used by
 * the migration system tests that re-run earlier migrations, before the V24 / V23 / V22 undo): drops the manual value
 * columns of the two close tables with their CHECKs and forgets V25 in the Flyway history.
 */
final class V25ClosePriceManualUndo {

    private V25ClosePriceManualUndo() {
    }

    static final List<String> SQL = List.of(
            "ALTER TABLE underlying_quote_close DROP CONSTRAINT ck_underlying_quote_close_manual",
            "ALTER TABLE underlying_quote_close DROP COLUMN manual_price",
            "ALTER TABLE underlying_quote_close DROP COLUMN manual_entered_at",
            "ALTER TABLE option_quote_close DROP CONSTRAINT ck_option_quote_close_manual",
            "ALTER TABLE option_quote_close DROP COLUMN manual_mark",
            "ALTER TABLE option_quote_close DROP COLUMN manual_entered_at",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '25'");
}
