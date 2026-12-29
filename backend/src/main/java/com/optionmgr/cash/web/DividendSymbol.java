package com.optionmgr.cash.web;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonToken;
import com.fasterxml.jackson.databind.DeserializationContext;
import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import com.fasterxml.jackson.databind.deser.std.StdScalarDeserializer;
import com.optionmgr.cash.domain.TransferType;
import com.optionmgr.cash.web.CashDtos.CreateTransferRequest;
import com.optionmgr.trade.domain.Symbols;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.io.IOException;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * FEAT-068: the optional {@code symbol} of a cash transfer request. The field being absent (a Java null) differs from
 * JSON null / blank text (this object with a null value) because a PUT without the field keeps the stored symbol.
 *
 * @param value normalized (Q25), null when blank
 */
@Schema(type = "string", nullable = true, example = "ZEXA",
        description = "Only for DIVIDEND. PUT: absent = keep, null = clear.")
@JsonDeserialize(using = DividendSymbol.Deserializer.class)
public record DividendSymbol(String value) {

    public DividendSymbol {
        value = Symbols.normalize(value);
        value = value == null || value.isEmpty() ? null : value;
    }

    /** Text or null; anything else is 400 BAD_REQUEST naming the field. */
    static class Deserializer extends StdScalarDeserializer<DividendSymbol> {

        Deserializer() {
            super(DividendSymbol.class);
        }

        @Override
        public DividendSymbol deserialize(JsonParser p, DeserializationContext ctxt) throws IOException {
            if (!p.hasToken(JsonToken.VALUE_STRING)) {
                return (DividendSymbol) ctxt.handleUnexpectedToken(DividendSymbol.class, p);
            }
            return new DividendSymbol(p.getText());
        }

        @Override
        public DividendSymbol getNullValue(DeserializationContext ctxt) {
            return new DividendSymbol(null);
        }

        @Override
        public Object getAbsentValue(DeserializationContext ctxt) {
            return null;
        }
    }

    /**
     * Only a dividend may have a symbol, and it must be a valid one (class level, so it is reported together with the
     * errors of the other fields).
     */
    @Target(ElementType.TYPE)
    @Retention(RetentionPolicy.RUNTIME)
    @Constraint(validatedBy = Valid.Validator.class)
    public @interface Valid {
        String message() default "只有股息可以填标的";

        Class<?>[] groups() default {};

        Class<? extends Payload>[] payload() default {};

        class Validator implements ConstraintValidator<Valid, CreateTransferRequest> {
            @Override
            public boolean isValid(CreateTransferRequest r, ConstraintValidatorContext ctx) {
                String symbol = r == null || r.symbol() == null ? null : r.symbol().value();
                if (symbol == null) {
                    return true;
                }
                ctx.disableDefaultConstraintViolation();
                if (r.type() != null && r.type() != TransferType.DIVIDEND) {
                    return add(ctx, ctx.getDefaultConstraintMessageTemplate());
                }
                boolean valid = true;
                if (symbol.length() > Symbols.MAX_LENGTH) {
                    valid = add(ctx, "标的最多 10 个字符");
                }
                if (!symbol.matches(Symbols.NORMALIZED_PATTERN)) {
                    valid = add(ctx, "标的只能包含字母、数字和点");
                }
                return valid;
            }

            private static boolean add(ConstraintValidatorContext ctx, String message) {
                ctx.buildConstraintViolationWithTemplate(message).addPropertyNode("symbol").addConstraintViolation();
                return false;
            }
        }
    }
}
