package com.optionmgr.trade.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** FEAT-070 rule 2: the rows of the table by symbol and their order. Fictional tickers. */
class SymbolTableTest {

    static PnlSummary.Entry e(ClosedRecordType type, String symbol, String pnl) {
        return new PnlSummary.Entry(type, symbol, Instant.parse("2026-12-17T15:00:00Z"), new BigDecimal(pnl));
    }

    static final List<PnlSummary.SymbolGroup> RANKING = PnlSummary.of(List.of(
            e(ClosedRecordType.STOCK, "QRTV", "30.00"), e(ClosedRecordType.OPTION, "ZEXA", "68.70"))).symbolRanking();

    static Map<String, BigDecimal> dividends(String... symbolAndAmount) {
        Map<String, BigDecimal> m = new HashMap<>();
        for (int i = 0; i < symbolAndAmount.length; i += 2) {
            m.put(symbolAndAmount[i], new BigDecimal(symbolAndAmount[i + 1]));
        }
        return m;
    }

    static List<String> rows(List<PnlSummary.SymbolGroup> ranking, Map<String, BigDecimal> dividends) {
        return SymbolTable.of(ranking, dividends).rows().stream().map(r -> r.symbol() + " "
                + r.breakdown().all().closedCount() + " " + r.breakdown().all().realizedPnl() + " " + r.dividends())
                .toList();
    }

    @Test
    void closedFirst_thenDividendsOnly_thenWithoutSymbol() {
        assertThat(rows(RANKING, dividends("ZEXA", "45.00", "QRTV", "12.00", "MNOX", "8.00", null, "5.00")))
                .containsExactly("ZEXA 1 68.70 45.00", "QRTV 1 30.00 12.00", "MNOX 0 0.00 8.00", "null 0 0.00 5.00");
        // a dividend changes neither the order nor the numbers of the symbols with closed records
        assertThat(rows(RANKING, dividends("QRTV", "999.00")))
                .containsExactly("ZEXA 1 68.70 null", "QRTV 1 30.00 999.00");
    }

    @Test
    void dividendsOnly_highestFirst_tiesBySymbol_withoutSymbolAlwaysLast() {
        assertThat(rows(List.of(), dividends("MNOX", "8.00", "ZEXA", "8.00", "BBBQ", "9.50", "AAAQ", "8.00",
                "TOPQ", "10.00", null, "100.00")))
                .containsExactly("TOPQ 0 0.00 10.00", "BBBQ 0 0.00 9.50", "AAAQ 0 0.00 8.00", "MNOX 0 0.00 8.00",
                        "ZEXA 0 0.00 8.00", "null 0 0.00 100.00");
        assertThat(rows(List.of(), dividends(null, "5.00"))).containsExactly("null 0 0.00 5.00");
    }

    @Test
    void withoutDividends_itIsTheRanking() {
        assertThat(SymbolTable.of(RANKING, Map.of()).rows())
                .isEqualTo(RANKING.stream().map(g -> new SymbolTable.Row(g.symbol(), g.breakdown(), null)).toList());
        assertThat(rows(List.of(), Map.of())).isEmpty();
    }
}
