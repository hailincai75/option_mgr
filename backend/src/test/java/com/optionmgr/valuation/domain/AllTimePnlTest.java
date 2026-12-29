package com.optionmgr.valuation.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

/** FEAT-069 rule 4: the composition of the cumulative P&L, numbers of scenario G. */
class AllTimePnlTest {

    static final PnlSummary.Breakdown REALIZED = new PnlSummary.Breakdown(group("18.40"), group("18.40"),
            group("0.00"));
    static final UnrealizedSummary UNREALIZED = new UnrealizedSummary(unrealized("-10.65"), unrealized("100.00"),
            unrealized("89.35"), null);

    static PnlSummary.Group group(String pnl) {
        return new PnlSummary.Group(1, new BigDecimal(pnl));
    }

    static UnrealizedSummary.Group unrealized(String pnl) {
        return new UnrealizedSummary.Group(new BigDecimal("0.00"), new BigDecimal(pnl), 1, 0, 0);
    }

    static NonTradeItems.Totals nonTrade(String dividends, String interest, String fees) {
        return new NonTradeItems.Totals(bd(dividends), bd(interest), bd(fees));
    }

    private static BigDecimal bd(String s) {
        return s == null ? null : new BigDecimal(s);
    }

    static String row(AllTimePnl.Row r) {
        return r.realizedPnl() + " " + r.unrealizedPnl() + " " + r.pnl();
    }

    @Test
    void withFees() {
        AllTimePnl a = AllTimePnl.of(REALIZED, UNREALIZED, nonTrade(null, null, "-25.00"));
        assertThat(row(a.option())).isEqualTo("18.40 -10.65 7.75");
        assertThat(row(a.stock())).isEqualTo("0.00 100.00 100.00");
        assertThat(row(a.beforeFees())).isEqualTo("18.40 89.35 107.75");
        assertThat(a.accountFees()).hasToString("-25.00");
        assertThat(row(a.total())).isEqualTo("18.40 89.35 82.75");
    }

    @Test
    void withoutFees_noFeeRows() {
        AllTimePnl a = AllTimePnl.of(REALIZED, UNREALIZED, NonTradeItems.Totals.NONE);
        assertThat(a.dividends()).isNull();
        assertThat(a.interest()).isNull();
        assertThat(a.beforeFees()).isNull();
        assertThat(a.accountFees()).isNull();
        assertThat(row(a.total())).isEqualTo("18.40 89.35 107.75");
    }

    @Test
    void feat068_dividendsAndInterest_onlyInTheLastColumn() {
        AllTimePnl a = AllTimePnl.of(REALIZED, UNREALIZED, nonTrade("45.00", "3.20", "-25.00"));
        assertThat(a.dividends() + " " + a.interest() + " " + a.accountFees()).isEqualTo("45.00 3.20 -25.00");
        assertThat(row(a.beforeFees())).isEqualTo("18.40 89.35 155.95");
        assertThat(row(a.total())).isEqualTo("18.40 89.35 130.95");
    }

    @Test
    void feat068_withoutFees_noBeforeFeesRow() {
        AllTimePnl a = AllTimePnl.of(REALIZED, UNREALIZED, nonTrade("45.00", null, null));
        assertThat(a.beforeFees()).isNull();
        assertThat(a.interest()).isNull();
        assertThat(row(a.total())).isEqualTo("18.40 89.35 152.75");
    }
}
