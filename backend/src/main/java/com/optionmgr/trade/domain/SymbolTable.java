package com.optionmgr.trade.domain;

import com.optionmgr.trade.domain.PnlSummary.Breakdown;
import com.optionmgr.trade.domain.PnlSummary.SymbolGroup;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * FEAT-070 (Q369): realized P&amp;L and dividends by symbol. First the symbols with closed records, in the order of
 * {@link PnlSummary#symbolRanking()} and with the same numbers; then the symbols with dividends only, highest first,
 * ties by symbol ascending; last the dividends without a symbol. Pure Java.
 */
public record SymbolTable(List<Row> rows) {

    /**
     * @param symbol    null = the dividends entered without a symbol
     * @param breakdown realized P&amp;L without dividends; {@link Breakdown#EMPTY} for a symbol with dividends only
     * @param dividends null without dividends
     */
    public record Row(String symbol, Breakdown breakdown, BigDecimal dividends) {
    }

    /** @param dividends by symbol; the {@code null} key holds the dividends without a symbol */
    public static SymbolTable of(List<SymbolGroup> ranking, Map<String, BigDecimal> dividends) {
        Map<String, BigDecimal> rest = new HashMap<>(dividends);
        List<Row> rows = new ArrayList<>();
        for (SymbolGroup g : ranking) {
            rows.add(new Row(g.symbol(), g.breakdown(), rest.remove(g.symbol())));
        }
        BigDecimal withoutSymbol = rest.remove(null);
        rest.entrySet().stream()
                .sorted(Map.Entry.<String, BigDecimal>comparingByValue(Comparator.reverseOrder())
                        .thenComparing(Map.Entry.comparingByKey()))
                .forEach(e -> rows.add(new Row(e.getKey(), Breakdown.EMPTY, e.getValue())));
        if (withoutSymbol != null) {
            rows.add(new Row(null, Breakdown.EMPTY, withoutSymbol));
        }
        return new SymbolTable(List.copyOf(rows));
    }
}
