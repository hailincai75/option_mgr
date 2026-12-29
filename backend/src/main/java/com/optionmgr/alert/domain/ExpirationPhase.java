package com.optionmgr.alert.domain;

import com.optionmgr.trade.domain.OptionPosition;
import java.time.Instant;

/** FEAT-065 rules 5, 7: where a row stands relative to its expiration (16:00 / 17:30 also on early closes, Q122). */
public enum ExpirationPhase {
    UPCOMING,
    TODAY,
    TODAY_PENDING,
    TODAY_EXPIRABLE,
    EXPIRED;

    static ExpirationPhase of(OptionPosition p, long dte, Instant now) {
        if (dte != 0) {
            return dte > 0 ? UPCOMING : EXPIRED;
        }
        return p.expirable(now) ? TODAY_EXPIRABLE : p.expiryPending(now) ? TODAY_PENDING : TODAY;
    }

    String label(long dte, Integer remainingTradingDays) {
        return switch (this) {
            case UPCOMING -> dte + " 天后到期（" + remainingTradingDays + " 个交易日）";
            case TODAY -> "今天到期";
            case TODAY_PENDING -> "到期待确认";
            case TODAY_EXPIRABLE -> "今天到期，待处理";
            case EXPIRED -> "已过期 " + -dte + " 天，待处理";
        };
    }
}
