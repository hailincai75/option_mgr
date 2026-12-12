package com.optionmgr.stock.web;

import com.optionmgr.account.domain.AccountRows;
import com.optionmgr.account.web.AccountScope;
import com.optionmgr.stock.domain.StockLot;
import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.service.StockPositionService;
import com.optionmgr.stock.web.StockTradeDtos.StockLotResponse;
import com.optionmgr.stock.web.StockTradeDtos.StockPositionResponse;
import com.optionmgr.stock.web.StockTradeDtos.StockPositionsResponse;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.trade.service.CoverageService;
import com.optionmgr.valuation.domain.RowValuation;
import com.optionmgr.valuation.service.UnrealizedValuationService;
import java.util.ArrayList;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * FEAT-011 current stock positions (with FIFO lots) of the account; FEAT-035: of all accounts with
 * {@code X-Account-Id: ALL} (one row per account + symbol, by symbol then account id; {@code positionCount} counts
 * distinct symbols).
 */
@RestController
@RequestMapping("/api/stock-positions")
public class StockPositionController {

    private final StockPositionService positions;
    private final CoverageService coverage;
    private final QuoteQueryService quotes;

    public StockPositionController(StockPositionService positions, CoverageService coverage, QuoteQueryService quotes) {
        this.positions = positions;
        this.coverage = coverage;
        this.quotes = quotes;
    }

    @GetMapping
    public StockPositionsResponse list(AccountScope scope) {
        QuoteViews.QuoteBook book = quotes.book();
        List<AccountRows.Row<StockPositionService.PositionRow>> rows = new ArrayList<>();
        for (AccountScope.Member m : scope.accounts()) {
            positions.currentRows(m.id()).forEach(p -> rows.add(new AccountRows.Row<>(m.id(), m.name(), p)));
        }
        List<StockPositionResponse> items = AccountRows.sorted(rows,
                        java.util.Comparator.comparing(StockPositionService.PositionRow::symbol)).stream()
                .map(r -> r.value().position() == null ? fractionOnly(r, book)
                        : toResponse(r, coverage.coveredShares(r.accountId(), r.value().symbol()), book)).toList();
        // FEAT-035: positionCount = distinct symbols (the same symbol held in two accounts counts 1; rows stay split);
        // FEAT-028: only symbols with shares > 0 (a row with only a pending fractional share is not counted).
        int symbolCount = (int) items.stream().filter(i -> i.shares() > 0).map(StockPositionResponse::symbol)
                .distinct().count();
        return new StockPositionsResponse(symbolCount, items);
    }

    /** FEAT-028: a symbol with no shares left, only pending fractional shares. */
    private static StockPositionResponse fractionOnly(AccountRows.Row<StockPositionService.PositionRow> row,
                                                      QuoteViews.QuoteBook book) {
        StockPositionService.PositionRow p = row.value();
        QuoteViews.UnderlyingQuote quote = book.underlying(p.symbol());
        RowValuation v = com.optionmgr.valuation.domain.UnrealizedValuation.stock(0, com.optionmgr.common.money.Money.ZERO,
                quote == null ? null : quote.price());
        return new StockPositionResponse(row.accountId(), row.accountName(), p.symbol(), 0, 0, 0,
                com.optionmgr.common.money.Money.ZERO, null, 0, List.of(), quote, v.marketValue(), v.unrealizedPnl(),
                v.percent(), v.status(), v.label(), pendingTotal(p), pending(p));
    }

    private static java.math.BigDecimal pendingTotal(StockPositionService.PositionRow p) {
        if (p.pendingFractions().isEmpty()) {
            return null;
        }
        // exact sum of the fractions, then 4 decimals HALF_UP
        java.math.BigDecimal sum = java.math.BigDecimal.ZERO;
        for (com.optionmgr.stock.domain.SplitOutcome o : p.pendingFractions()) {
            com.optionmgr.stock.domain.FractionalShares f = o.fraction().orElseThrow().shares();
            sum = sum.add(java.math.BigDecimal.valueOf(f.numerator())
                    .divide(java.math.BigDecimal.valueOf(f.denominator()), 20, java.math.RoundingMode.HALF_UP));
        }
        return sum.setScale(com.optionmgr.stock.domain.FractionalShares.DISPLAY_SCALE, java.math.RoundingMode.HALF_UP);
    }

    private static List<StockSplitDtos.PendingFractionResponse> pending(StockPositionService.PositionRow p) {
        return p.pendingFractions().stream().map(StockSplitDtos.PendingFractionResponse::of).toList();
    }

    private static StockPositionResponse toResponse(AccountRows.Row<StockPositionService.PositionRow> row, long covered,
                                                    QuoteViews.QuoteBook book) {
        StockPosition p = row.value().position();
        QuoteViews.UnderlyingQuote quote = book.underlying(p.symbol());
        RowValuation v = UnrealizedValuationService.stock(p, quote);
        List<RowValuation> lotValues = UnrealizedValuationService.stockLots(p, v, quote);
        List<StockLotResponse> lots = new ArrayList<>(p.lots().size());
        for (int i = 0; i < p.lots().size(); i++) {
            lots.add(toLot(p.lots().get(i), lotValues.get(i)));
        }
        return new StockPositionResponse(row.accountId(), row.accountName(), p.symbol(), p.shares(), covered,
                p.shares() - covered, p.totalCost(), p.averageCost(), p.lots().size(),
                lots, quote,
                v.marketValue(), v.unrealizedPnl(), v.percent(), v.status(), v.label(),
                pendingTotal(row.value()), pending(row.value()));
    }

    private static StockLotResponse toLot(StockLot l, RowValuation v) {
        return new StockLotResponse(l.sourceId(), l.type(), l.tradedAt(), StockTradeController.local(l.tradedAt()),
                StockTradeController.transferDate(l.type(), l.tradedAt()), l.originalShares(), l.remainingShares(),
                l.originalCost(), l.remainingCost(), l.costPerShare(), l.note(), v.marketValue(), v.unrealizedPnl(),
                v.percent(), v.status(), v.label(),
                l.adjustments().stream().map(StockSplitDtos.SplitAdjustmentResponse::of).toList());
    }
}
