package com.optionmgr.trade.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.util.Objects;

/**
 * FEAT-062: an option contract adjusted by a stock split / reverse split (Q334): the old contract's expiration,
 * strike, type and multiplier under a new symbol, delivering {@code deliverableSharesPerContract} shares of
 * {@code deliverableSymbol} plus {@code deliverableCashPerContract} (null = not known yet) per contract.
 *
 * @param id            stored id
 * @param splitTradeId  the stock split record it belongs to
 * @param splitAt       the split point (effective date 09:30 New York)
 * @param splitRatio    "合股 8 : 1" / "拆股 1 : 2"
 * @param original      the old contract (symbol = the split symbol)
 * @param newSymbol     the adjusted contract's symbol
 */
public record AdjustedContract(long id, long accountId, long splitTradeId, Instant splitAt, String splitRatio,
                               ContractKey original, String newSymbol, int multiplier, String deliverableSymbol,
                               int deliverableSharesPerContract, BigDecimal deliverableCashPerContract) {

    public AdjustedContract {
        Objects.requireNonNull(original, "original");
        Objects.requireNonNull(newSymbol, "newSymbol");
        Objects.requireNonNull(deliverableSymbol, "deliverableSymbol");
        if (deliverableSharesPerContract < 0) {
            throw new IllegalArgumentException("deliverable shares must not be negative");
        }
    }

    /** ⌊multiplier × ratioNew ÷ ratioOld⌋ (8 : 1 → 12, 1 : 2 → 200, 1000 : 1 → 0 for multiplier 100). */
    public static int deliverableShares(int multiplier, int ratioOld, int ratioNew) {
        return (int) ((long) multiplier * ratioNew / ratioOld);
    }

    /** The adjusted contract's key. */
    public ContractKey contract() {
        return original.withSymbol(newSymbol);
    }

    public boolean cashPending() {
        return deliverableCashPerContract == null;
    }

    /** Page label: "调整后（每张 12 股 + 现金 22.50）", see docs/api/FEAT-062.md 显示格式. */
    public String adjustmentLabel() {
        return adjustmentLabel(deliverableSharesPerContract, deliverableCashPerContract);
    }

    public static String adjustmentLabel(int shares, BigDecimal cash) {
        String cashPart = cash == null ? "现金" : cash.signum() == 0 ? null : "现金 " + Money.of(cash).toPlainString();
        String body;
        if (shares == 0) {
            body = "每张" + (cashPart == null ? "现金 0.00" : cashPart);
        } else {
            body = "每张 " + shares + " 股" + (cashPart == null ? "" : " + " + cashPart);
        }
        return "调整后（" + body + "）";
    }

    /** Exact worth of what one contract delivers at price {@code price}: S·P + C (cash null counts as 0). */
    public BigDecimal deliverablePerContract(BigDecimal price) {
        return price.multiply(BigDecimal.valueOf(deliverableSharesPerContract))
                .add(deliverableCashPerContract == null ? BigDecimal.ZERO : deliverableCashPerContract);
    }

    /**
     * Rule 7: exact value of one contract's deliverable at price {@code price} (cash null counts as 0):
     * call max(0, S·P + C − K·M), put max(0, K·M − S·P − C).
     */
    public BigDecimal valuePerContract(BigDecimal price) {
        BigDecimal deliverable = deliverablePerContract(price);
        BigDecimal strikeValue = original.strike().multiply(BigDecimal.valueOf(multiplier));
        BigDecimal v = original.optionType() == OptionType.CALL ? deliverable.subtract(strikeValue)
                : strikeValue.subtract(deliverable);
        return v.signum() < 0 ? BigDecimal.ZERO : v;
    }

    /** Display value per contract: HALF_UP to the cent. */
    public static BigDecimal displayValue(BigDecimal exact) {
        return exact.setScale(Money.SCALE, RoundingMode.HALF_UP);
    }
}
