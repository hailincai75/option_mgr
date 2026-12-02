package com.optionmgr.stock.domain;

import com.optionmgr.common.time.MarketTime;

/** FEAT-011 user-facing (Chinese) rejection texts, see docs/api/api-contract.md SHARES_INSUFFICIENT. */
public final class StockMessages {

    public static final String IDENTITY_NOT_EDITABLE = "标的或类型录错请删除后重新录入";

    private StockMessages() {
    }

    /** The new / edited sale itself: "持股不足：2026-11-13 09:00 卖出 IXQZ 151 股，当时持有 150 股". */
    public static String saleExceedsHolding(String symbol, StockReplay.Step step) {
        return "持股不足：" + MarketTime.displayMinute(step.record().tradedAt()) + " 卖出 " + symbol + " "
                + step.record().shares() + " 股，当时持有 " + step.holdingBefore() + " 股";
    }

    /**
     * Another sale after a change ({@code verb} = 补录 / 修改 / 删除):
     * "补录后 2026-11-05 10:00 的卖出 IXQZ 150 股将超过当时持股 100 股".
     */
    public static String laterSaleExceedsHolding(String verb, String symbol, StockReplay.Step step) {
        return verb + "后 " + MarketTime.displayMinute(step.record().tradedAt()) + " 的卖出 " + symbol + " "
                + step.record().shares() + " 股将超过当时持股 " + step.holdingBefore() + " 股";
    }

    /**
     * FEAT-041, the call assignment being recorded:
     * "持股不足：被指派需要 300 股 IXQZ，2026-11-20 16:00 时持有 150 股。请先录入股票（转入或更早的买入）".
     */
    public static String assignmentExceedsHolding(String symbol, StockReplay.Step step) {
        return "持股不足：被指派需要 " + step.record().shares() + " 股 " + symbol + "，"
                + MarketTime.displayMinute(step.record().tradedAt()) + " 时持有 " + step.holdingBefore()
                + " 股。请先录入股票（转入或更早的买入）";
    }

    /**
     * FEAT-041, another stored call assignment after a change ({@code verb} = 补录 / 修改 / 删除):
     * "删除后 2026-11-20 16:00 的被指派 3 张 IXQZ 2026-11-20 9 C 需要 300 股，当时持股 150 股，请先删除该被指派".
     */
    public static String laterAssignmentExceedsHolding(String verb, int contracts, String contractLabel,
                                                       StockReplay.Step step) {
        return laterRecordExceedsHolding(verb, "被指派", contracts, contractLabel, step);
    }

    /**
     * As above for any option record that sells shares ({@code name} = 被指派 / 行权, FEAT-014):
     * "补录后 2026-11-27 16:00 的行权 1 张 XYZ 2026-11-27 45 P 需要 100 股，当时持股 0 股，请先删除该行权".
     */
    public static String laterRecordExceedsHolding(String verb, String name, int contracts, String contractLabel,
                                                   StockReplay.Step step) {
        return verb + "后 " + MarketTime.displayMinute(step.record().tradedAt()) + " 的" + name + " " + contracts + " 张 "
                + contractLabel + " 需要 " + step.record().shares() + " 股，当时持股 " + step.holdingBefore()
                + " 股，请先删除该" + name;
    }

    /** FEAT-054: "转入 2026-11-05" / "指派买入 2026-11-20 16:00" (a transfer-in has its date only). */
    public static String lotLabel(StockTradeType type, java.time.Instant tradedAt) {
        return type.label() + " " + (type == StockTradeType.TRANSFER_IN
                ? StockTimes.marketDate(tradedAt).toString()
                : MarketTime.displayMinute(tradedAt));
    }

    /** FEAT-054: name of an outflow's time in rule 3 c - 成交时间 / 指派时间 / 行权时间. */
    public static String timeName(StockTradeType outflow) {
        return switch (outflow) {
            case ASSIGN_SELL -> "指派时间";
            case EXERCISE_SELL -> "行权时间";
            default -> "成交时间";
        };
    }

    /**
     * FEAT-054 rule 3 a-e for the outflow being recorded / edited.
     *
     * @param lot the selected lot's record (null when unknown: {@link LotProblem.Kind#MISSING})
     */
    public static String selectionProblem(String symbol, StockRecord outflow, LotProblem p, StockRecord lot) {
        return switch (p.kind()) {
            case MISSING, NOT_A_LOT -> "所选批次 #" + p.lotId() + " 不是 " + symbol + " 在本账户的股票批次";
            case DUPLICATE -> "所选批次（" + lotLabel(lot.type(), lot.tradedAt()) + "）重复选择";
            case NOT_YET -> "所选批次（" + lotLabel(lot.type(), lot.tradedAt()) + "）在" + timeName(outflow.type()) + " "
                    + MarketTime.displayMinute(outflow.tradedAt()) + " 还不存在";
            case INSUFFICIENT -> "所选批次（" + lotLabel(lot.type(), lot.tradedAt()) + "）只剩 " + p.remaining()
                    + " 股，不能扣 " + p.requested() + " 股";
            case SUM_MISMATCH -> sumMismatch(p.requested(), p.needed());
        };
    }

    /** "所选批次合计 200 股，需要 300 股". */
    public static String sumMismatch(long sum, int needed) {
        return "所选批次合计 " + sum + " 股，需要 " + needed + " 股";
    }

    /**
     * FEAT-054 rule 6, a stored outflow whose stored lots no longer hold after a change:
     * "补录后，2026-11-24 10:00 卖出 QRTV 100 股 选中的批次 指派买入 2026-11-20 16:00 当时只剩 50 股".
     *
     * @param outflow description of the outflow ({@link #saleLabel} or {@link #optionOutflowLabel})
     * @param lot     the lot's record after the change, or before it when the change deleted it ({@code deleted})
     */
    public static String storedSelectionProblem(String verb, String outflow, LotProblem p, StockRecord lot,
                                                boolean deleted) {
        String reason = deleted || lot == null ? "已被删除"
                : switch (p.kind()) {
                    case NOT_YET -> "当时还不存在";
                    case INSUFFICIENT -> "当时只剩 " + p.remaining() + " 股";
                    default -> "已被删除";
                };
        String lotText = lot == null ? "#" + p.lotId() : lotLabel(lot.type(), lot.tradedAt());
        return verb + "后，" + outflow + " 选中的批次 " + lotText + " " + reason;
    }

    /** "2026-11-24 10:00 卖出 QRTV 100 股". */
    public static String saleLabel(String symbol, StockRecord sale) {
        return MarketTime.displayMinute(sale.tradedAt()) + " 卖出 " + symbol + " " + sale.shares() + " 股";
    }

    /** "2026-11-25 16:00 被指派 3 张 QRTV 2026-12-18 7 C（交出 300 股）" ({@code name} = 被指派 / 行权). */
    public static String optionOutflowLabel(String name, int contracts, String contractLabel, StockRecord sale) {
        return MarketTime.displayMinute(sale.tradedAt()) + " " + name + " " + contracts + " 张 " + contractLabel
                + "（交出 " + sale.shares() + " 股）";
    }

    /**
     * FEAT-014, the put exercise being recorded:
     * "持股不足：行权需要 100 股 XYZ，2026-11-20 16:00 时持有 0 股。请先录入股票（转入或更早的买入）".
     */
    public static String exerciseExceedsHolding(String symbol, StockReplay.Step step) {
        return "持股不足：行权需要 " + step.record().shares() + " 股 " + symbol + "，"
                + MarketTime.displayMinute(step.record().tradedAt()) + " 时持有 " + step.holdingBefore()
                + " 股。请先录入股票（转入或更早的买入）";
    }
}
