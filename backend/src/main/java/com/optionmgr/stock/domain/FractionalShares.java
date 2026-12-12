package com.optionmgr.stock.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * FEAT-028 rule 3: an exact fraction of one share, {@code numerator / denominator} with 0 &lt; numerator &lt;
 * denominator (the denominator is the split's ratioOld). Shown with 4 decimals HALF_UP; computed exactly.
 */
public record FractionalShares(long numerator, long denominator) {

    public static final int DISPLAY_SCALE = 4;

    public FractionalShares {
        if (numerator <= 0 || denominator <= 0 || numerator >= denominator) {
            throw new IllegalArgumentException("not a fraction of a share: " + numerator + "/" + denominator);
        }
    }

    /** 4 decimals HALF_UP, e.g. 0.5000, 0.3333. */
    public BigDecimal display() {
        return BigDecimal.valueOf(numerator).divide(BigDecimal.valueOf(denominator), DISPLAY_SCALE,
                RoundingMode.HALF_UP);
    }

    /** {@code amount / this}, exactly then HALF_UP to 4 decimals (display only, Q88). */
    public BigDecimal perShare(BigDecimal amount) {
        return amount.multiply(BigDecimal.valueOf(denominator)).divide(BigDecimal.valueOf(numerator),
                StockPosition.PER_SHARE_SCALE, StockPosition.PER_SHARE_ROUNDING);
    }
}
