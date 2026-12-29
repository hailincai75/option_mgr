package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-068's {@code V28__dividends_interest.sql} to the V27 schema (contract
 * docs/api/FEAT-068.md; used by the migration system tests that re-run earlier migrations, before the V27 / V26 / … undo):
 * drops {@code cash_transfer.symbol} with its CHECK, narrows the CHECK of {@code cash_transfer.type} again and forgets
 * V28 in the Flyway history. V28 changed no data; the database must not hold a DIVIDEND or INTEREST record.
 */
final class V28DividendsInterestUndo {

    private V28DividendsInterestUndo() {
    }

    static final List<String> SQL = List.of(
            "ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_symbol",
            "ALTER TABLE cash_transfer DROP COLUMN symbol",
            "ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type",
            "ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type "
                    + "CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE'))",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '28'");
}
