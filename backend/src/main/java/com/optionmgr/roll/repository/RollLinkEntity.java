package com.optionmgr.roll.repository;

import com.optionmgr.roll.domain.RollPair;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.io.Serializable;
import java.time.Instant;
import java.util.Objects;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** FEAT-024: the user's decision about one (close, open) pair. Automatic links are never stored. */
@Entity
@IdClass(RollLinkEntity.Key.class)
@Table(name = "option_roll_link")
public class RollLinkEntity {

    public enum Kind {
        /** Linked by the user. */
        MANUAL,
        /** Link cancelled or "not a roll": neither linked automatically nor suggested. */
        DISMISSED
    }

    @Id
    @Column(name = "close_trade_id", nullable = false)
    private Long closeTradeId;

    @Id
    @Column(name = "open_trade_id", nullable = false)
    private Long openTradeId;

    @Column(name = "account_id", nullable = false)
    private Long accountId;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(nullable = false, length = 10)
    private Kind kind;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected RollLinkEntity() {
    }

    public RollLinkEntity(long accountId, RollPair pair, Kind kind, Instant createdAt) {
        this.accountId = accountId;
        this.closeTradeId = pair.closeId();
        this.openTradeId = pair.openId();
        this.kind = kind;
        this.createdAt = createdAt;
    }

    public void change(Kind newKind, Instant at) {
        this.kind = newKind;
        this.createdAt = at;
    }

    public RollPair pair() {
        return new RollPair(closeTradeId, openTradeId);
    }

    public Kind getKind() {
        return kind;
    }

    /** Composite primary key (close_trade_id, open_trade_id). */
    public static class Key implements Serializable {
        private Long closeTradeId;
        private Long openTradeId;

        public Key() {
        }

        public Key(RollPair pair) {
            this.closeTradeId = pair.closeId();
            this.openTradeId = pair.openId();
        }

        @Override
        public boolean equals(Object o) {
            return o instanceof Key k && Objects.equals(closeTradeId, k.closeTradeId)
                    && Objects.equals(openTradeId, k.openTradeId);
        }

        @Override
        public int hashCode() {
            return Objects.hash(closeTradeId, openTradeId);
        }
    }
}
