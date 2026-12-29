package com.optionmgr.trade.web;

import com.optionmgr.account.web.AccountScope;
import com.optionmgr.cash.domain.NonTradeItems;
import com.optionmgr.period.web.PeriodPart;
import com.optionmgr.period.web.PeriodQuery;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.SymbolTable;
import com.optionmgr.trade.domain.TradeFilter;
import com.optionmgr.trade.service.PnlSummaryService;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.valuation.domain.AllTimePnl;
import com.optionmgr.valuation.domain.RealizedPlusUnrealized;
import com.optionmgr.valuation.domain.UnrealizedSummary;
import com.optionmgr.valuation.service.PnlWithUnrealizedService;
import com.optionmgr.valuation.web.UnrealizedSummaryController.GroupResponse;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * FEAT-008: home overview and realized P&amp;L summary (read-only); FEAT-040 includes stock sales; FEAT-063 adds the
 * current unrealized snapshot and the all-time realized + unrealized sums to the summary; FEAT-067 adds the account
 * fees to both (new fields only); FEAT-069 adds {@code range}, the all-time composition, the full month series and the
 * symbol ranking to the summary (new fields only); FEAT-068 adds the dividends and interest to both; FEAT-070 adds the
 * table by symbol with dividends to the summary.
 */
@RestController
public class PnlSummaryController {

    private final PnlSummaryService service;
    private final PnlWithUnrealizedService withUnrealized;

    public PnlSummaryController(PnlSummaryService service, PnlWithUnrealizedService withUnrealized) {
        this.service = service;
        this.withUnrealized = withUnrealized;
    }

    /** FEAT-063: the {@code GET /api/positions/unrealized-summary} body + the last successful quote run (Q341). */
    public record UnrealizedPart(LocalDate asOfDate, GroupResponse option, GroupResponse stock, GroupResponse total,
                                 String excludedLabel, Instant quotesLastSuccessAt, String quotesLastSuccessAtLocal) {
    }

    /** FEAT-063 rule 3; {@code null} in the response when a date bound is given (Q339 A). */
    public record RealizedPlusUnrealizedPart(BigDecimal option, BigDecimal stock, BigDecimal total) {
        static RealizedPlusUnrealizedPart of(RealizedPlusUnrealized r) {
            return r == null ? null : new RealizedPlusUnrealizedPart(r.option(), r.stock(), r.total());
        }
    }

    public record CashPart(BigDecimal totalCash, BigDecimal frozenCash, BigDecimal availableCash) {
    }

    public record PnlPart(int closedCount, BigDecimal total) {
    }

    public record PositionsPart(int positionCount, BigDecimal frozenTotal, int expiringWithin7DaysCount,
                                int expiredUnprocessedCount) {
    }

    /** FEAT-040 (Q89): stock positions = symbols with shares &gt; 0; FEAT-035 ALL: distinct symbols across accounts. */
    public record StockPositionsPart(int positionCount) {
    }

    /**
     * FEAT-067 account fees (negative), FEAT-068 dividends or interest (positive); null in the response when there
     * never was one.
     */
    public record NonTradePart(BigDecimal total, BigDecimal currentMonth) {
        static NonTradePart of(NonTradeItems.Overview o) {
            return o == null ? null : new NonTradePart(o.total(), o.currentMonth());
        }
    }

    public record DashboardResponse(String asOfDate, String currentMonth, CashPart cash, PnlPart realizedPnl,
                                    PnlPart currentMonthRealizedPnl, PositionsPart positions,
                                    StockPositionsPart stockPositions, NonTradePart dividends,
                                    NonTradePart interest, NonTradePart accountFees) {
    }

    /** FEAT-040 (Q91): count and realized P&amp;L of one record type. */
    public record TypePart(int closedCount, BigDecimal realizedPnl) {
        static TypePart of(PnlSummary.Group g) {
            return new TypePart(g.closedCount(), g.realizedPnl());
        }
    }

    /** FEAT-069: one row of the composition of the cumulative P&amp;L. */
    public record PnlRow(BigDecimal realizedPnl, BigDecimal unrealizedPnl, BigDecimal pnl) {
        static PnlRow of(AllTimePnl.Row r) {
            return r == null ? null : new PnlRow(r.realizedPnl(), r.unrealizedPnl(), r.pnl());
        }
    }

    /** FEAT-069: all-time values whatever the range; {@code beforeFees} / {@code accountFees} null without fees,
     *  {@code dividends} / {@code interest} (FEAT-068) null without any. */
    public record AllTimePart(PnlRow option, PnlRow stock, BigDecimal dividends, BigDecimal interest,
                              PnlRow beforeFees, BigDecimal accountFees, PnlRow total) {
        static AllTimePart of(AllTimePnl a) {
            return new AllTimePart(PnlRow.of(a.option()), PnlRow.of(a.stock()), a.dividends(), a.interest(),
                    PnlRow.of(a.beforeFees()), a.accountFees(), PnlRow.of(a.total()));
        }
    }

    public record SymbolRow(String symbol, int closedCount, BigDecimal realizedPnl, TypePart option, TypePart stock) {
        static SymbolRow of(PnlSummary.SymbolGroup g) {
            PnlSummary.Breakdown b = g.breakdown();
            return new SymbolRow(g.symbol(), b.all().closedCount(), b.all().realizedPnl(), TypePart.of(b.option()),
                    TypePart.of(b.stock()));
        }
    }

    /** FEAT-070: {@code symbol} null = dividends without a symbol; {@code dividends} null without any. */
    public record SymbolTableRow(String symbol, int closedCount, BigDecimal realizedPnl, TypePart option,
                                 TypePart stock, BigDecimal dividends) {
        static SymbolTableRow of(SymbolTable.Row r) {
            PnlSummary.Breakdown b = r.breakdown();
            return new SymbolTableRow(r.symbol(), b.all().closedCount(), b.all().realizedPnl(),
                    TypePart.of(b.option()), TypePart.of(b.stock()), r.dividends());
        }
    }

    public record MonthRow(String month, int closedCount, BigDecimal realizedPnl, TypePart option, TypePart stock) {
        static MonthRow of(PnlSummary.MonthGroup g) {
            PnlSummary.Breakdown b = g.breakdown();
            return new MonthRow(g.month().toString(), b.all().closedCount(), b.all().realizedPnl(),
                    TypePart.of(b.option()), TypePart.of(b.stock()));
        }
    }

    /**
     * FEAT-067: {@code accountFees} is negative; it and {@code realizedPlusUnrealizedAfterFees} are null without fees
     * in the range. FEAT-068: {@code dividends} / {@code interest} are positive, null without any in the range.
     * FEAT-069: {@code startDate} / {@code endDate} are the filter actually used, {@code period} the effective dates;
     * {@code monthSeries} is {@code byMonth} ascending with the empty months, {@code symbolRanking} is
     * {@code bySymbol} by P&amp;L. FEAT-070: {@code symbolTable} is {@code symbolRanking} with the dividends of the
     * range and the symbols with dividends only.
     */
    public record PnlSummaryResponse(String startDate, String endDate, int closedCount, BigDecimal realizedPnlTotal,
                                     TypePart option, TypePart stock, List<SymbolRow> bySymbol,
                                     List<MonthRow> byMonth, UnrealizedPart unrealized,
                                     RealizedPlusUnrealizedPart realizedPlusUnrealized, BigDecimal dividends,
                                     BigDecimal interest, BigDecimal accountFees,
                                     BigDecimal realizedPlusUnrealizedAfterFees, PeriodPart period,
                                     AllTimePart allTime, List<MonthRow> monthSeries,
                                     List<SymbolRow> symbolRanking, List<SymbolTableRow> symbolTable) {
    }

    @GetMapping("/api/dashboard")
    public DashboardResponse dashboard(AccountScope account) {
        PnlSummaryService.Dashboard d = service.dashboard(account.ids());
        return new DashboardResponse(d.asOfDate().toString(), d.currentMonth().toString(),
                new CashPart(d.cash().total(), d.cash().frozen(), d.cash().available()),
                new PnlPart(d.realized().closedCount(), d.realized().realizedPnl()),
                new PnlPart(d.currentMonthRealized().closedCount(), d.currentMonthRealized().realizedPnl()),
                new PositionsPart(d.positionCount(), d.frozenTotal(), d.expiringWithin7DaysCount(),
                        d.expiredUnprocessedCount()),
                new StockPositionsPart(d.stockPositionCount()), NonTradePart.of(d.dividends()),
                NonTradePart.of(d.interest()), NonTradePart.of(d.accountFees()));
    }

    @GetMapping("/api/pnl-summary")
    public PnlSummaryResponse summary(AccountScope account, @RequestParam(required = false) String range,
                                      @RequestParam(required = false) String startDate,
                                      @RequestParam(required = false) String endDate) {
        PnlWithUnrealizedService.Result r;
        if (range == null || range.isBlank()) {
            // Same parsing / validation / error shapes as FEAT-002 and FEAT-006 (only the date range is used).
            TradeFilter f = TradeListQuery.parse(null, null, null, null, null, startDate, endDate, 1, 20);
            r = withUnrealized.summary(account.ids(), null, f.startDate(), f.endDate());
        } else {
            PeriodQuery q = PeriodQuery.parse(range, startDate, endDate, null);
            r = withUnrealized.summary(account.ids(), q.type(), q.startDate(), q.endDate());
        }
        PnlSummary s = r.realized();
        PnlSummary.Breakdown t = s.total();
        UnrealizedSummary u = r.unrealized().totals();
        UnrealizedPart unrealized = new UnrealizedPart(r.unrealized().asOfDate(), GroupResponse.of(u.option()),
                GroupResponse.of(u.stock()), GroupResponse.of(u.total()), u.excludedLabel(),
                r.quotesLastSuccessAt(), QuoteViews.local(r.quotesLastSuccessAt()));
        return new PnlSummaryResponse(r.range().startDate() == null ? null : r.range().startDate().toString(),
                r.range().endDate() == null ? null : r.range().endDate().toString(),
                t.all().closedCount(), t.all().realizedPnl(),
                TypePart.of(t.option()), TypePart.of(t.stock()),
                s.bySymbol().stream().map(SymbolRow::of).toList(), s.byMonth().stream().map(MonthRow::of).toList(),
                unrealized, RealizedPlusUnrealizedPart.of(r.realizedPlusUnrealized()), r.nonTrade().dividends(),
                r.nonTrade().interest(), r.nonTrade().accountFees(), r.afterFees(),
                PeriodPart.of(r.period()), AllTimePart.of(r.allTime()),
                r.monthSeries().stream().map(MonthRow::of).toList(),
                s.symbolRanking().stream().map(SymbolRow::of).toList(),
                r.symbolTable().rows().stream().map(SymbolTableRow::of).toList());
    }
}
