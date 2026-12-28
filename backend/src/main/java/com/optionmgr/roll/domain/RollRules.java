package com.optionmgr.roll.domain;

import com.optionmgr.trade.domain.TradeAction;
import java.util.Optional;

/** FEAT-024 rule 2: whether a close and an open may be linked, with the user-facing reason if not. Pure Java. */
public final class RollRules {

    public static final String FROM_SPLIT = "拆股 / 合股生成的记录不能关联";
    public static final String NOT_A_CLOSE = "只能从平仓（BTC / STC）关联到开仓";
    public static final String NOT_AN_OPEN = "只能关联到开仓（STO / BTO）";
    public static final String DIRECTION = "方向须一致：BTC 只能关联 STO，STC 只能关联 BTO";
    public static final String UPSTREAM = "该开仓是这笔平仓之前的一环，不能关联";

    private RollRules() {
    }

    /** Why the record cannot be the closing end of a link. */
    public static Optional<String> closeProblem(RollTrade close) {
        if (close.action().isFromSplit()) {
            return Optional.of(FROM_SPLIT);
        }
        return close.action().isUserClose() ? Optional.empty() : Optional.of(NOT_A_CLOSE);
    }

    /** The first problem of the pair by the two records alone (everything of rule 2 except "upstream"). */
    public static Optional<String> pairProblem(RollTrade close, RollTrade open) {
        Optional<String> c = closeProblem(close);
        if (c.isPresent()) {
            return c;
        }
        if (open.action().isFromSplit()) {
            return Optional.of(FROM_SPLIT);
        }
        if (!open.isUserOpen()) {
            return Optional.of(NOT_AN_OPEN);
        }
        if (!close.underlying().equals(open.underlying())) {
            return Optional.of("须同一标的：平仓是 " + close.underlying() + "，开仓是 " + open.underlying());
        }
        if (close.contract().optionType() != open.contract().optionType()) {
            return Optional.of("须同为 call / put：平仓是 " + type(close) + "，开仓是 " + type(open));
        }
        if (close.contract().equals(open.contract())) {
            return Optional.of("开仓须是不同的合约（" + open.contract().label() + "）");
        }
        if ((close.action() == TradeAction.BTC) != (open.action() == TradeAction.STO)) {
            return Optional.of(DIRECTION);
        }
        if (open.date().isBefore(close.date())) {
            return Optional.of("开仓不能早于平仓日期：平仓 " + close.date() + "，开仓 " + open.date());
        }
        return Optional.empty();
    }

    /** Rule 3 except one-to-one: rule 2 on the same day, same contracts, later expiration. */
    static boolean autoMatch(RollTrade close, RollTrade open) {
        return close.contracts() == open.contracts() && close.date().equals(open.date())
                && open.contract().expirationDate().isAfter(close.contract().expirationDate())
                && pairProblem(close, open).isEmpty();
    }

    private static String type(RollTrade t) {
        return t.contract().optionType().name().toLowerCase(java.util.Locale.ROOT);
    }
}
