package com.optionmgr.valuation.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.trade.domain.PnlSummary;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

/** FEAT-063 rule 3 / Q339: realized + current unrealized; scenario U of the requirement (fictional tickers). */
class RealizedPlusUnrealizedTest {

    private static PnlSummary.Breakdown realized(String option, String stock, String all) {
        return new PnlSummary.Breakdown(new PnlSummary.Group(2, new BigDecimal(all)),
                new PnlSummary.Group(1, new BigDecimal(option)), new PnlSummary.Group(1, new BigDecimal(stock)));
    }

    private static UnrealizedSummary.Group group(String pnl) {
        return new UnrealizedSummary.Group(new BigDecimal("0.00"), new BigDecimal(pnl), 1, 0, 0);
    }

    private static UnrealizedSummary unrealized(String option, String stock, String total) {
        return new UnrealizedSummary(group(option), group(stock), group(total), "1 个持仓无报价，未计入");
    }

    @Test
    void sumsOptionStockAndTotal() {
        RealizedPlusUnrealized r = RealizedPlusUnrealized.of(realized("-180.00", "150.00", "-30.00"),
                unrealized("90.00", "200.00", "290.00"), true);
        assertThat(r.option()).hasToString("-90.00");
        assertThat(r.stock()).hasToString("350.00");
        assertThat(r.total()).hasToString("260.00");
    }

    @Test
    void closingAtTheMarkKeepsTheSum() {
        // AC 7: BTC P1 at 320.00 moves +90.00 from unrealized to realized
        RealizedPlusUnrealized r = RealizedPlusUnrealized.of(realized("-90.00", "150.00", "60.00"),
                unrealized("0.00", "200.00", "200.00"), true);
        assertThat(r.total()).hasToString("260.00");
        assertThat(r.option()).hasToString("-90.00");
    }

    @Test
    void feat067_totalAfterFees() {
        RealizedPlusUnrealized r = RealizedPlusUnrealized.of(realized("68.70", "0.00", "68.70"),
                unrealized("0.00", "100.00", "100.00"), true);
        assertThat(r.totalAfterFees(AllTimePnlTest.nonTrade(null, null, "-25.00"))).hasToString("143.70");
        assertThat(r.total()).hasToString("168.70");
        assertThat(r.totalAfterFees(NonTradeItems.Totals.NONE)).isNull();
        // FEAT-068: with dividends and interest, but still only with fees
        assertThat(r.totalAfterFees(AllTimePnlTest.nonTrade("45.00", "3.20", "-25.00"))).hasToString("191.90");
        assertThat(r.totalAfterFees(AllTimePnlTest.nonTrade("45.00", "3.20", null))).isNull();
    }

    @Test
    void q339_nullWhenADateRangeIsSelected() {
        assertThat(RealizedPlusUnrealized.of(realized("-180.00", "0.00", "-180.00"),
                unrealized("90.00", "200.00", "290.00"), false)).isNull();
    }
}
