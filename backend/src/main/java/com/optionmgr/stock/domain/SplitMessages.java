package com.optionmgr.stock.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.common.time.MarketTime;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

/** FEAT-028 rejection messages (R1-R11 of the requirement, see docs/api/FEAT-028.md). Pure Java. */
public final class SplitMessages {

    public static final String EFFECTIVE_DATE_REQUIRED = "生效日不能为空";
    public static final String BEFORE_OPEN = "生效日为今天时，美东 09:30 起才能记录";
    public static final String RATIO_REQUIRED = "比例不能为空";
    public static final String RATIO_INVALID = "比例两边须为 1–1000 的整数且不相等";
    public static final String RECEIVED_DATE_REQUIRED = "到账日期不能为空";
    public static final String RECEIVED_DATE_FUTURE = "到账日期不能晚于今天";
    public static final String ALREADY_SETTLED = "该零股已经入账";
    public static final String NOT_SETTLED = "该零股还没有入账";
    public static final String NO_FRACTION = "该拆股 / 合股没有零股";
    public static final String NOT_EDITABLE = "拆股 / 合股只能修改备注，其它录错请删除后重新录入";
    public static final String FROM_SPLIT = "该记录是拆股 / 合股或零股入账，请在持仓页或股票交易列表的对应操作中修改或删除";
    public static final String SPLIT_NOT_ENTERABLE = "拆股 / 合股请在持仓页记录";
    public static final String FRACTION_CASH_NOT_ENTERABLE = "零股现金请在持仓页入账";

    private SplitMessages() {
    }

    /** R1: "生效日不能晚于今天（2026-12-08）". */
    public static String effectiveDateFuture(LocalDate today) {
        return "生效日不能晚于今天（" + today + "）";
    }

    /** R10: "零股到账日期不能早于生效日（2026-12-07）". */
    public static String receivedBeforeEffective(LocalDate effectiveDate) {
        return "零股到账日期不能早于生效日（" + effectiveDate + "）";
    }

    /** R3. */
    public static String noShares(String symbol, Instant effectiveAt) {
        return "该账户在 " + MarketTime.displayMinute(effectiveAt) + " 没有 " + symbol + " 持股";
    }

    /** R4. */
    public static String duplicate(String symbol, LocalDate effectiveDate) {
        return symbol + " 在 " + effectiveDate + " 已有拆股 / 合股记录";
    }

    /** Rule 3: N &gt; 10,000,000. */
    public static String tooManyShares(String symbol, long shares) {
        return "调整后 " + symbol + " 为 " + String.format("%,d", shares) + " 股，超过上限 10,000,000 股";
    }

    /** R7. */
    public static String locked(String symbol, LocalDate effectiveDate, StockSplitRatio ratio, Instant effectiveAt) {
        String at = MarketTime.displayMinute(effectiveAt);
        return symbol + " 在 " + effectiveDate + " 有" + ratio.kindLabel() + "（" + ratio.ratioText() + "）记录，不能新增、修改或删除 "
                + at + " 及之前的 " + symbol + " 股票记录；如需更正，请先删除该记录";
    }

    /** R8; {@code later} = "2026-12-08 10:00 卖出 5 股" or "2026-12-10 拆股 1 : 2". */
    public static String notDeletable(String symbol, String later) {
        return "只能删除 " + symbol + " 最近一次拆股 / 合股，且之后没有 " + symbol + " 股票记录（" + later + "）";
    }

    /** R9: "请先删除 ZEXA 的零股入账（2026-12-08 46.00）". */
    public static String fractionSettled(String symbol, LocalDate receivedDate, BigDecimal amount) {
        return "请先删除 " + symbol + " 的零股入账（" + receivedDate + " " + Money.display(amount) + "）";
    }

    /** "记录合股（8 : 1）" - the verb of the replay messages of a new split (rule 10). */
    public static String recordVerb(StockSplitRatio ratio) {
        return "记录" + ratio.kindLabel() + "（" + ratio.ratioText() + "）";
    }

    /** R8 description of a later stock record: "2026-12-08 10:00 卖出 5 股" / "2026-12-08 转入 10 股". */
    public static String recordLabel(StockTradeType type, Instant tradedAt, int shares) {
        if (type == StockTradeType.TRANSFER_IN) {
            return StockTimes.marketDate(tradedAt) + " 转入 " + shares + " 股";
        }
        return MarketTime.displayMinute(tradedAt) + " " + type.label() + " " + shares + " 股";
    }

    /** R8 description of a later split: "2026-12-10 拆股 1 : 2". */
    public static String splitLabel(LocalDate effectiveDate, StockSplitRatio ratio) {
        return effectiveDate + " " + ratio.label();
    }

    // ------------------------------------------------------------------ FEAT-062 options

    public static final String OPTION_FROM_SPLIT = "该记录由拆股 / 合股生成，请删除对应的拆股 / 合股记录";
    public static final String ADJUSTMENTS_TOO_MANY = "期权调整最多 100 项";
    public static final String NEW_SYMBOL_FORMAT = "调整后代码只能包含字母和数字";
    public static final String NEW_SYMBOL_TOO_LONG = "调整后代码最多 10 个字符";
    public static final String NEW_SYMBOL_SAME = "调整后代码不能与标的相同";
    public static final String ADJUSTMENT_DUPLICATE = "同一合约只能填写一次";

    /** R7 for option records (rule 10). */
    public static String optionLocked(String symbol, LocalDate effectiveDate, StockSplitRatio ratio,
                                      Instant effectiveAt) {
        return symbol + " 在 " + effectiveDate + " 有" + ratio.kindLabel() + "（" + ratio.ratioText() + "）记录，不能新增、修改或删除 "
                + MarketTime.displayMinute(effectiveAt) + " 及之前的 " + symbol + " 期权记录；如需更正，请先删除该记录";
    }

    /** "删除合股（8 : 1）" - the verb of the replay messages of a split's deletion. */
    public static String deleteVerb(StockSplitRatio ratio) {
        return "删除" + ratio.kindLabel() + "（" + ratio.ratioText() + "）";
    }

    /** "2026-12-07 10:00 BTC 1 张". */
    public static String optionRecordLabel(Instant tradedAt, String actionName, int contracts) {
        return MarketTime.displayMinute(tradedAt) + " " + actionName + " " + contracts + " 张";
    }

    /** Save step 3. */
    public static String laterOptionRecords(String verb, Instant effectiveAt, String contract, String record) {
        return verb + "会在 " + MarketTime.displayMinute(effectiveAt) + " 把 " + contract + " 移到调整后合约，但该合约之后还有记录（"
                + record + "），请先删除这些记录";
    }

    /** "请填写 ZEXA 2027-01-15 5C 调整后的代码". */
    public static String newSymbolRequired(String contract) {
        return "请填写 " + contract + " 调整后的代码";
    }

    public static String adjustmentNotOpen(String contract, Instant effectiveAt) {
        return contract + " 在 " + MarketTime.displayMinute(effectiveAt) + " 没有未平持仓，不需要填写调整后代码";
    }

    public static String adjustedContractExists(String contract) {
        return contract + " 已存在";
    }

    public static String adjustedExpiryFirst(String contract) {
        return "请先删除 " + contract + " 的到期作废";
    }

    public static String adjustedCloseFirst(String contract, String record) {
        return "请先删除 " + contract + " 的平仓（" + record + "）";
    }

    /** Assignment / exercise of an adjusted contract. */
    public static String adjustedNotDeliverable(String symbol) {
        return symbol + " 是拆股 / 合股调整后的合约，暂不支持被指派 / 行权";
    }

    /** Expiration adjustment of an adjusted contract. */
    public static String adjustedNotAdjustable(String symbol) {
        return symbol + " 是拆股 / 合股调整后的合约，暂不支持调整到期日";
    }

    public static String adjustedContractOpen(String contract) {
        return contract + " 是拆股 / 合股调整后的合约，不能新开仓";
    }

    public static String adjustedContractNotFound(String contract) {
        return "该账户没有调整后合约 " + contract;
    }
}
