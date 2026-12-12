package com.optionmgr.trade.domain;

import com.optionmgr.common.money.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;

/**
 * FEAT-062: one option position affected by a stock split (the split detail's {@code options[]} item): the old
 * contract's position at the split point, its remaining lots, and the adjusted contract it is (or would be) carried to.
 *
 * @param contract           the old contract (symbol = the split symbol)
 * @param contracts          position size at the split point
 * @param lots               remaining lots, FIFO
 * @param newSymbol          the adjusted contract's symbol (null: none given and no default)
 * @param newSymbolDefault   "symbol + 1" (null when longer than 10 characters)
 * @param newSymbolProblem   preview only: why {@code newSymbol} cannot be saved; null otherwise
 * @param adjustedContractId saved: the adjusted contract; null in a preview
 * @param removeTradeId      saved: the SPLIT_REMOVE record; null in a preview
 */
public record SplitOption(ContractKey contract, PositionDirection direction, int contracts, int multiplier,
                          List<Lot> lots, String newSymbol, String newSymbolDefault, String newSymbolProblem,
                          String deliverableSymbol, int deliverableSharesPerContract,
                          BigDecimal deliverableCashPerContract, Long adjustedContractId, Long removeTradeId) {

    /** Expiration, strike, call before put. */
    public static final Comparator<ContractKey> ORDER = Comparator.comparing(ContractKey::expirationDate)
            .thenComparing(ContractKey::strike)
            .thenComparing(k -> k.optionType() == OptionType.CALL ? 0 : 1);

    /**
     * A remaining lot of the old position.
     *
     * @param tradeId         the original opening trade
     * @param action          BTO / STO
     * @param netAmount       remaining opening net, positive
     * @param frozen          remaining frozen cash
     * @param adjustedTradeId saved: the SPLIT_OPEN it was carried to; null in a preview
     */
    public record Lot(long tradeId, TradeAction action, Instant tradedAt, int contracts, BigDecimal netAmount,
                      BigDecimal frozen, Long adjustedTradeId) {
    }

    public SplitOption {
        Objects.requireNonNull(contract, "contract");
        Objects.requireNonNull(direction, "direction");
        lots = List.copyOf(lots);
    }

    /** Sum of the carried opening net, signed by cash direction (short +, long -). */
    public BigDecimal openingNetTotal() {
        BigDecimal sum = lots.stream().map(Lot::netAmount).reduce(Money.ZERO, BigDecimal::add);
        return direction == PositionDirection.SHORT ? sum : sum.negate();
    }

    /** openingNetTotal / contracts, HALF_UP to the cent, same sign (as FEAT-003 averageNetPerContract). */
    public BigDecimal averageNetPerContract() {
        return openingNetTotal().divide(BigDecimal.valueOf(contracts), Money.SCALE, OptionPosition.AVERAGE_ROUNDING);
    }

    public BigDecimal frozenCash() {
        return lots.stream().map(Lot::frozen).reduce(Money.ZERO, BigDecimal::add);
    }

    /** The adjusted contract; null without a new symbol. */
    public ContractKey newContract() {
        return newSymbol == null ? null : contract.withSymbol(newSymbol);
    }

    /** Short call: deliverable shares x contracts; null otherwise. */
    public Long coveredShares() {
        return direction == PositionDirection.SHORT && contract.optionType() == OptionType.CALL
                ? (long) deliverableSharesPerContract * contracts : null;
    }

    /** "ZEXA1" for ZEXA; null when longer than 10 characters. */
    public static String defaultNewSymbol(String symbol) {
        String s = symbol + "1";
        return s.length() > Symbols.MAX_LENGTH ? null : s;
    }
}
