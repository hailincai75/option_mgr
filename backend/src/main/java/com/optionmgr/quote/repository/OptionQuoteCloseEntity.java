package com.optionmgr.quote.repository;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.ClosePrice;
import com.optionmgr.quote.domain.OptionState;
import com.optionmgr.quote.domain.QuotePrices;
import com.optionmgr.trade.domain.ContractKey;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/** FEAT-016 Q142: the 16:20 close snapshot of one contract on one day (V16 option_quote_close); FEAT-064: and its manual mark. */
@Entity
@Table(name = "option_quote_close")
public class OptionQuoteCloseEntity extends OptionQuoteColumns {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "snapshot_date", nullable = false)
    private LocalDate snapshotDate;
    @Column(name = "captured_at", nullable = false)
    private Instant capturedAt;
    // FEAT-064 (V25): the manual mark in force for the day
    @Column(name = "manual_mark", precision = 19, scale = 6)
    private BigDecimal manualMark;
    @Column(name = "manual_entered_at")
    private Instant manualEnteredAt;

    protected OptionQuoteCloseEntity() {
    }

    public OptionQuoteCloseEntity(LocalDate date, ContractKey contract) {
        this.snapshotDate = date;
        setContract(contract);
    }

    /** The automatic quote (the manual mark is kept). */
    public void update(OptionState s, Instant at) {
        setQuote(s);
        capturedAt = at;
    }

    /** FEAT-064: the manual mark (null = none); the automatic quote is kept. */
    public void updateManual(BigDecimal mark, Instant enteredAt, Instant at) {
        manualMark = QuotePrices.forStorage(mark, 6);
        manualEnteredAt = mark == null ? null : enteredAt;
        if (capturedAt == null) {
            capturedAt = at;
        }
    }

    public ClosePrice toClosePrice() {
        return new ClosePrice(snapshotDate, manualMark,
                quoteTime == null ? null : QuotePrices.mark(source(), bid, ask, lastPrice, theo).value(),
                quoteTime == null ? null : MarketTime.toLocal(quoteTime).toLocalDate());
    }

    public BigDecimal getManualMark() {
        return manualMark;
    }

    public Instant getManualEnteredAt() {
        return manualEnteredAt;
    }

    public LocalDate getSnapshotDate() {
        return snapshotDate;
    }

    public Instant getCapturedAt() {
        return capturedAt;
    }
}
