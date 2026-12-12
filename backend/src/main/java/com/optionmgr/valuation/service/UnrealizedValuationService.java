package com.optionmgr.valuation.service;

import com.optionmgr.quote.domain.ContractStatus;
import com.optionmgr.quote.domain.OptionState;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.stock.domain.StockPosition;
import com.optionmgr.stock.service.StockPositionService;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.service.OptionPositionService;
import com.optionmgr.valuation.domain.GreeksSummary;
import com.optionmgr.valuation.domain.GreeksValuation;
import com.optionmgr.valuation.domain.LotValuation;
import com.optionmgr.valuation.domain.RowGreeks;
import com.optionmgr.valuation.domain.RowValuation;
import com.optionmgr.valuation.domain.UnrealizedSummary;
import com.optionmgr.valuation.domain.UnrealizedValuation;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.valuation.domain.ValuationSource;
import com.optionmgr.valuation.domain.ValuationStatus;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-017: values position rows with the FEAT-016 displayed mark / price. The position endpoints call the static
 * row methods while building their rows; the summary endpoint uses {@link #summary(long)} — same code, so the totals
 * equal the sums of the OK rows.
 */
@Service
public class UnrealizedValuationService {

    private final OptionPositionService options;
    private final StockPositionService stocks;
    private final QuoteQueryService quotes;

    public UnrealizedValuationService(OptionPositionService options, StockPositionService stocks,
                                      QuoteQueryService quotes) {
        this.options = options;
        this.stocks = stocks;
        this.quotes = quotes;
    }

    /**
     * FEAT-062: everything a position row shows about its value.
     *
     * @param quote                       the row's {@code optionQuote} (an adjusted contract: manual mark only)
     * @param source                      null unless the row is OK
     * @param label                       adjusted contracts only: 按交割物估值 (、交割现金未定) / 手动 mark
     * @param deliverableValuePerContract DELIVERABLE only: value per contract, HALF_UP 2
     */
    public record OptionRowValue(QuoteViews.OptionQuote quote, RowValuation row, List<RowValuation> lots,
                                 ValuationSource source, String label, BigDecimal deliverableValuePerContract,
                                 RowGreeks greeks) {
    }

    /**
     * FEAT-017 / 018 / 048 / 062: the valuation, lots and Greeks of one option row. An ordinary contract uses its
     * quote; an adjusted contract ({@code adjusted} not null) is EXPIRED_PENDING, else valued by its manual mark, else
     * by its deliverable at the deliverable symbol's displayed price, else NO_QUOTE; it has no Greeks.
     */
    public static OptionRowValue optionRow(OptionPosition p, AdjustedContract adjusted, LocalDate today,
                                           QuoteViews.QuoteBook book) {
        boolean longPosition = p.direction() == PositionDirection.LONG;
        if (adjusted == null) {
            QuoteViews.OptionQuote quote = book.option(p.contract());
            RowValuation row = option(p, today, quote);
            ValuationSource source = row.status() != ValuationStatus.OK ? null
                    : quote.manual() ? ValuationSource.MANUAL_MARK : ValuationSource.QUOTE;
            return new OptionRowValue(quote, row, optionLots(p, row, quote), source, null, null,
                    greeks(p, today, quote, book.stored(p.contract())));
        }
        QuoteViews.OptionQuote quote = adjustedQuote(book.option(p.contract()));
        RowGreeks greeks = GreeksValuation.notApplicable();
        List<LotValuation.OptionLotSize> sizes = p.lots().stream()
                .map(l -> new LotValuation.OptionLotSize(l.remainingContracts(), l.remainingNetAmount())).toList();
        if (p.contract().expirationDate().isBefore(today) || quote.mark() != null) {
            // EXPIRED_PENDING (whatever the mark) or the manual mark x multiplier
            RowValuation row = option(p, today, quote);
            ValuationSource source = row.status() == ValuationStatus.OK ? ValuationSource.MANUAL_MARK : null;
            return new OptionRowValue(quote, row, optionLots(p, row, quote), source,
                    source == null ? null : "手动 mark", null, greeks);
        }
        QuoteViews.UnderlyingQuote underlying = book.underlying(adjusted.deliverableSymbol());
        BigDecimal price = underlying == null ? null : underlying.price();
        if (price == null) {
            RowValuation row = option(p, today, quote);
            return new OptionRowValue(quote, row, optionLots(p, row, quote), null, null, null, greeks);
        }
        // a unit of one contract: value per contract x contracts (multiplier 1)
        BigDecimal value = adjusted.valuePerContract(price);
        RowValuation row = UnrealizedValuation.option(longPosition, p.contracts(), 1, p.openingNetTotal(),
                p.contract().expirationDate(), today, value);
        List<RowValuation> lots = LotValuation.optionLots(row, longPosition, 1, value, sizes);
        return new OptionRowValue(quote, row, lots, ValuationSource.DELIVERABLE,
                adjusted.cashPending() ? "按交割物估值、交割现金未定" : "按交割物估值",
                AdjustedContract.displayValue(value), greeks);
    }

    /** FEAT-062: an adjusted contract has no automatic quote; only its manual mark is kept. */
    static QuoteViews.OptionQuote adjustedQuote(QuoteViews.OptionQuote q) {
        boolean manual = q != null && q.manual();
        return new QuoteViews.OptionQuote(null, null, manual ? q.mark() : null, null, null, null, null, null,
                ContractStatus.NEVER_QUOTED, null, manual, manual ? q.manualEnteredAt() : null,
                manual ? q.manualEnteredAtLocal() : null, false, null, null, null);
    }

    /** One option row; {@code quote} is the row's {@code optionQuote}. */
    public static RowValuation option(OptionPosition p, LocalDate today, QuoteViews.OptionQuote quote) {
        return UnrealizedValuation.option(p.direction() == PositionDirection.LONG, p.contracts(), p.multiplier(),
                p.openingNetTotal(), p.contract().expirationDate(), today, quote == null ? null : quote.mark());
    }

    /**
     * FEAT-018: IV / Greeks of one option row. {@code quote} is the row's {@code optionQuote} (decides "never quoted",
     * index contracts included, and the manual flag / quote time); {@code stored} holds the stored CBOE values.
     */
    public static RowGreeks greeks(OptionPosition p, LocalDate today, QuoteViews.OptionQuote quote,
                                   OptionState stored) {
        GreeksValuation.Quote q = GreeksValuation.Quote.NONE;
        if (quote != null && quote.contractStatus() != ContractStatus.NEVER_QUOTED && stored != null) {
            q = new GreeksValuation.Quote(true, quote.manual(), quote.quoteTime(), stored.iv(), stored.delta(),
                    stored.gamma(), stored.theta(), stored.vega(), stored.source());
        } else if (quote != null) {
            q = new GreeksValuation.Quote(false, quote.manual(), quote.quoteTime(), null, null, null, null, null);
        }
        return GreeksValuation.option(p.direction() == PositionDirection.LONG, p.contracts(), p.multiplier(),
                p.contract().expirationDate(), today, q);
    }

    /**
     * FEAT-048: the lots of one option row (same order as {@code p.lots()}, FIFO); {@code row} is the row's
     * {@link #option} valuation with the same {@code quote}.
     */
    public static List<RowValuation> optionLots(OptionPosition p, RowValuation row, QuoteViews.OptionQuote quote) {
        return LotValuation.optionLots(row, p.direction() == PositionDirection.LONG, p.multiplier(),
                quote == null ? null : quote.mark(), p.lots().stream()
                        .map(l -> new LotValuation.OptionLotSize(l.remainingContracts(), l.remainingNetAmount()))
                        .toList());
    }

    /**
     * FEAT-048: the lots of one stock row (same order as {@code p.lots()}, FIFO); {@code row} is the row's
     * {@link #stock} valuation with the same {@code quote}.
     */
    public static List<RowValuation> stockLots(StockPosition p, RowValuation row, QuoteViews.UnderlyingQuote quote) {
        return LotValuation.stockLots(row, quote == null ? null : quote.price(), p.lots().stream()
                .map(l -> new LotValuation.StockLotSize(l.remainingShares(), l.remainingCost())).toList());
    }

    /** One stock row; {@code quote} is the row's {@code quote}. */
    public static RowValuation stock(StockPosition p, QuoteViews.UnderlyingQuote quote) {
        return UnrealizedValuation.stock(p.shares(), p.totalCost(), quote == null ? null : quote.price());
    }

    public record Summary(LocalDate asOfDate, UnrealizedSummary totals) {
    }

    /** All current positions of the account (no filter, Q158). */
    @Transactional(readOnly = true)
    public Summary summary(long accountId) {
        return summary(List.of(accountId));
    }

    /**
     * FEAT-035 (Q216): totals over several accounts = the totals of all their rows, each row valued exactly as in its
     * own account; one clock reading and one {@code QuoteBook} for all accounts.
     */
    @Transactional(readOnly = true)
    public Summary summary(List<Long> accountIds) {
        List<OptionPositionService.PositionSummary> summaries = options.currentPositions(accountIds);
        QuoteViews.QuoteBook book = quotes.book();
        List<RowValuation> optionRows = new ArrayList<>();
        List<RowValuation> stockRows = new ArrayList<>();
        for (int i = 0; i < accountIds.size(); i++) {
            OptionPositionService.PositionSummary s = summaries.get(i);
            s.positions().forEach(p -> optionRows.add(optionRow(p, s.adjusted(p), s.asOfDate(), book).row()));
            stocks.currentPositions(accountIds.get(i))
                    .forEach(p -> stockRows.add(stock(p, book.underlying(p.symbol()))));
        }
        LocalDate asOfDate = summaries.isEmpty() ? null : summaries.get(0).asOfDate();
        return new Summary(asOfDate, UnrealizedSummary.of(optionRows, stockRows));
    }

    public record GreeksSummaryResult(LocalDate asOfDate, GreeksSummary summary) {
    }

    /**
     * FEAT-019: Greeks per underlying and for the account. All current positions (no filter, Q174); each option row
     * goes through {@link #greeks} with one {@code QuoteBook}, exactly as the position rows do.
     */
    @Transactional(readOnly = true)
    public GreeksSummaryResult greeksSummary(long accountId) {
        return greeksSummary(List.of(accountId));
    }

    /**
     * FEAT-047 (Q224 Greeks B, Q233 A): Greeks per underlying over several accounts — every account's option rows
     * (each through the same {@link #greeks}) and the summed shares per symbol go into one {@link GreeksSummary}, so a
     * symbol held in several accounts is one group and its dollar exposure is the merged net delta times the price,
     * rounded once. One clock reading and one {@code QuoteBook} for all accounts.
     */
    @Transactional(readOnly = true)
    public GreeksSummaryResult greeksSummary(List<Long> accountIds) {
        List<OptionPositionService.PositionSummary> summaries = options.currentPositions(accountIds);
        QuoteViews.QuoteBook book = quotes.book();
        List<GreeksSummary.OptionRow> rows = new ArrayList<>();
        Map<String, Long> shares = new HashMap<>();
        for (int i = 0; i < accountIds.size(); i++) {
            OptionPositionService.PositionSummary s = summaries.get(i);
            // FEAT-062: an adjusted contract goes into its deliverable symbol's group, without Greeks
            s.positions().forEach(p -> rows.add(new GreeksSummary.OptionRow(s.deliverableSymbol(p),
                    optionRow(p, s.adjusted(p), s.asOfDate(), book).greeks())));
            for (StockPosition p : stocks.currentPositions(accountIds.get(i))) {
                shares.merge(p.symbol(), p.shares(), Long::sum);
            }
        }
        GreeksSummary summary = GreeksSummary.of(rows, shares, symbol -> {
            QuoteViews.UnderlyingQuote q = book.underlying(symbol);
            return q == null ? GreeksSummary.Underlying.NONE : new GreeksSummary.Underlying(q.price(), q.manual());
        });
        LocalDate asOfDate = summaries.isEmpty() ? null : summaries.get(0).asOfDate();
        return new GreeksSummaryResult(asOfDate, summary);
    }
}
