package com.optionmgr.stock.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** FEAT-059: cost per share of a lot = remaining cost / remaining shares, HALF_UP to 4 decimals (Q88). */
class StockLotTest {

    @ParameterizedTest
    @CsvSource({
            "100, 950.00, 9.5000",
            "150, 1250.65, 8.3377", // 8.337666...
            "3, 25.01, 8.3367", // 8.336666...
            "80, 700.00, 8.7500",
            "800, 1.00, 0.0013", // 0.00125: HALF_UP
            "100, 0.00, 0.0000"
    })
    void costPerShareUsesTheRemainder(int shares, String cost, String expected) {
        // the original shares / cost must not matter
        StockLot lot = new StockLot(1, StockTradeType.BUY, Instant.parse("2026-11-03T15:00:00Z"), 1000,
                new BigDecimal("99999.99"), shares, new BigDecimal(cost), null);
        assertThat(lot.costPerShare()).hasToString(expected);
    }
}
