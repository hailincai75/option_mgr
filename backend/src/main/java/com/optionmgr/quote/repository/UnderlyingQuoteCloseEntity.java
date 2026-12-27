package com.optionmgr.quote.repository;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.ClosePrice;
import com.optionmgr.quote.domain.QuotePrices;
import com.optionmgr.quote.domain.UnderlyingState;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/** FEAT-016 Q142: the 16:20 close snapshot of one underlying on one day (V16 underlying_quote_close); FEAT-064: and its manual price. */
@Entity
@Table(name = "underlying_quote_close")
public class UnderlyingQuoteCloseEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "snapshot_date", nullable = false)
    private LocalDate snapshotDate;
    @Column(nullable = false, length = 20)
    private String symbol;
    @Column(precision = 19, scale = 6)
    private BigDecimal price;
    @Column(precision = 19, scale = 6)
    private BigDecimal bid;
    @Column(precision = 19, scale = 6)
    private BigDecimal ask;
    @Column(name = "prev_close", precision = 19, scale = 6)
    private BigDecimal prevClose;
    @Column(name = "price_source", length = 10)
    private String priceSource;
    @Column(name = "quote_time")
    private Instant quoteTime;
    @Column(name = "captured_at", nullable = false)
    private Instant capturedAt;
    // FEAT-064 (V25): the manual price in force for the day
    @Column(name = "manual_price", precision = 19, scale = 6)
    private BigDecimal manualPrice;
    @Column(name = "manual_entered_at")
    private Instant manualEnteredAt;

    protected UnderlyingQuoteCloseEntity() {
    }

    public UnderlyingQuoteCloseEntity(LocalDate date, String symbol) {
        this.snapshotDate = date;
        this.symbol = symbol;
    }

    /** The automatic quote (the manual price is kept). */
    public void update(UnderlyingState s, Instant at) {
        price = QuotePrices.forStorage(s.price(), 6);
        bid = QuotePrices.forStorage(s.bid(), 6);
        ask = QuotePrices.forStorage(s.ask(), 6);
        prevClose = QuotePrices.forStorage(s.prevClose(), 6);
        priceSource = s.source() == null ? null : s.source().name();
        quoteTime = s.quoteTime();
        capturedAt = at;
    }

    /** FEAT-064: the manual price (null = none); the automatic quote is kept. */
    public void updateManual(BigDecimal price, Instant enteredAt, Instant at) {
        manualPrice = QuotePrices.forStorage(price, 6);
        manualEnteredAt = price == null ? null : enteredAt;
        if (capturedAt == null) {
            capturedAt = at;
        }
    }

    public ClosePrice toClosePrice() {
        return new ClosePrice(snapshotDate, manualPrice, price,
                quoteTime == null ? null : MarketTime.toLocal(quoteTime).toLocalDate());
    }

    public BigDecimal getManualPrice() {
        return manualPrice;
    }

    public Instant getManualEnteredAt() {
        return manualEnteredAt;
    }

    public LocalDate getSnapshotDate() {
        return snapshotDate;
    }

    public String getSymbol() {
        return symbol;
    }

    public BigDecimal getPrice() {
        return price;
    }

    public BigDecimal getBid() {
        return bid;
    }

    public BigDecimal getAsk() {
        return ask;
    }

    public BigDecimal getPrevClose() {
        return prevClose;
    }

    public String getPriceSource() {
        return priceSource;
    }

    public Instant getQuoteTime() {
        return quoteTime;
    }

    public Instant getCapturedAt() {
        return capturedAt;
    }
}
