-- FEAT-028 stock splits / reverse splits and the cash received for a pending fractional share.
-- A split is a stock_trade row of type SPLIT (shares 0, amount 0, traded_at = effective date 09:30 New York) with its
-- ratio; the cash for its fractional share is a stock_trade row of type FRACTION_CASH (shares 0, amount >= 0, traded_at
-- = received date 16:00 New York) pointing at the split, with a cash_ledger_entry of source_type
-- 'STOCK_FRACTION_CASH' (no constraint on source_type). Share counts, lot allocation and the fractional share's cost
-- are derived on read by the replay. Existing rows are not changed.
ALTER TABLE stock_trade ADD COLUMN ratio_old INTEGER;
ALTER TABLE stock_trade ADD COLUMN ratio_new INTEGER;
ALTER TABLE stock_trade ADD COLUMN split_trade_id BIGINT;

ALTER TABLE stock_trade ADD CONSTRAINT fk_stock_trade_split FOREIGN KEY (split_trade_id) REFERENCES stock_trade (id) ON DELETE CASCADE;
ALTER TABLE stock_trade ADD CONSTRAINT uq_stock_trade_split UNIQUE (split_trade_id);

ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_type;
ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_type
    CHECK (type IN ('BUY', 'SELL', 'TRANSFER_IN', 'ASSIGN_BUY', 'ASSIGN_SELL', 'EXERCISE_BUY', 'EXERCISE_SELL',
                    'SPLIT', 'FRACTION_CASH'));

ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_shares;
ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_shares
    CHECK ((type IN ('SPLIT', 'FRACTION_CASH') AND shares = 0)
        OR (type NOT IN ('SPLIT', 'FRACTION_CASH') AND shares > 0 AND shares <= 10000000));

ALTER TABLE stock_trade DROP CONSTRAINT ck_stock_trade_amount;
ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_amount
    CHECK ((type = 'SPLIT' AND amount = 0)
        OR (type = 'FRACTION_CASH' AND amount >= 0)
        OR (type NOT IN ('SPLIT', 'FRACTION_CASH') AND amount > 0));

ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_split_ratio
    CHECK ((type = 'SPLIT' AND ratio_old BETWEEN 1 AND 1000 AND ratio_new BETWEEN 1 AND 1000 AND ratio_old <> ratio_new)
        OR (type <> 'SPLIT' AND ratio_old IS NULL AND ratio_new IS NULL));

ALTER TABLE stock_trade ADD CONSTRAINT ck_stock_trade_split_ref
    CHECK ((type = 'FRACTION_CASH' AND split_trade_id IS NOT NULL)
        OR (type <> 'FRACTION_CASH' AND split_trade_id IS NULL));
