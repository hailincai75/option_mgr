-- V28 (FEAT-068): cash_transfer.type may also be DIVIDEND or INTEREST, and a dividend may name its symbol.
-- cash_ledger_entry.source_type has no check, so nothing changes there.
-- REAL-DATA MIGRATION: the check is widened and a nullable column added; no row is changed (old deposits stay deposits).
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type;
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type
    CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE', 'DIVIDEND', 'INTEREST'));
ALTER TABLE cash_transfer ADD COLUMN symbol VARCHAR(10);
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_symbol
    CHECK (symbol IS NULL OR type = 'DIVIDEND');
