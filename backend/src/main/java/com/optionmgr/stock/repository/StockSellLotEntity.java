package com.optionmgr.stock.repository;

import com.optionmgr.stock.domain.LotMode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.io.Serializable;
import java.util.Objects;
import org.hibernate.annotations.Immutable;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * FEAT-054 (Q296 A): shares one stock outflow (SELL / ASSIGN_SELL / EXERCISE_SELL) takes from one lot - its stored
 * selection. Every outflow has at least one row; lot_mode is the same on all rows of an outflow.
 */
@Entity
@Immutable
@IdClass(StockSellLotEntity.Key.class)
@Table(name = "stock_sell_lot")
public class StockSellLotEntity {

    @Id
    @Column(name = "sell_trade_id", nullable = false)
    private Long sellTradeId;

    @Id
    @Column(name = "lot_trade_id", nullable = false)
    private Long lotTradeId;

    @Column(name = "account_id", nullable = false)
    private Long accountId;

    @Column(nullable = false)
    private int shares;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "lot_mode", nullable = false, length = 10)
    private LotMode lotMode;

    protected StockSellLotEntity() {
    }

    public StockSellLotEntity(long sellTradeId, long lotTradeId, long accountId, int shares, LotMode lotMode) {
        this.sellTradeId = sellTradeId;
        this.lotTradeId = lotTradeId;
        this.accountId = accountId;
        this.shares = shares;
        this.lotMode = lotMode;
    }

    public Long getSellTradeId() {
        return sellTradeId;
    }

    public Long getLotTradeId() {
        return lotTradeId;
    }

    public Long getAccountId() {
        return accountId;
    }

    public int getShares() {
        return shares;
    }

    public LotMode getLotMode() {
        return lotMode;
    }

    /** Composite primary key (sell_trade_id, lot_trade_id). */
    public static class Key implements Serializable {
        private Long sellTradeId;
        private Long lotTradeId;

        public Key() {
        }

        public Key(Long sellTradeId, Long lotTradeId) {
            this.sellTradeId = sellTradeId;
            this.lotTradeId = lotTradeId;
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof Key k && Objects.equals(sellTradeId, k.sellTradeId)
                    && Objects.equals(lotTradeId, k.lotTradeId);
        }

        @Override
        public int hashCode() {
            return Objects.hash(sellTradeId, lotTradeId);
        }
    }
}
