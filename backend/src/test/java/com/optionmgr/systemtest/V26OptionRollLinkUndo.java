package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-024's {@code V26__option_roll_link.sql} to the V25 schema (used by the
 * migration system tests that re-run earlier migrations, before the V25 / V24 / V23 / V22 undo): drops the new table
 * and forgets V26 in the Flyway history. No existing table was changed by V26.
 */
final class V26OptionRollLinkUndo {

    private V26OptionRollLinkUndo() {
    }

    static final List<String> SQL = List.of(
            "DROP TABLE option_roll_link",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '26'");
}
