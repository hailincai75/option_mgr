package com.optionmgr.stock.web;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.optionmgr.stock.domain.LotTake;
import com.optionmgr.trade.web.LotSelection;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.math.BigDecimal;
import java.util.List;

/**
 * FEAT-054: field rules of {@code selectedLots} on a stock sell / call assignment / put exercise request (class level,
 * so that every error is reported on its own field): not allowed on an operation that buys shares, non-empty
 * (<code>请至少选择一个批次</code>), at most {@value #MAX_LOTS} items (<code>最多选择 1000 个批次</code>), each item present
 * (<code>批次不能为空</code>) with a positive {@code tradeId} (<code>批次必须是股票记录 id</code>) and whole
 * {@code shares} 1-10000000. With {@link #sharesRequiredWithoutLots()}, {@code shares} is required when no lots are
 * given (FIFO mode, <code>股数不能为空</code>).
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Constraint(validatedBy = StockLotSelection.Validator.class)
public @interface StockLotSelection {

    int MAX_LOTS = 1000;
    BigDecimal MAX_SHARES = BigDecimal.valueOf(10_000_000);

    String message() default "所选批次无效";

    boolean sharesRequiredWithoutLots() default false;

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    /** One selected lot: {@code tradeId} must be a JSON integer (else 400 BAD_REQUEST). */
    record LotRequest(@JsonDeserialize(using = LotSelection.StrictLongDeserializer.class) Long tradeId,
                      BigDecimal shares) {
    }

    /** A request carrying a stock lot selection. */
    interface Request {
        List<LotRequest> selectedLots();

        /** Shares of a stock request (null when not applicable). */
        default BigDecimal shares() {
            return null;
        }

        /** Non-null when this request may not carry lots (it buys shares): the message on {@code selectedLots}. */
        default String lotsNotAllowedMessage() {
            return null;
        }

        /** True when the request asks for specified lots (then {@code shares} may be omitted; the lots are checked by the service). */
        default boolean lotsSpecified() {
            return false;
        }

        /** The validated selection, null = FIFO. */
        default List<LotTake> lotTakes() {
            List<LotRequest> lots = selectedLots();
            return lots == null ? null
                    : lots.stream().map(l -> new LotTake(l.tradeId(), l.shares().intValueExact())).toList();
        }
    }

    class Validator implements ConstraintValidator<StockLotSelection, Request> {
        private boolean sharesRequired;

        @Override
        public void initialize(StockLotSelection a) {
            sharesRequired = a.sharesRequiredWithoutLots();
        }

        @Override
        public boolean isValid(Request r, ConstraintValidatorContext ctx) {
            if (r == null) {
                return true;
            }
            boolean valid = true;
            ctx.disableDefaultConstraintViolation();
            List<LotRequest> lots = r.selectedLots();
            if (lots != null) {
                String notAllowed = r.lotsNotAllowedMessage();
                if (notAllowed != null) {
                    valid = add(ctx, "selectedLots", notAllowed);
                } else if (lots.isEmpty()) {
                    valid = add(ctx, "selectedLots", "请至少选择一个批次");
                } else if (lots.size() > MAX_LOTS) {
                    valid = add(ctx, "selectedLots", "最多选择 1000 个批次");
                } else {
                    for (int i = 0; i < lots.size(); i++) {
                        LotRequest l = lots.get(i);
                        String at = "selectedLots[" + i + "]";
                        if (l == null) {
                            valid = add(ctx, at, "批次不能为空");
                            continue;
                        }
                        if (l.tradeId() == null || l.tradeId() <= 0) {
                            valid = add(ctx, at + ".tradeId", "批次必须是股票记录 id");
                        }
                        String sharesError = sharesError(l.shares());
                        if (sharesError != null) {
                            valid = add(ctx, at + ".shares", sharesError);
                        }
                    }
                }
            }
            if (sharesRequired && lots == null && r.shares() == null && !r.lotsSpecified()) {
                valid = add(ctx, "shares", "股数不能为空");
            }
            return valid;
        }

        private static String sharesError(BigDecimal shares) {
            if (shares == null) {
                return "扣除股数不能为空";
            }
            if (shares.signum() <= 0 || shares.stripTrailingZeros().scale() > 0) {
                return "扣除股数必须是正整数";
            }
            if (shares.compareTo(MAX_SHARES) > 0) {
                return "扣除股数过大";
            }
            return null;
        }

        private static boolean add(ConstraintValidatorContext ctx, String field, String message) {
            ctx.buildConstraintViolationWithTemplate(message).addPropertyNode(field).addConstraintViolation();
            return false;
        }
    }
}
