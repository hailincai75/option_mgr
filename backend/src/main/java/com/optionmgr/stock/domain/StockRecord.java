package com.optionmgr.stock.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * One stock record of a symbol as seen by the replay.
 *
 * @param id        entry order (stock_trade.id); {@link #NOT_YET_ENTERED} for a record about to be stored
 * @param type      buy / sell / transfer-in / generated
 * @param tradedAt  when it happened (UTC); a transfer-in is at 00:00 New York of its date (Q86)
 * @param shares    positive whole shares
 * @param amount    positive amount, scale 2 (paid / received / total cost)
 * @param note      user note (carried for lot display), may be null
 * @param selection FEAT-054: lots an outflow takes (stored, or specified in a request); null = match FIFO at its
 *                  point of the replay (a new FIFO outflow). Always null for lots
 * @param mode      FEAT-054: the outflow's lot mode (FIFO unless specified); null for lots
 * @param split     FEAT-028: the ratio of a SPLIT (shares and amount 0); null otherwise
 */
public record StockRecord(long id, StockTradeType type, Instant tradedAt, int shares, BigDecimal amount,
                          String note, List<LotTake> selection, LotMode mode, StockSplitRatio split) {

    /**
     * Replay order (Q19): by time, then by entry order; FEAT-028 (Q316): a SPLIT comes after every other record at
     * its time, whatever the entry order.
     */
    public static final Comparator<StockRecord> REPLAY_ORDER =
            Comparator.comparing(StockRecord::tradedAt)
                    .thenComparingInt(r -> r.type() == StockTradeType.SPLIT ? 1 : 0)
                    .thenComparingLong(StockRecord::id);

    /** Id of a record that is not stored yet: it is entered last, so it sorts after existing ones at its time. */
    public static final long NOT_YET_ENTERED = Long.MAX_VALUE;

    public StockRecord {
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(tradedAt, "tradedAt");
        if (type == StockTradeType.FRACTION_CASH) {
            throw new IllegalArgumentException("fraction cash is not replayed");
        }
        if (type == StockTradeType.SPLIT) {
            Objects.requireNonNull(split, "split");
            shares = 0;
            amount = Money.ZERO;
        } else {
            split = null;
        }
        if (type != StockTradeType.SPLIT && shares <= 0) {
            throw new IllegalArgumentException("shares must be positive");
        }
        amount = Money.of(amount);
        if (type != StockTradeType.SPLIT && amount.signum() <= 0) {
            throw new IllegalArgumentException("amount must be positive");
        }
        if (type.isSale()) {
            mode = mode == null ? LotMode.FIFO : mode;
            selection = selection == null ? null : List.copyOf(selection);
        } else {
            mode = null;
            selection = null;
        }
    }

    public StockRecord(long id, StockTradeType type, Instant tradedAt, int shares, BigDecimal amount,
                       String note, List<LotTake> selection, LotMode mode) {
        this(id, type, tradedAt, shares, amount, note, selection, mode, null);
    }

    /** FEAT-028: a split at {@code tradedAt} (effective date 09:30 New York). */
    public static StockRecord split(long id, Instant tradedAt, StockSplitRatio ratio) {
        return new StockRecord(id, StockTradeType.SPLIT, tradedAt, 0, Money.ZERO, null, null, null, ratio);
    }

    /** A record matched FIFO (lots, or an outflow without a stored selection). */
    public StockRecord(long id, StockTradeType type, Instant tradedAt, int shares, BigDecimal amount, String note) {
        this(id, type, tradedAt, shares, amount, note, null, null);
    }

    public StockRecord withAmount(BigDecimal newAmount) {
        return new StockRecord(id, type, tradedAt, shares, newAmount, note, selection, mode, split);
    }

    public StockRecord withSelection(List<LotTake> newSelection, LotMode newMode) {
        return new StockRecord(id, type, tradedAt, shares, amount, note, newSelection, newMode, split);
    }
}
