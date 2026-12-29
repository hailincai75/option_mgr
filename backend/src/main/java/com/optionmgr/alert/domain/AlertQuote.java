package com.optionmgr.alert.domain;

import com.optionmgr.calendar.domain.TradingCalendar;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.domain.FetchSchedule;
import com.optionmgr.quote.domain.QuoteLabels;
import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * FEAT-065: the underlying price an alert row is judged with.
 *
 * @param symbol the quoted symbol (the deliverable symbol of an adjusted contract)
 * @param source YAHOO / CBOE / FINNHUB, or {@link #MANUAL}
 * @param time   quote time; for a manual price the time it was entered
 */
public record AlertQuote(String symbol, BigDecimal price, String source, Instant time) {

    public static final String MANUAL = "MANUAL";

    /** Rule 4: outside the session a quote may be at most this much older than the last close. */
    static final Duration BEFORE_CLOSE = Duration.ofMinutes(30);

    /**
     * Rule 4: in the session [09:30, the day's close) of a trading day, more than 90 minutes old; at any other time,
     * earlier than 30 minutes before the last close. Both limits themselves are not stale.
     */
    public boolean stale(Instant now, TradingCalendar calendar) {
        LocalDateTime local = MarketTime.toLocal(now);
        LocalDate today = local.toLocalDate();
        if (calendar.isTradingDay(today) && !local.toLocalTime().isBefore(FetchSchedule.OPEN)
                && local.toLocalTime().isBefore(calendar.closeTime(today))) {
            return Duration.between(time, now).compareTo(QuoteLabels.STALE_AFTER) > 0;
        }
        return time.isBefore(MarketTime.toInstant(calendar.lastClose(local)).minus(BEFORE_CLOSE));
    }

    /** {@code ZEXA 48.00（12-28 10:45）}, {@code WOLV 9.00（手动，12-28 11:05）}. */
    public String label() {
        return symbol + " " + AlertAmounts.text(price) + "（" + (MANUAL.equals(source) ? "手动，" : "")
                + QuoteLabels.shortTime(time) + "）";
    }
}
