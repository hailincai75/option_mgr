package com.optionmgr.performance.domain;

import com.optionmgr.trade.domain.ContractKey;
import java.time.LocalDate;

/**
 * FEAT-064: why a day is estimated or a gap, for one account.
 *
 * @param holding   the position; null for NO_CLOSE_RECORD
 * @param priceDate ESTIMATED_PRICE only
 */
public record ValueReason(Code code, long accountId, String accountName, Holding holding, LocalDate priceDate,
                          String message) {

    /** In display order; all but the last make the day a gap. */
    public enum Code {
        NO_CLOSE_RECORD, EXPIRED_UNPROCESSED, NO_PRICE, ESTIMATED_PRICE;

        public boolean gap() {
            return this != ESTIMATED_PRICE;
        }
    }

    /** A contract ({@code contract} set) or the shares of {@code symbol} ({@code contract} null). */
    public record Holding(String symbol, ContractKey contract) {

        static Holding option(ContractKey c) {
            return new Holding(c.symbol(), c);
        }

        static Holding stock(String symbol) {
            return new Holding(symbol, null);
        }

        public String label() {
            return contract == null ? symbol + " 股票" : contract.shortLabel();
        }
    }

    static ValueReason noCloseRecord(AccountHistory a) {
        return new ValueReason(Code.NO_CLOSE_RECORD, a.accountId(), a.accountName(), null, null, "当天没有收盘记录");
    }

    static ValueReason expired(AccountHistory a, Holding h) {
        return new ValueReason(Code.EXPIRED_UNPROCESSED, a.accountId(), a.accountName(), h, null,
                h.label() + "，已过期未处理");
    }

    static ValueReason noPrice(AccountHistory a, Holding h) {
        return new ValueReason(Code.NO_PRICE, a.accountId(), a.accountName(), h, null, h.label() + "，没有可用价格");
    }

    static ValueReason estimated(AccountHistory a, Holding h, DayPrice p) {
        return new ValueReason(Code.ESTIMATED_PRICE, a.accountId(), a.accountName(), h, p.carriedFrom(),
                h.label() + "，用 " + p.carriedFrom() + (p.manual() ? " 手动价" : " 报价"));
    }
}
