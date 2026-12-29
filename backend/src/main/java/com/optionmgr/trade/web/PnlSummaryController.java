package com.optionmgr.trade.web;

import com.optionmgr.account.web.AccountScope;
import com.optionmgr.cash.domain.AccountFees;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.domain.TradeFilter;
import com.optionmgr.trade.service.PnlSummaryService;
import com.optionmgr.quote.service.QuoteViews;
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
 * current unrealized snapshot and the all-time realized + unrealized sums to the summary; FEAT-067 adds the account fees
 * to both (new fields only).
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

    /** FEAT-067: account fees, negative; null in the response when there never was one. */
    public record AccountFeesPart(BigDecimal total, BigDecimal currentMonth) {
        static AccountFeesPart of(AccountFees.Overview o) {
            return o == null ? null : new AccountFeesPart(o.total(), o.currentMonth());
        }
    }

    public record DashboardResponse(String asOfDate, String currentMonth, CashPart cash, PnlPart realizedPnl,
                                    PnlPart currentMonthRealizedPnl, PositionsPart positions,
                                    StockPositionsPart stockPositions, AccountFeesPart accountFees) {
    }

    /** FEAT-040 (Q91): count and realized P&amp;L of one record type. */
    public record TypePart(int closedCount, BigDecimal realizedPnl) {
        static TypePart of(PnlSummary.Group g) {
            return new TypePart(g.closedCount(), g.realizedPnl());
        }
    }

    public record SymbolRow(String symbol, int closedCount, BigDecimal realizedPnl, TypePart option, TypePart stock) {
    }

    public record MonthRow(String month, int closedCount, BigDecimal realizedPnl, TypePart option, TypePart stock) {
    }

    /** FEAT-067: {@code accountFees} is negative; both new fields are null without fees in the range. */
    public record PnlSummaryResponse(String startDate, String endDate, int closedCount, BigDecimal realizedPnlTotal,
                                     TypePart option, TypePart stock, List<SymbolRow> bySymbol,
                                     List<MonthRow> byMonth, UnrealizedPart unrealized,
                                     RealizedPlusUnrealizedPart realizedPlusUnrealized, BigDecimal accountFees,
                                     BigDecimal realizedPlusUnrealizedAfterFees) {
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
                new StockPositionsPart(d.stockPositionCount()), AccountFeesPart.of(d.accountFees()));
    }

    @GetMapping("/api/pnl-summary")
    public PnlSummaryResponse summary(AccountScope account, @RequestParam(required = false) String startDate,
                                      @RequestParam(required = false) String endDate) {
        // Same parsing / validation / error shapes as FEAT-002 and FEAT-006 (only the date range is used).
        TradeFilter f = TradeListQuery.parse(null, null, null, null, null, startDate, endDate, 1, 20);
        PnlWithUnrealizedService.Result r = withUnrealized.summary(account.ids(), f.startDate(), f.endDate());
        PnlSummary s = r.realized();
        PnlSummary.Breakdown t = s.total();
        UnrealizedSummary u = r.unrealized().totals();
        UnrealizedPart unrealized = new UnrealizedPart(r.unrealized().asOfDate(), GroupResponse.of(u.option()),
                GroupResponse.of(u.stock()), GroupResponse.of(u.total()), u.excludedLabel(),
                r.quotesLastSuccessAt(), QuoteViews.local(r.quotesLastSuccessAt()));
        return new PnlSummaryResponse(f.startDate() == null ? null : f.startDate().toString(),
                f.endDate() == null ? null : f.endDate().toString(), t.all().closedCount(), t.all().realizedPnl(),
                TypePart.of(t.option()), TypePart.of(t.stock()),
                s.bySymbol().stream().map(g -> new SymbolRow(g.symbol(), g.breakdown().all().closedCount(),
                        g.breakdown().all().realizedPnl(), TypePart.of(g.breakdown().option()),
                        TypePart.of(g.breakdown().stock()))).toList(),
                s.byMonth().stream().map(g -> new MonthRow(g.month().toString(), g.breakdown().all().closedCount(),
                        g.breakdown().all().realizedPnl(), TypePart.of(g.breakdown().option()),
                        TypePart.of(g.breakdown().stock()))).toList(),
                unrealized, RealizedPlusUnrealizedPart.of(r.realizedPlusUnrealized()), r.accountFees(),
                r.afterFees());
    }
}
