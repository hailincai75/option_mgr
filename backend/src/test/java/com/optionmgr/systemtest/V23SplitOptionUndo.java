package com.optionmgr.systemtest;

import java.util.List;

/**
 * SQL that takes a database back from FEAT-062's {@code V23__split_option_adjustment.sql} to the V22 schema (used by
 * the migration system tests that re-run earlier migrations, before {@link V22StockSplitUndo}): removes SPLIT_REMOVE /
 * SPLIT_OPEN rows and ADJUSTED_CONTRACT audit rows, drops option_contract_adjustment, the 4 new option_trade columns
 * with their index / key / 2 new CHECKs, restores the V11 / V12 definitions of the 3 rebuilt option_trade CHECKs, the
 * VARCHAR(3) action column and the V8 audit object types, and forgets V23 in the Flyway history.
 */
final class V23SplitOptionUndo {

    private V23SplitOptionUndo() {
    }

    static final List<String> SQL = List.of(
            "DELETE FROM option_trade WHERE action = 'SPLIT_OPEN'",
            "DELETE FROM option_trade WHERE action = 'SPLIT_REMOVE'",
            "DELETE FROM audit_record WHERE object_type = 'ADJUSTED_CONTRACT'",
            "DROP TABLE option_contract_adjustment",
            "ALTER TABLE option_trade DROP CONSTRAINT ck_option_trade_carried",
            "ALTER TABLE option_trade DROP CONSTRAINT ck_option_trade_split",
            "ALTER TABLE option_trade DROP CONSTRAINT fk_option_trade_carried",
            "DROP INDEX ix_option_trade_split",
            "ALTER TABLE option_trade DROP CONSTRAINT ck_option_trade_coverage",
            "ALTER TABLE option_trade ADD CONSTRAINT ck_option_trade_coverage "
                    + "CHECK ((action = 'STO' AND option_type = 'CALL' AND coverage_status IN ('CHECKED', 'LEGACY')) "
                    + "OR ((action <> 'STO' OR option_type <> 'CALL') AND coverage_status IS NULL))",
            "ALTER TABLE option_trade DROP COLUMN carried_opened_at",
            "ALTER TABLE option_trade DROP COLUMN carried_from_trade_id",
            "ALTER TABLE option_trade DROP COLUMN split_direction",
            "ALTER TABLE option_trade DROP COLUMN split_trade_id",
            "ALTER TABLE option_trade DROP CONSTRAINT ck_option_trade_net",
            "ALTER TABLE option_trade ADD CONSTRAINT ck_option_trade_net "
                    + "CHECK ((action NOT IN ('EXP', 'ASG', 'EXR') AND net_amount > 0) "
                    + "OR (action IN ('EXP', 'ASG', 'EXR') AND net_amount = 0))",
            "ALTER TABLE option_trade DROP CONSTRAINT ck_option_trade_action",
            "ALTER TABLE option_trade ALTER COLUMN action SET DATA TYPE VARCHAR(3)",
            "ALTER TABLE option_trade ADD CONSTRAINT ck_option_trade_action "
                    + "CHECK (action IN ('BTO', 'STO', 'BTC', 'STC', 'EXP', 'ASG', 'EXR'))",
            "ALTER TABLE audit_record DROP CONSTRAINT ck_audit_object_type",
            "ALTER TABLE audit_record ADD CONSTRAINT ck_audit_object_type "
                    + "CHECK (object_type IN ('OPTION_TRADE', 'CASH_TRANSFER', 'ACCOUNT', 'STOCK_TRADE'))",
            "DELETE FROM \"flyway_schema_history\" WHERE version = '23'");
}
