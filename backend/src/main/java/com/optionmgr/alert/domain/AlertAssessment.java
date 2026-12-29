package com.optionmgr.alert.domain;

import com.optionmgr.calendar.domain.TradingCalendar;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;

/**
 * FEAT-065: everything the alerts say about one open position (docs/api/FEAT-065.md, 计算规则). Computed on every read
 * from the current data; nothing is stored. Pure Java.
 *
 * @param far         DTE &gt; 7
 * @param quote       null for an expired row or without an underlying price
 * @param moneyness   null for an expired row or without an underlying price
 * @param settlement  null for an expired row
 * @param earlyClose  only when it expires today and today closes early
 */
public record AlertAssessment(Outcome outcome, boolean far, List<AlertReason> reasons, long dte, ExpirationPhase phase,
                              String statusLabel, String expiryFilter, AlertQuote quote, boolean quoteStale,
                              Moneyness moneyness, String moneynessLabel, Settlement settlement, LocalTime earlyClose,
                              List<AlertTag> tags) {

    /** Q354: DTE up to this many days is always in range. */
    public static final int NEAR_DAYS = 7;

    static final String NO_QUOTE_LABEL = "没有标的报价，无法判断价内 / 价外";

    public enum Outcome {
        ATTENTION,
        UPCOMING,
        /** Far shorts only counted (rule 1), by the first reason that applies. */
        UNJUDGED_NO_QUOTE,
        UNJUDGED_QUOTE_STALE,
        UNJUDGED_CASH_PENDING,
        /** Not in range. */
        NONE
    }

    /** The moment all rows of one response are judged at. */
    public record Moment(Instant now, LocalDate today, TradingCalendar calendar) {
    }

    /**
     * @param adjusted null for an ordinary contract
     * @param price    the current underlying price; null = none
     */
    public static AlertAssessment of(OptionPosition p, AdjustedContract adjusted, boolean adhocClosure,
                                     AlertQuote price, Moment at) {
        LocalDate expiration = p.contract().expirationDate();
        long dte = p.dte(at.today());
        boolean expired = dte < 0;
        boolean far = dte > NEAR_DAYS;
        AlertQuote quote = expired ? null : price;
        boolean stale = quote != null && quote.stale(at.now(), at.calendar());
        Moneyness m = quote == null ? null : Moneyness.of(p, adjusted, quote.price());
        boolean cashPending = !expired && adjusted != null && adjusted.cashPending();

        List<AlertReason> reasons = new ArrayList<>();
        Outcome outcome;
        if (far) {
            outcome = farOutcome(p, quote, stale, m, cashPending);
            if (outcome == Outcome.ATTENTION) {
                reasons.add(AlertReason.IN_THE_MONEY);
            }
        } else {
            nearReasons(reasons, p, dte, quote, stale, m, cashPending);
            outcome = reasons.isEmpty() ? Outcome.UPCOMING : Outcome.ATTENTION;
        }

        LocalTime earlyClose = dte == 0 ? at.calendar().earlyClose(at.today()).orElse(null) : null;
        List<AlertTag> tags = new ArrayList<>();
        tag(tags, earlyClose != null, AlertTag.Code.EARLY_CLOSE, "今天 " + earlyClose + " 提前收盘");
        tag(tags, adhocClosure, AlertTag.Code.ADHOC_CLOSURE, "临时休市");
        tag(tags, m != null && m.nearStrike(), AlertTag.Code.NEAR_STRIKE, "接近行权价");
        tag(tags, stale, AlertTag.Code.QUOTE_STALE, "报价已过期");
        tag(tags, m != null && adjusted != null, AlertTag.Code.DELIVERABLE, "按交割物");
        tag(tags, cashPending, AlertTag.Code.DELIVERABLE_CASH_PENDING, "交割现金未定");

        ExpirationPhase phase = ExpirationPhase.of(p, dte, at.now());
        return new AlertAssessment(outcome, far, List.copyOf(reasons), dte, phase,
                phase.label(dte, at.calendar().remainingTradingDays(at.today(), expiration)),
                expired ? "expired" : dte == 0 ? "today" : far ? null : String.valueOf(NEAR_DAYS), quote, stale, m,
                expired ? null : m == null ? NO_QUOTE_LABEL : m.label(),
                expired ? null : Settlement.of(p, adjusted, m), earlyClose, List.copyOf(tags));
    }

    private static void nearReasons(List<AlertReason> out, OptionPosition p, long dte, AlertQuote quote, boolean stale,
                                    Moneyness m, boolean cashPending) {
        if (dte < 0) {
            out.add(AlertReason.EXPIRED);
            return;
        }
        if (dte == 0) {
            out.add(AlertReason.EXPIRES_TODAY);
        }
        if (p.direction() != PositionDirection.SHORT) {
            return;
        }
        if (m != null && m.status() == Moneyness.Status.ITM) {
            out.add(AlertReason.IN_THE_MONEY);
        }
        if (m != null && m.nearStrike()) {
            out.add(AlertReason.NEAR_STRIKE);
        }
        if (quote == null) {
            out.add(AlertReason.NO_QUOTE);
        }
        if (stale) {
            out.add(AlertReason.QUOTE_STALE);
        }
        if (cashPending) {
            out.add(AlertReason.DELIVERABLE_CASH_PENDING);
        }
    }

    private static Outcome farOutcome(OptionPosition p, AlertQuote quote, boolean stale, Moneyness m,
                                      boolean cashPending) {
        if (p.direction() != PositionDirection.SHORT) {
            return Outcome.NONE;
        }
        if (quote == null) {
            return Outcome.UNJUDGED_NO_QUOTE;
        }
        // cash still to be added only raises the deliverable: an ITM call stays ITM, an ITM put may not
        boolean certain = !cashPending || p.contract().optionType() == OptionType.CALL;
        if (m.status() == Moneyness.Status.ITM && certain) {
            return Outcome.ATTENTION;
        }
        return stale ? Outcome.UNJUDGED_QUOTE_STALE : cashPending ? Outcome.UNJUDGED_CASH_PENDING : Outcome.NONE;
    }

    private static void tag(List<AlertTag> out, boolean when, AlertTag.Code code, String label) {
        if (when) {
            out.add(new AlertTag(code, label));
        }
    }
}
