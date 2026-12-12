package com.optionmgr.stock.web;

import com.optionmgr.common.money.Money;
import com.optionmgr.stock.domain.FractionalShares;
import com.optionmgr.stock.domain.SplitAdjustment;
import com.optionmgr.stock.domain.SplitMessages;
import com.optionmgr.stock.domain.SplitOutcome;
import com.optionmgr.stock.domain.StockLot;
import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.domain.StockSplitRatio;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.SplitOption;
import com.optionmgr.trade.domain.Symbols;
import com.optionmgr.trade.service.SplitOptionService;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

/** Request/response bodies of the FEAT-028 stock-split API (see docs/api/FEAT-028.md). */
public final class StockSplitDtos {

    private StockSplitDtos() {
    }

    /** FEAT-062: one {@code optionAdjustments} item (old contract: request symbol + these fields). */
    public record OptionAdjustmentRequest(
            @NotNull(message = "到期日不能为空")
            LocalDate expirationDate,

            @NotNull(message = "行权价不能为空")
            @Positive(message = "行权价必须大于 0")
            @Digits(integer = 100, fraction = 3, message = "行权价最多 3 位小数")
            @DecimalMax(value = "9999999.999", message = "行权价过大")
            BigDecimal strike,

            @NotNull(message = "请选择 Call 或 Put")
            OptionType optionType,

            String newSymbol) {

        public OptionAdjustmentRequest {
            newSymbol = newSymbol == null ? null : newSymbol.trim().toUpperCase(java.util.Locale.ROOT);
        }

        /** The old contract; null while a field is missing. */
        ContractKey contract(String symbol) {
            return symbol == null || expirationDate == null || strike == null || optionType == null ? null
                    : new ContractKey(symbol, expirationDate, strike, optionType);
        }
    }

    /** Preview / save. The ratio is bound as BigDecimal so that 1.5 is rejected instead of truncated. */
    @SplitRequest.RatioDistinct
    @SplitRequest.AdjustmentsValid
    public record SplitRequest(
            @NotEmpty(message = "标的不能为空")
            @Size(max = Symbols.MAX_LENGTH, message = "标的最多 10 个字符")
            @Pattern(regexp = Symbols.NORMALIZED_PATTERN, message = "标的只能包含字母、数字和点")
            String symbol,

            @NotNull(message = SplitMessages.EFFECTIVE_DATE_REQUIRED)
            LocalDate effectiveDate,

            @NotNull(message = SplitMessages.RATIO_REQUIRED)
            @Digits(integer = 4, fraction = 0, message = SplitMessages.RATIO_INVALID)
            @DecimalMin(value = "1", message = SplitMessages.RATIO_INVALID)
            @DecimalMax(value = "1000", message = SplitMessages.RATIO_INVALID)
            BigDecimal ratioOld,

            @NotNull(message = SplitMessages.RATIO_REQUIRED)
            @Digits(integer = 4, fraction = 0, message = SplitMessages.RATIO_INVALID)
            @DecimalMin(value = "1", message = SplitMessages.RATIO_INVALID)
            @DecimalMax(value = "1000", message = SplitMessages.RATIO_INVALID)
            BigDecimal ratioNew,

            @Size(max = 500, message = "备注最多 500 个字符")
            String note,

            @Valid
            List<OptionAdjustmentRequest> optionAdjustments) {

        public SplitRequest {
            symbol = Symbols.normalize(symbol);
        }

        public SplitRequest(String symbol, LocalDate effectiveDate, BigDecimal ratioOld, BigDecimal ratioNew,
                            String note) {
            this(symbol, effectiveDate, ratioOld, ratioNew, note, null);
        }

        public StockSplitRatio ratio() {
            return new StockSplitRatio(ratioOld.intValueExact(), ratioNew.intValueExact());
        }

        /** FEAT-062: the validated items. */
        public List<SplitOptionService.Requested> requestedOptions() {
            if (optionAdjustments == null) {
                return List.of();
            }
            return optionAdjustments.stream().map(a -> new SplitOptionService.Requested(a.contract(symbol),
                    a.newSymbol())).toList();
        }

        /**
         * FEAT-062: newSymbol (required with the old contract in the message, format, length, not the split symbol),
         * one item per contract, at most 100 items.
         */
        @Target(ElementType.TYPE)
        @Retention(RetentionPolicy.RUNTIME)
        @Constraint(validatedBy = AdjustmentsValid.Validator.class)
        public @interface AdjustmentsValid {
            String message() default SplitMessages.ADJUSTMENTS_TOO_MANY;

            Class<?>[] groups() default {};

            Class<? extends Payload>[] payload() default {};

            class Validator implements ConstraintValidator<AdjustmentsValid, SplitRequest> {
                private static final int MAX_ITEMS = 100;

                @Override
                public boolean isValid(SplitRequest r, ConstraintValidatorContext context) {
                    if (r == null || r.optionAdjustments() == null) {
                        return true;
                    }
                    context.disableDefaultConstraintViolation();
                    boolean valid = true;
                    List<OptionAdjustmentRequest> items = r.optionAdjustments();
                    if (items.size() > MAX_ITEMS) {
                        context.buildConstraintViolationWithTemplate(SplitMessages.ADJUSTMENTS_TOO_MANY)
                                .addPropertyNode("optionAdjustments").addConstraintViolation();
                        return false;
                    }
                    java.util.Set<ContractKey> seen = new java.util.HashSet<>();
                    for (int i = 0; i < items.size(); i++) {
                        OptionAdjustmentRequest a = items.get(i);
                        if (a == null) {
                            continue;
                        }
                        ContractKey c = a.contract(r.symbol() == null || r.symbol().isEmpty() ? null : r.symbol());
                        String problem = newSymbolProblem(a.newSymbol(), r.symbol(), c);
                        if (problem != null) {
                            valid = false;
                            context.buildConstraintViolationWithTemplate(escape(problem))
                                    .addPropertyNode("optionAdjustments").addPropertyNode("newSymbol")
                                    .inIterable().atIndex(i).addConstraintViolation();
                        }
                        if (c != null && !seen.add(c)) {
                            valid = false;
                            context.buildConstraintViolationWithTemplate(SplitMessages.ADJUSTMENT_DUPLICATE)
                                    .addPropertyNode("optionAdjustments").addPropertyNode("expirationDate")
                                    .inIterable().atIndex(i).addConstraintViolation();
                        }
                    }
                    return valid;
                }

                private static String newSymbolProblem(String newSymbol, String symbol, ContractKey c) {
                    if (newSymbol == null || newSymbol.isEmpty()) {
                        return c == null ? "请填写调整后的代码" : SplitMessages.newSymbolRequired(c.shortLabel());
                    }
                    if (!newSymbol.matches("[A-Z0-9]*")) {
                        return SplitMessages.NEW_SYMBOL_FORMAT;
                    }
                    if (newSymbol.length() > Symbols.MAX_LENGTH) {
                        return SplitMessages.NEW_SYMBOL_TOO_LONG;
                    }
                    if (newSymbol.equals(symbol)) {
                        return SplitMessages.NEW_SYMBOL_SAME;
                    }
                    return null;
                }

                /** Message templates interpolate braces and dollars; contract labels never contain them. */
                private static String escape(String text) {
                    return text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
                            .replace("$", "\\$");
                }
            }
        }

        /** R5: both sides equal (each side's own range is checked on its field) - reported on {@code ratioNew}. */
        @Target(ElementType.TYPE)
        @Retention(RetentionPolicy.RUNTIME)
        @Constraint(validatedBy = RatioDistinct.Validator.class)
        public @interface RatioDistinct {
            String message() default SplitMessages.RATIO_INVALID;

            Class<?>[] groups() default {};

            Class<? extends Payload>[] payload() default {};

            class Validator implements ConstraintValidator<RatioDistinct, SplitRequest> {
                @Override
                public boolean isValid(SplitRequest r, ConstraintValidatorContext context) {
                    if (r == null || r.ratioOld() == null || r.ratioNew() == null
                            || r.ratioOld().compareTo(r.ratioNew()) != 0) {
                        return true;
                    }
                    context.disableDefaultConstraintViolation();
                    context.buildConstraintViolationWithTemplate(SplitMessages.RATIO_INVALID)
                            .addPropertyNode("ratioNew").addConstraintViolation();
                    return false;
                }
            }
        }
    }

    /** Rule 11: note only; the other fields, when given, must equal the stored ones. */
    public record EditSplitRequest(
            @Size(max = 500, message = "备注最多 500 个字符")
            String note,
            String symbol,
            LocalDate effectiveDate,
            Integer ratioOld,
            Integer ratioNew) {
    }

    /** Cash received for a fractional share (enter / edit). */
    public record FractionCashRequest(
            @NotNull(message = "金额不能为空")
            @DecimalMin(value = "0", message = "金额不能为负数")
            @Digits(integer = 100, fraction = 2, message = "金额最多 2 位小数")
            @DecimalMax(value = "9999999999999.99", message = "金额过大")
            BigDecimal amount,

            @NotNull(message = SplitMessages.RECEIVED_DATE_REQUIRED)
            LocalDate receivedDate,

            @Size(max = 500, message = "备注最多 500 个字符")
            String note) {
    }

    /** A lot's source (FEAT-054 lot format). */
    public record LotRefResponse(long tradeId, StockTradeType type, Instant tradedAt, String tradedAtLocal,
                                 LocalDate tradeDate) {
        static LotRefResponse of(StockLot l) {
            return new LotRefResponse(l.sourceId(), l.type(), l.tradedAt(), StockTradeController.local(l.tradedAt()),
                    StockTradeController.transferDate(l.type(), l.tradedAt()));
        }
    }

    public record FractionResponse(BigDecimal fractionalShares, BigDecimal cost, LotRefResponse sourceLot,
                                   /* PENDING / SETTLED; null in a preview */
                                   String status, Long cashTradeId, BigDecimal cashAmount, LocalDate receivedDate,
                                   BigDecimal realizedPnl) {
    }

    public record SplitLotResponse(long tradeId, StockTradeType type, Instant tradedAt, String tradedAtLocal,
                                   LocalDate tradeDate, int sharesBefore, BigDecimal costBefore, int sharesAfter,
                                   BigDecimal costAfter, BigDecimal costPerShareAfter, boolean fractionSource) {
    }

    /** The split detail object (record field {@code split}). */
    public record SplitDetailResponse(String kind, int ratioOld, int ratioNew, String ratioLabel,
                                      LocalDate effectiveDate, Instant effectiveAt, String effectiveAtLocal,
                                      long sharesBefore, long sharesAfter, BigDecimal costBefore,
                                      BigDecimal costAfter, BigDecimal averageCostAfter, FractionResponse fraction,
                                      List<SplitLotResponse> lots, List<SplitOptionResponse> options) {
    }

    /** FEAT-062: a remaining lot of an affected option position. */
    public record SplitOptionLotResponse(long tradeId, String action, Instant tradedAt, String tradedAtLocal,
                                         int contracts, BigDecimal netAmount, BigDecimal frozen,
                                         Long adjustedTradeId) {
    }

    /** FEAT-062: {@code options[]} item of the split detail. */
    public record SplitOptionResponse(String symbol, LocalDate expirationDate, String strike, OptionType optionType,
                                      String contractLabel, String direction, int contracts, int multiplier,
                                      BigDecimal openingNetTotal, BigDecimal averageNetPerContract,
                                      BigDecimal frozenCash, List<SplitOptionLotResponse> lots, String newSymbol, String newSymbolDefault,
                                      String newSymbolProblem, String newContractLabel, String deliverableSymbol,
                                      int deliverableSharesPerContract, BigDecimal deliverableCashPerContract,
                                      Long coveredShares, Long adjustedContractId, Long removeTradeId) {
        static SplitOptionResponse of(SplitOption o) {
            ContractKey c = o.contract();
            ContractKey n = o.newContract();
            return new SplitOptionResponse(c.symbol(), c.expirationDate(), ContractKey.strikeText(c.strike()),
                    c.optionType(), c.label(), o.direction().name(), o.contracts(), o.multiplier(),
                    o.openingNetTotal(), o.averageNetPerContract(), o.frozenCash(),
                    o.lots().stream().map(l -> new SplitOptionLotResponse(l.tradeId(), l.action().name(),
                            l.tradedAt(), StockTradeController.local(l.tradedAt()), l.contracts(), l.netAmount(),
                            l.frozen(), l.adjustedTradeId())).toList(),
                    o.newSymbol(), o.newSymbolDefault(), o.newSymbolProblem(), n == null ? null : n.label(),
                    o.deliverableSymbol(), o.deliverableSharesPerContract(),
                    o.deliverableCashPerContract() == null ? null : Money.of(o.deliverableCashPerContract()),
                    o.coveredShares(), o.adjustedContractId(), o.removeTradeId());
        }
    }

    /** Preview: the split detail object with the symbol. */
    public record SplitPreviewResponse(String symbol, String kind, int ratioOld, int ratioNew, String ratioLabel,
                                       LocalDate effectiveDate, Instant effectiveAt, String effectiveAtLocal,
                                       long sharesBefore, long sharesAfter, BigDecimal costBefore,
                                       BigDecimal costAfter, BigDecimal averageCostAfter, FractionResponse fraction,
                                       List<SplitLotResponse> lots, List<SplitOptionResponse> options) {
        static SplitPreviewResponse of(String symbol, SplitOutcome o, List<SplitOption> options) {
            SplitDetailResponse d = detail(o, null, true, options);
            return new SplitPreviewResponse(symbol, d.kind(), d.ratioOld(), d.ratioNew(), d.ratioLabel(),
                    d.effectiveDate(), d.effectiveAt(), d.effectiveAtLocal(), d.sharesBefore(), d.sharesAfter(),
                    d.costBefore(), d.costAfter(), d.averageCostAfter(), d.fraction(), d.lots(), d.options());
        }
    }

    /** A pending fractional share on a stock position row. */
    public record PendingFractionResponse(long splitTradeId, LocalDate effectiveDate, int ratioOld, int ratioNew,
                                          String ratioLabel, BigDecimal fractionalShares, BigDecimal cost,
                                          LotRefResponse sourceLot) {
        static PendingFractionResponse of(SplitOutcome o) {
            SplitOutcome.Fraction f = o.fraction().orElseThrow();
            return new PendingFractionResponse(o.splitId(), StockTimes.marketDate(o.effectiveAt()),
                    o.ratio().ratioOld(), o.ratio().ratioNew(), o.ratio().label(), f.shares().display(), f.cost(),
                    LotRefResponse.of(f.sourceLot()));
        }
    }

    /** A split a lot went through. */
    public record SplitAdjustmentResponse(long splitTradeId, LocalDate effectiveDate, int ratioOld, int ratioNew,
                                          String ratioLabel, int sharesBefore, int sharesAfter, BigDecimal costBefore,
                                          BigDecimal costAfter) {
        static SplitAdjustmentResponse of(SplitAdjustment a) {
            return new SplitAdjustmentResponse(a.splitId(), StockTimes.marketDate(a.effectiveAt()),
                    a.ratio().ratioOld(), a.ratio().ratioNew(), a.ratio().label(), a.sharesBefore(),
                    a.sharesAfter(), a.costBefore(), a.costAfter());
        }
    }

    /**
     * The detail object of a split's outcome.
     *
     * @param cash    the settled FRACTION_CASH record, else null
     * @param preview true: {@code fraction.status} null
     */
    static SplitDetailResponse detail(SplitOutcome o, StockTradeEntity cash, boolean preview,
                                      List<SplitOption> options) {
        StockSplitRatio r = o.ratio();
        FractionResponse fraction = o.fraction().map(f -> {
            BigDecimal amount = cash == null ? null : Money.of(cash.getAmount());
            return new FractionResponse(f.shares().display(), f.cost(), LotRefResponse.of(f.sourceLot()),
                    preview ? null : cash == null ? "PENDING" : "SETTLED",
                    cash == null ? null : cash.getId(), amount,
                    cash == null ? null : StockTimes.marketDate(cash.getTradedAt()),
                    amount == null ? null : amount.subtract(f.cost()));
        }).orElse(null);
        List<SplitLotResponse> lots = o.lots().stream().map(c -> {
            StockLot b = c.before();
            return new SplitLotResponse(b.sourceId(), b.type(), b.tradedAt(), StockTradeController.local(b.tradedAt()),
                    StockTradeController.transferDate(b.type(), b.tradedAt()), b.remainingShares(),
                    b.remainingCost(), c.sharesAfter(), c.costAfter(),
                    c.sharesAfter() == 0 ? null : StockPosition.perShare(c.costAfter(), c.sharesAfter()),
                    c.fractionSource());
        }).toList();
        return new SplitDetailResponse(r.kind(), r.ratioOld(), r.ratioNew(), r.label(),
                StockTimes.marketDate(o.effectiveAt()), o.effectiveAt(), StockTradeController.local(o.effectiveAt()),
                o.sharesBefore(), o.sharesAfter(), o.costBefore(), o.costAfter(),
                o.sharesAfter() == 0 ? null : StockPosition.perShare(o.costAfter(), o.sharesAfter()), fraction, lots,
                options.stream().map(SplitOptionResponse::of).toList());
    }

    /** The fractional shares of a FRACTION_CASH (its split's fraction). */
    static Optional<FractionalShares> fractionShares(Optional<SplitOutcome> split) {
        return split.flatMap(SplitOutcome::fraction).map(SplitOutcome.Fraction::shares);
    }
}
