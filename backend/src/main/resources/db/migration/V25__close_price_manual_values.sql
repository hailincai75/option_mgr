-- V25 (FEAT-064): the daily close records also keep the manual value in force for that trading day (rule 5, Q343, Q349).
-- REAL-DATA MIGRATION: columns only; no existing row changes (new columns NULL, Q344: stored close quotes stay usable).
-- A row may now hold only a manual value (index options, adjusted contracts, contracts never quoted).

ALTER TABLE underlying_quote_close ADD COLUMN manual_price DECIMAL(19, 6);
ALTER TABLE underlying_quote_close ADD COLUMN manual_entered_at TIMESTAMP(6) WITH TIME ZONE;
ALTER TABLE underlying_quote_close ADD CONSTRAINT ck_underlying_quote_close_manual
    CHECK ((manual_price IS NULL) = (manual_entered_at IS NULL));

ALTER TABLE option_quote_close ADD COLUMN manual_mark DECIMAL(19, 6);
ALTER TABLE option_quote_close ADD COLUMN manual_entered_at TIMESTAMP(6) WITH TIME ZONE;
ALTER TABLE option_quote_close ADD CONSTRAINT ck_option_quote_close_manual
    CHECK ((manual_mark IS NULL) = (manual_entered_at IS NULL));
