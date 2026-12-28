-- V26 (FEAT-024): the user's decisions about roll links, one row per pair (closing trade, opening trade):
-- MANUAL = linked by the user; DISMISSED = link cancelled or "not a roll" (never linked automatically or suggested).
-- Automatic links are derived on read and not stored. Rows go with either trade (deleted by the application).
-- REAL-DATA MIGRATION: new table only; no existing table or row is changed.

CREATE TABLE option_roll_link (
    close_trade_id BIGINT      NOT NULL,
    open_trade_id  BIGINT      NOT NULL,
    account_id     BIGINT      NOT NULL,
    kind           VARCHAR(10) NOT NULL,
    created_at     TIMESTAMP(6) WITH TIME ZONE NOT NULL,
    CONSTRAINT pk_option_roll_link PRIMARY KEY (close_trade_id, open_trade_id),
    CONSTRAINT fk_option_roll_link_close FOREIGN KEY (close_trade_id) REFERENCES option_trade (id),
    CONSTRAINT fk_option_roll_link_open FOREIGN KEY (open_trade_id) REFERENCES option_trade (id),
    CONSTRAINT fk_option_roll_link_account FOREIGN KEY (account_id) REFERENCES account (id),
    CONSTRAINT ck_option_roll_link_kind CHECK (kind IN ('MANUAL', 'DISMISSED')),
    CONSTRAINT ck_option_roll_link_pair CHECK (close_trade_id <> open_trade_id)
);
CREATE INDEX ix_option_roll_link_account ON option_roll_link (account_id);
CREATE INDEX ix_option_roll_link_open ON option_roll_link (open_trade_id);
