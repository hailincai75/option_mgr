package com.optionmgr.trade.web;

import com.optionmgr.account.service.AccountService;
import com.optionmgr.account.web.AccountRef;
import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.Symbols;
import com.optionmgr.trade.service.AdjustedContractService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-062: adjusted contracts (stock split) - the deliverable cash per contract (docs/api/FEAT-062.md). */
@RestController
@RequestMapping("/api/adjusted-contracts")
public class AdjustedContractController {

    private final AdjustedContractService service;
    private final AccountService accounts;

    public AdjustedContractController(AdjustedContractService service, AccountService accounts) {
        this.service = service;
        this.accounts = accounts;
    }

    /**
     * {@code deliverableCashPerContract} must be present: absent = Java null (rejected), JSON null = {@code NullNode}
     * (clears the value). A value that is not a number is BAD_REQUEST (thrown while reading the body).
     */
    @DeliverableCashRequest.CashValid
    public record DeliverableCashRequest(
            @NotEmpty(message = "标的不能为空")
            @Size(max = Symbols.MAX_LENGTH, message = "标的最多 10 个字符")
            @Pattern(regexp = Symbols.NORMALIZED_PATTERN, message = "标的只能包含字母、数字和点")
            String symbol,

            @NotNull(message = "到期日不能为空")
            LocalDate expirationDate,

            @NotNull(message = "行权价不能为空")
            @Positive(message = "行权价必须大于 0")
            @Digits(integer = 100, fraction = 3, message = "行权价最多 3 位小数")
            @DecimalMax(value = "9999999.999", message = "行权价过大")
            BigDecimal strike,

            @NotNull(message = "请选择 Call 或 Put")
            OptionType optionType,

            JsonNode deliverableCashPerContract) {

        private static final BigDecimal MAX_CASH = new BigDecimal("9999999999999.99");

        public DeliverableCashRequest {
            symbol = Symbols.normalize(symbol);
            cash(deliverableCashPerContract); // not a number: unreadable body (BAD_REQUEST)
        }

        /** The value; null for JSON null (and for an absent field, which validation rejects). */
        public BigDecimal cash() {
            return cash(deliverableCashPerContract);
        }

        private static BigDecimal cash(JsonNode n) {
            if (n == null || n.isNull()) {
                return null;
            }
            if (n.isNumber()) {
                return n.decimalValue();
            }
            if (n.isTextual()) {
                try {
                    return new BigDecimal(n.textValue().strip());
                } catch (NumberFormatException e) {
                    throw new IllegalArgumentException("deliverableCashPerContract is not a number");
                }
            }
            throw new IllegalArgumentException("deliverableCashPerContract is not a number");
        }

        /** Present; when not null: &gt;= 0, at most 2 decimals, not too large. */
        @Target(ElementType.TYPE)
        @Retention(RetentionPolicy.RUNTIME)
        @Constraint(validatedBy = CashValid.Validator.class)
        public @interface CashValid {
            String message() default "请填写每张交割现金";

            Class<?>[] groups() default {};

            Class<? extends Payload>[] payload() default {};

            class Validator implements ConstraintValidator<CashValid, DeliverableCashRequest> {
                @Override
                public boolean isValid(DeliverableCashRequest r, ConstraintValidatorContext context) {
                    if (r == null) {
                        return true;
                    }
                    String problem = null;
                    BigDecimal v = r.cash();
                    if (r.deliverableCashPerContract() == null) {
                        problem = "请填写每张交割现金";
                    } else if (v != null && v.signum() < 0) {
                        problem = "每张交割现金不能为负数";
                    } else if (v != null && v.stripTrailingZeros().scale() > 2) {
                        problem = "每张交割现金最多 2 位小数";
                    } else if (v != null && v.compareTo(MAX_CASH) > 0) {
                        problem = "每张交割现金过大";
                    }
                    if (problem == null) {
                        return true;
                    }
                    context.disableDefaultConstraintViolation();
                    context.buildConstraintViolationWithTemplate(problem)
                            .addPropertyNode("deliverableCashPerContract").addConstraintViolation();
                    return false;
                }
            }
        }
    }

    public record AdjustedContractResponse(long id, long accountId, String accountName, String symbol,
                                           LocalDate expirationDate, String strike, OptionType optionType,
                                           String contractLabel, int multiplier, String originalContractLabel,
                                           long splitTradeId, String splitRatioLabel, LocalDate splitEffectiveDate,
                                           String deliverableSymbol, int deliverableSharesPerContract,
                                           BigDecimal deliverableCashPerContract, boolean deliverableCashPending,
                                           String adjustmentLabel, boolean hasAuditLog) {

        static AdjustedContractResponse of(String accountName, AdjustedContractService.AdjustedView v) {
            AdjustedContract a = v.contract();
            ContractKey c = a.contract();
            return new AdjustedContractResponse(a.id(), a.accountId(), accountName, c.symbol(), c.expirationDate(),
                    ContractKey.strikeText(c.strike()), c.optionType(), c.label(), a.multiplier(),
                    a.original().label(), a.splitTradeId(), a.splitRatio(),
                    MarketTime.toLocal(a.splitAt()).toLocalDate(), a.deliverableSymbol(),
                    a.deliverableSharesPerContract(), a.deliverableCashPerContract() == null ? null
                    : Money.of(a.deliverableCashPerContract()), a.cashPending(), a.adjustmentLabel(),
                    v.hasAuditLog());
        }
    }

    @PutMapping("/deliverable-cash")
    public AdjustedContractResponse updateDeliverableCash(AccountRef account,
                                                          @Valid @RequestBody DeliverableCashRequest req) {
        AdjustedContractService.AdjustedView v = service.updateDeliverableCash(account.id(),
                new ContractKey(req.symbol(), req.expirationDate(), req.strike(), req.optionType()),
                req.cash());
        return AdjustedContractResponse.of(accounts.get(account.id()).getName(), v);
    }
}
