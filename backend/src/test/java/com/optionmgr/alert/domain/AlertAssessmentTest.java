package com.optionmgr.alert.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.alert.domain.AlertAssessment.Outcome;
import com.optionmgr.calendar.domain.ExchangeHoliday;
import com.optionmgr.calendar.domain.TradingCalendar;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** FEAT-065 rules on the pure domain, limits included. Fictional tickers. */
class AlertAssessmentTest {

    /** 2026: 12-24 closes 13:00, 12-25 closed; other years: only New Year's Day. */
    static final TradingCalendar CALENDAR = new TradingCalendar(List.of(
            new ExchangeHoliday(LocalDate.parse("2026-12-24"), "Christmas", "09:30-13:00"),
            new ExchangeHoliday(LocalDate.parse("2026-12-25"), "Christmas", "")),
            year -> Map.of(LocalDate.of(year, 1, 1), "New Year's Day"));

    static Instant ny(String local) {
        return MarketTime.toInstant(LocalDateTime.parse(local));
    }

    static OptionPosition position(String kind, int contracts, String expiration, String strikeAndType) {
        boolean isShort = kind.equals("SHORT");
        int end = strikeAndType.length() - 1;
        ContractKey c = new ContractKey("ZEXA", LocalDate.parse(expiration),
                new BigDecimal(strikeAndType.substring(0, end)),
                strikeAndType.charAt(end) == 'C' ? OptionType.CALL : OptionType.PUT);
        return new OptionPosition(c, isShort ? PositionDirection.SHORT : PositionDirection.LONG, 100,
                List.of(new PositionLot(1, isShort ? TradeAction.STO : TradeAction.BTO, ny("2026-12-01T10:00"), 100,
                        contracts, contracts, BigDecimal.TEN, BigDecimal.TEN, BigDecimal.ZERO, BigDecimal.ZERO, null)));
    }

    static AdjustedContract adjusted(OptionPosition p, String cash) {
        return new AdjustedContract(1, 1, 9, ny("2026-12-07T09:30"), "合股 8 : 1", p.contract(), "ZEXA1", 100, "ZEXA",
                12, cash == null ? null : new BigDecimal(cash));
    }

    /** At 2026-12-28 11:05 with a fresh quote (10:45). */
    static AlertAssessment assess(OptionPosition p, AdjustedContract a, String price) {
        return assess(p, a, price, "2026-12-28T10:45", "2026-12-28T11:05");
    }

    static AlertAssessment assess(OptionPosition p, AdjustedContract a, String price, String quoted, String now) {
        Instant at = ny(now);
        return AlertAssessment.of(p, a, false,
                price == null ? null : new AlertQuote("ZEXA", new BigDecimal(price), "YAHOO", ny(quoted)),
                new AlertAssessment.Moment(at, MarketTime.toLocal(at).toLocalDate(), CALENDAR));
    }

    @ParameterizedTest
    @CsvSource({
            // session: exactly 90 minutes is not stale
            "2026-12-28T10:45, 2026-12-28T12:15, false",
            "2026-12-28T10:45, 2026-12-28T12:15:01, true",
            // from 09:30 on yesterday's close is old; before 09:30 it is the last close
            "2026-12-28T16:00, 2026-12-29T09:29:59, false",
            "2026-12-28T16:00, 2026-12-29T09:30, true",
            // from the close on: 30 minutes before it is not stale
            "2026-12-28T15:29:59, 2026-12-28T15:59:59, false",
            "2026-12-28T15:29:59, 2026-12-28T16:00, true",
            "2026-12-28T15:30, 2026-12-28T16:00, false",
            "2026-12-28T15:30, 2026-12-29T08:00, false",
            // early close 13:00, then holiday, weekend and Monday before the open
            "2026-12-24T11:29, 2026-12-24T12:59, false",
            "2026-12-24T12:29, 2026-12-24T13:00, true",
            "2026-12-24T13:00, 2026-12-24T15:00, false",
            "2026-12-24T12:30, 2026-12-25T11:00, false",
            "2026-12-24T12:29:59, 2026-12-26T11:00, true",
            "2026-12-24T12:30, 2026-12-27T11:00, false",
            "2026-12-24T12:30, 2026-12-28T09:00, false",
            // across the year: 2027-01-01 (rules) and the weekend after it
            "2026-12-31T15:30, 2027-01-03T12:00, false",
            "2026-12-31T15:29, 2027-01-04T09:00, true"})
    void quoteStale(String quoted, String now, boolean stale) {
        assertThat(new AlertQuote("ZEXA", BigDecimal.TEN, "YAHOO", ny(quoted)).stale(ny(now), CALENDAR))
                .isEqualTo(stale);
    }

    @ParameterizedTest
    @CsvSource({
            "31.50, true, 价外 1.50（5.00%）",
            // displayed as 5.00% but beyond the limit
            "31.5001, false, 价外 1.5001（5.00%）",
            "31.51, false, 价外 1.51（5.03%）",
            "30, true, 平值",
            "29.996, false, 价内 0.004（0.01%）"})
    void nearStrikeUsesTheExactValue(String price, boolean near, String label) {
        AlertAssessment a = assess(position("SHORT", 1, "2027-01-04", "30P"), null, price);
        assertThat(a.moneyness().nearStrike()).isEqualTo(near);
        assertThat(a.moneynessLabel()).isEqualTo(label);
        assertThat(a.outcome()).isEqualTo(near || label.startsWith("价内") ? Outcome.ATTENTION : Outcome.UPCOMING);
    }

    @Test
    void farShort_onlyInTheMoneyIsListed() {
        OptionPosition put = position("SHORT", 1, "2027-01-05", "47P");
        assertThat(assess(put, null, "46.99").outcome()).isEqualTo(Outcome.ATTENTION);
        assertThat(assess(put, null, "47").outcome()).isEqualTo(Outcome.NONE);
        assertThat(assess(put, null, null).outcome()).isEqualTo(Outcome.UNJUDGED_NO_QUOTE);
        String now = "2026-12-28T14:00";
        assertThat(assess(put, null, "48", "2026-12-28T10:45", now).outcome()).isEqualTo(Outcome.UNJUDGED_QUOTE_STALE);
        AlertAssessment itm = assess(put, null, "46", "2026-12-28T10:45", now);
        assertThat(itm.outcome()).isEqualTo(Outcome.ATTENTION);
        assertThat(itm.reasons()).containsExactly(AlertReason.IN_THE_MONEY);
        assertThat(itm.tags()).extracting(AlertTag::label).containsExactly("报价已过期");
        assertThat(itm.expiryFilter()).isNull();
        // a long is never listed or counted far out
        assertThat(assess(position("LONG", 1, "2027-01-05", "47P"), null, "40").outcome()).isEqualTo(Outcome.NONE);
        assertThat(assess(position("LONG", 1, "2027-01-05", "47P"), null, null).outcome()).isEqualTo(Outcome.NONE);
    }

    @Test
    void nearLong_needsAttentionOnlyOnTheDay() {
        OptionPosition call = position("LONG", 2, "2026-12-31", "47C");
        AlertAssessment a = assess(call, null, "48", "2026-12-28T10:45", "2026-12-28T14:00");
        assertThat(a.outcome()).isEqualTo(Outcome.UPCOMING);
        assertThat(a.settlement().label()).isEqualTo("若行权：付 9,400.00，买入 200 股");
        assertThat(a.settlement().note()).isEqualTo("到期时价内通常会被自动行权");
        assertThat(assess(call, null, null).outcome()).isEqualTo(Outcome.UPCOMING);
        assertThat(assess(call, null, null).moneynessLabel()).isEqualTo("没有标的报价，无法判断价内 / 价外");
        AlertAssessment today = assess(position("LONG", 1, "2026-12-28", "47P"), null, "48");
        assertThat(today.reasons()).containsExactly(AlertReason.EXPIRES_TODAY);
        assertThat(today.settlement().label()).isEqualTo("若行权：交出 100 股");
        assertThat(today.settlement().note()).isNull();
    }

    @Test
    void adjusted_cashPending_callAndPutDiffer() {
        OptionPosition call = position("SHORT", 1, "2027-01-15", "5C");
        OptionPosition put = position("SHORT", 1, "2027-01-15", "5P");
        // 12 x 42 = 504 against 500: cash still to come cannot take the call out of the money
        assertThat(assess(call, adjusted(call, null), "42").outcome()).isEqualTo(Outcome.ATTENTION);
        assertThat(assess(call, adjusted(call, null), "39").outcome()).isEqualTo(Outcome.UNJUDGED_CASH_PENDING);
        // 468 against 500: the put is in the money only until the cash is known
        assertThat(assess(put, adjusted(put, null), "39").moneyness().status()).isEqualTo(Moneyness.Status.ITM);
        assertThat(assess(put, adjusted(put, null), "39").outcome()).isEqualTo(Outcome.UNJUDGED_CASH_PENDING);
        assertThat(assess(put, adjusted(put, "5"), "39").outcome()).isEqualTo(Outcome.ATTENTION);
        assertThat(assess(put, adjusted(put, "40"), "39").outcome()).isEqualTo(Outcome.NONE);
        // a known cash of 0 is not pending
        assertThat(assess(call, adjusted(call, "0"), "39").outcome()).isEqualTo(Outcome.NONE);
        // several causes: the first in the order counts
        assertThat(assess(put, adjusted(put, null), "39", "2026-12-28T10:45", "2026-12-28T14:00").outcome())
                .isEqualTo(Outcome.UNJUDGED_QUOTE_STALE);
        assertThat(assess(put, adjusted(put, null), null).outcome()).isEqualTo(Outcome.UNJUDGED_NO_QUOTE);
        // near: cash pending is enough, for both
        for (String k : List.of("5C", "5P")) {
            OptionPosition near = position("SHORT", 2, "2026-12-31", k);
            AlertAssessment a = assess(near, adjusted(near, null), "39");
            assertThat(a.reasons()).contains(AlertReason.DELIVERABLE_CASH_PENDING);
            assertThat(a.settlement().shares()).isEqualTo(24);
            assertThat(a.settlement().cashToPay()).isEqualTo(k.equals("5P") ? new BigDecimal("1000.00") : null);
            assertThat(a.tags()).extracting(AlertTag::label).containsExactly("按交割物", "交割现金未定");
        }
    }

    @Test
    void phases_onAnEarlyCloseDay() {
        OptionPosition p = position("SHORT", 1, "2026-12-24", "20P");
        String q = "2026-12-24T12:50";
        assertThat(assess(p, null, "22", q, "2026-12-24T15:59:59").statusLabel()).isEqualTo("今天到期");
        assertThat(assess(p, null, "22", q, "2026-12-24T16:00").statusLabel()).isEqualTo("到期待确认");
        assertThat(assess(p, null, "22", q, "2026-12-24T17:29:59").phase()).isEqualTo(ExpirationPhase.TODAY_PENDING);
        AlertAssessment evening = assess(p, null, "22", q, "2026-12-24T17:30");
        assertThat(evening.statusLabel()).isEqualTo("今天到期，待处理");
        assertThat(evening.tags()).extracting(AlertTag::label).containsExactly("今天 13:00 提前收盘");
        AlertAssessment later = assess(p, null, "15", q, "2026-12-25T00:00");
        assertThat(later.statusLabel()).isEqualTo("已过期 1 天，待处理");
        assertThat(later.reasons()).containsExactly(AlertReason.EXPIRED);
        assertThat(later.moneynessLabel()).isNull();
        assertThat(later.quote()).isNull();
        assertThat(later.settlement()).isNull();
        assertThat(later.tags()).isEmpty();
    }

    @Test
    void unjudgedLabel() {
        assertThat(new Unjudged(0, 0, 0).label()).isNull();
        assertThat(new Unjudged(1, 0, 2).label()).isEqualTo("另有 3 个较远到期的空头未判断价内 / 价外：没有报价 1 个、交割现金未定 2 个");
        assertThat(new Unjudged(1, 2, 3).label())
                .isEqualTo("另有 6 个较远到期的空头未判断价内 / 价外：没有报价 1 个、报价已过期 2 个、交割现金未定 3 个");
    }

    @Test
    void priceTextIsExactWithSeparators() {
        assertThat(new AlertQuote("ZEXA", new BigDecimal("1234.5"), AlertQuote.MANUAL, ny("2026-12-28T11:05")).label())
                .isEqualTo("ZEXA 1,234.50（手动，12-28 11:05）");
        assertThat(AlertAmounts.text(new BigDecimal("0.123456"))).isEqualTo("0.123456");
    }
}
