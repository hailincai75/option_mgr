package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-067's {@code V27__account_fee.sql} to the V26 schema (used by the migration
 * system tests that re-run earlier migrations, before the V26 / V25 / … undo): narrows the CHECK of
 * {@code cash_transfer.type} again and forgets V27 in the Flyway history. V27 changed no data; the database must not
 * hold a FEE record.
 */
final class V27AccountFeeUndo {

    private V27AccountFeeUndo() {
    }

    static final List<String> SQL = List.of(
            "ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type",
            "ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type CHECK (type IN ('DEPOSIT', 'WITHDRAWAL'))",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '27'");
}
