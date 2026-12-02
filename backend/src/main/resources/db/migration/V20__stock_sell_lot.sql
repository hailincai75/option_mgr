-- V20 (FEAT-054, Q296 A): the lots (and shares) every stock outflow takes - SELL, ASSIGN_SELL (call assignment),
-- EXERCISE_SELL (put exercise) - its stored selection. lot_mode is FIFO (matched when saved) or SPECIFIED (chosen by
-- the user); the same value on every row of one outflow. A lot may be taken partly by several outflows. Costs are not
-- stored (computed on read, Q69 / Q87). V21 fills it for existing outflows with their current FIFO match.
-- Both stock_trade foreign keys cascade on delete, so a bulk "DELETE FROM stock_trade" (test cleanup, e2e reset)
-- also clears the selections; the application itself deletes an outflow's rows first and never deletes a selected lot
-- (STOCK_LOTS_INVALID).
-- REAL-DATA MIGRATION: new table only; no existing table or row is changed.

CREATE TABLE stock_sell_lot (
    sell_trade_id BIGINT      NOT NULL,
    lot_trade_id  BIGINT      NOT NULL,
    account_id    BIGINT      NOT NULL,
    shares        INTEGER     NOT NULL,
    lot_mode      VARCHAR(10) NOT NULL,
    CONSTRAINT pk_stock_sell_lot PRIMARY KEY (sell_trade_id, lot_trade_id),
    CONSTRAINT ck_stock_sell_lot_shares CHECK (shares > 0 AND shares <= 10000000),
    CONSTRAINT ck_stock_sell_lot_mode CHECK (lot_mode IN ('FIFO', 'SPECIFIED')),
    CONSTRAINT fk_stock_sell_lot_sell FOREIGN KEY (sell_trade_id) REFERENCES stock_trade (id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_sell_lot_lot FOREIGN KEY (lot_trade_id) REFERENCES stock_trade (id) ON DELETE CASCADE,
    CONSTRAINT fk_stock_sell_lot_account FOREIGN KEY (account_id) REFERENCES account (id)
);
CREATE INDEX ix_stock_sell_lot_lot ON stock_sell_lot (lot_trade_id);
CREATE INDEX ix_stock_sell_lot_account ON stock_sell_lot (account_id);
