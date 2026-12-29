-- V27 (FEAT-067): cash_transfer.type may also be FEE, a fee the broker charged outside any trade.
-- cash_ledger_entry.source_type has no check, so nothing changes there.
-- REAL-DATA MIGRATION: only the check is widened; no row is changed (old withdrawals stay withdrawals).
ALTER TABLE cash_transfer DROP CONSTRAINT ck_cash_transfer_type;
ALTER TABLE cash_transfer ADD CONSTRAINT ck_cash_transfer_type
    CHECK (type IN ('DEPOSIT', 'WITHDRAWAL', 'FEE'));
