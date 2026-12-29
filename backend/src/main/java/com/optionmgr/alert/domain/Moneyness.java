package com.optionmgr.alert.domain;

import com.optionmgr.quote.domain.QuotePrices;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.OptionType;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * FEAT-065 rules 2, 3, 9: where the underlying stands relative to the strike. Status and {@code nearStrike} use the
 * exact values; only {@code percent} is rounded (HALF_UP, 2 decimals).
 *
 * @param difference absolute difference per share, or per contract for an adjusted contract
 */
public record Moneyness(Status status, BigDecimal difference, BigDecimal percent, Basis basis, boolean nearStrike) {

    public enum Status { ITM, ATM, OTM }

    public enum Basis { PER_SHARE, PER_CONTRACT }

    /** Q355: at most this percent out of the money is near the strike. */
    static final BigDecimal NEAR_PERCENT = BigDecimal.valueOf(5);

    private static final BigDecimal HUNDRED = BigDecimal.valueOf(100);

    /** @param adjusted null for an ordinary contract; unknown deliverable cash counts as 0 */
    public static Moneyness of(OptionPosition p, AdjustedContract adjusted, BigDecimal price) {
        BigDecimal strike = p.contract().strike();
        return adjusted == null ? of(p.contract().optionType(), price, strike, Basis.PER_SHARE)
                : of(p.contract().optionType(), adjusted.deliverablePerContract(price),
                        strike.multiply(BigDecimal.valueOf(p.multiplier())), Basis.PER_CONTRACT);
    }

    static Moneyness of(OptionType type, BigDecimal value, BigDecimal strikeValue, Basis basis) {
        BigDecimal d = type == OptionType.CALL ? value.subtract(strikeValue) : strikeValue.subtract(value);
        BigDecimal abs = d.abs();
        BigDecimal hundredfold = abs.multiply(HUNDRED);
        Status status = d.signum() > 0 ? Status.ITM : d.signum() == 0 ? Status.ATM : Status.OTM;
        return new Moneyness(status, QuotePrices.display(abs), hundredfold.divide(strikeValue, 2, RoundingMode.HALF_UP),
                basis, status != Status.ITM && hundredfold.compareTo(strikeValue.multiply(NEAR_PERCENT)) <= 0);
    }

    /** {@code 价内 2.00（4.00%）}, {@code 平值}, {@code 每张价外 32.00（6.40%）}. */
    public String label() {
        if (status == Status.ATM) {
            return "平值";
        }
        return (basis == Basis.PER_CONTRACT ? "每张" : "") + (status == Status.ITM ? "价内 " : "价外 ")
                + AlertAmounts.text(difference) + "（" + percent.toPlainString() + "%）";
    }
}
