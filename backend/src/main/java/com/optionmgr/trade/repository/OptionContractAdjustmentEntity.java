package com.optionmgr.trade.repository;

import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * FEAT-062: an adjusted contract created by a stock split (one per affected position). Only the deliverable cash and
 * the audit flag change after creation; the row is deleted with its split.
 */
@Entity
@Table(name = "option_contract_adjustment")
public class OptionContractAdjustmentEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "account_id", nullable = false)
    private Long accountId;

    @Column(name = "split_trade_id", nullable = false)
    private Long splitTradeId;

    @Column(nullable = false, length = 10)
    private String symbol;

    @Column(name = "expiration_date", nullable = false)
    private LocalDate expirationDate;

    @Column(nullable = false, precision = 10, scale = 3)
    private BigDecimal strike;

    @Enumerated(EnumType.STRING)
    @JdbcTypeCode(SqlTypes.VARCHAR)
    @Column(name = "option_type", nullable = false, length = 4)
    private OptionType optionType;

    @Column(name = "new_symbol", nullable = false, length = 10)
    private String newSymbol;

    @Column(nullable = false)
    private int multiplier;

    @Column(name = "deliverable_symbol", nullable = false, length = 10)
    private String deliverableSymbol;

    @Column(name = "deliverable_shares_per_contract", nullable = false)
    private int deliverableSharesPerContract;

    @Column(name = "deliverable_cash_per_contract", precision = 19, scale = 2)
    private BigDecimal deliverableCashPerContract;

    @Column(name = "has_audit_log", nullable = false)
    private boolean hasAuditLog;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected OptionContractAdjustmentEntity() {
    }

    public OptionContractAdjustmentEntity(long accountId, long splitTradeId, ContractKey original, String newSymbol,
                                          int multiplier, String deliverableSymbol, int deliverableSharesPerContract,
                                          Instant createdAt) {
        this.accountId = accountId;
        this.splitTradeId = splitTradeId;
        this.symbol = original.symbol();
        this.expirationDate = original.expirationDate();
        this.strike = original.strike();
        this.optionType = original.optionType();
        this.newSymbol = newSymbol;
        this.multiplier = multiplier;
        this.deliverableSymbol = deliverableSymbol;
        this.deliverableSharesPerContract = deliverableSharesPerContract;
        this.createdAt = createdAt;
    }

    public void changeDeliverableCash(BigDecimal cash) {
        this.deliverableCashPerContract = cash;
    }

    public void markAudited() {
        this.hasAuditLog = true;
    }

    public ContractKey original() {
        return new ContractKey(symbol, expirationDate, strike, optionType);
    }

    public ContractKey contract() {
        return new ContractKey(newSymbol, expirationDate, strike, optionType);
    }

    public Long getId() {
        return id;
    }

    public long getAccountId() {
        return accountId;
    }

    public long getSplitTradeId() {
        return splitTradeId;
    }

    public String getNewSymbol() {
        return newSymbol;
    }

    public int getMultiplier() {
        return multiplier;
    }

    public String getDeliverableSymbol() {
        return deliverableSymbol;
    }

    public int getDeliverableSharesPerContract() {
        return deliverableSharesPerContract;
    }

    public BigDecimal getDeliverableCashPerContract() {
        return deliverableCashPerContract;
    }

    public boolean hasAuditLog() {
        return hasAuditLog;
    }
}
