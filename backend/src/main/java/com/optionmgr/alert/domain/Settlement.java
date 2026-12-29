package com.optionmgr.alert.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * FEAT-065 rule 8: cash and shares of the whole position when a short is assigned / a long is exercised.
 *
 * @param cashToPay strike x multiplier x contracts when shares are bought; null when they are delivered
 */
public record Settlement(Type type, Side stockSide, BigDecimal cashToPay, long shares, String label, String note) {

    public enum Type { ASSIGNMENT, EXERCISE }

    public enum Side { BUY, DELIVER }

    public static Settlement of(OptionPosition p, AdjustedContract adjusted, Moneyness moneyness) {
        boolean isShort = p.direction() == PositionDirection.SHORT;
        boolean buy = isShort == (p.contract().optionType() == OptionType.PUT);
        long shares = (long) p.contracts()
                * (adjusted == null ? p.multiplier() : adjusted.deliverableSharesPerContract());
        BigDecimal cash = !buy ? null : p.contract().strike().multiply(BigDecimal.valueOf(p.multiplier()))
                .multiply(BigDecimal.valueOf(p.contracts())).setScale(Money.SCALE, RoundingMode.HALF_UP);
        String label = (isShort ? "若被指派：" : "若行权：")
                + (buy ? "付 " + Money.display(cash) + "，买入 " : "交出 ") + shares + " 股";
        boolean autoExercise = !isShort && moneyness != null && moneyness.status() == Moneyness.Status.ITM;
        return new Settlement(isShort ? Type.ASSIGNMENT : Type.EXERCISE, buy ? Side.BUY : Side.DELIVER, cash, shares,
                label, autoExercise ? "到期时价内通常会被自动行权" : null);
    }
}
