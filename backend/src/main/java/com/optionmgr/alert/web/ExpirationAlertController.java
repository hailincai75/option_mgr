package com.optionmgr.alert.web;

import com.optionmgr.account.domain.AccountRows;
import com.optionmgr.account.web.AccountScope;
import com.optionmgr.alert.domain.AlertAssessment;
import com.optionmgr.alert.domain.AlertQuote;
import com.optionmgr.alert.domain.AlertReason;
import com.optionmgr.alert.domain.AlertTag;
import com.optionmgr.alert.domain.ExpirationPhase;
import com.optionmgr.alert.domain.Moneyness;
import com.optionmgr.alert.domain.Settlement;
import com.optionmgr.alert.domain.Unjudged;
import com.optionmgr.alert.service.ExpirationAlertService;
import com.optionmgr.alert.service.ExpirationAlertService.Alert;
import com.optionmgr.common.money.Money;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.CoverageTimeline;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.service.OptionPositionService.PositionSummary;
import com.optionmgr.trade.service.OptionPositionService.RowCoverage;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-065: expiration / assignment alerts (read-only; one account or {@code ALL}). See docs/api/FEAT-065.md. */
@RestController
public class ExpirationAlertController {

    private final ExpirationAlertService service;

    public ExpirationAlertController(ExpirationAlertService service) {
        this.service = service;
    }

    public enum Group { ATTENTION, UPCOMING }

    public record ReasonPart(AlertReason code, String label) {
    }

    public record QuotePart(String symbol, BigDecimal price, String source, Instant quoteTime, String quoteTimeLocal,
                            boolean stale, String label) {
    }

    public record UnjudgedPart(int total, int noQuoteCount, int quoteStaleCount, int cashPendingCount, String label) {
        static UnjudgedPart of(Unjudged u) {
            return new UnjudgedPart(u.total(), u.noQuoteCount(), u.quoteStaleCount(), u.cashPendingCount(), u.label());
        }
    }

    public record AlertRow(long accountId, String accountName, String symbol, LocalDate expirationDate, String strike,
                           OptionType optionType, String contractLabel, PositionDirection direction, int contracts,
                           int multiplier, Group group, boolean far, List<ReasonPart> reasons,
                           long dte, long daysPastExpiration, Integer remainingTradingDays, ExpirationPhase phase,
                           String statusLabel, String expiryFilter,
                           Moneyness.Status moneyness, String moneynessLabel, BigDecimal difference,
                           BigDecimal differencePercent, Moneyness.Basis differenceBasis, boolean nearStrike,
                           QuotePart quote, Settlement settlement,
                           /* same names and meaning as on the position row; short calls not expired only */
                           Long coveredShares, Integer uncoveredContracts, Long uncoveredShares, Long availableShares,
                           Instant uncoveredShortfallAt, String uncoveredShortfallAtLocal,
                           Long uncoveredShortfallHeldShares,
                           /* FEAT-062, same as on the position row */
                           boolean adjusted, String adjustmentLabel, String deliverableSymbol,
                           int deliverableSharesPerContract, BigDecimal deliverableCashPerContract,
                           boolean deliverableCashPending,
                           boolean expiresOnAdhocClosure, String adhocClosureEventName, String earlyCloseTime,
                           List<AlertTag> tags) {
    }

    public record AlertsResponse(Instant asOf, String asOfLocal, LocalDate asOfDate, int attentionCount,
                                 int upcomingCount, int totalCount, List<AlertRow> attention, List<AlertRow> upcoming,
                                 UnjudgedPart unjudged) {
    }

    @GetMapping("/api/expiration-alerts")
    public AlertsResponse alerts(AccountScope scope) {
        ExpirationAlertService.Alerts a = service.alerts(scope);
        List<AlertRow> attention = a.attention().stream().map(r -> row(r, Group.ATTENTION)).toList();
        List<AlertRow> upcoming = a.upcoming().stream().map(r -> row(r, Group.UPCOMING)).toList();
        return new AlertsResponse(a.asOf(), QuoteViews.local(a.asOf()), a.asOfDate(), attention.size(),
                upcoming.size(), attention.size() + upcoming.size(), attention, upcoming,
                UnjudgedPart.of(a.unjudged()));
    }

    private static AlertRow row(AccountRows.Row<Alert> r, Group group) {
        OptionPosition p = r.value().position();
        PositionSummary s = r.value().summary();
        AlertAssessment a = r.value().assessment();
        ContractKey c = p.contract();
        Moneyness m = a.moneyness();
        AlertQuote q = a.quote();
        AdjustedContract adjusted = s.adjusted(p);
        RowCoverage rc = a.dte() < 0 ? null : s.coverage(p);
        CoverageTimeline.Shortfall sf = rc == null ? null : rc.shortfall();
        String adhocClosure = s.adhocClosureEventName(p);
        return new AlertRow(r.accountId(), r.accountName(), c.symbol(), c.expirationDate(),
                ContractKey.strikeText(c.strike()), c.optionType(), c.label(), p.direction(), p.contracts(),
                p.multiplier(), group, a.far(),
                a.reasons().stream().map(x -> new ReasonPart(x, x.label())).toList(),
                a.dte(), Math.max(0, -a.dte()), s.remainingTradingDays(p), a.phase(), a.statusLabel(),
                a.expiryFilter(),
                m == null ? null : m.status(), a.moneynessLabel(), m == null ? null : m.difference(),
                m == null ? null : m.percent(), m == null ? null : m.basis(), m != null && m.nearStrike(),
                q == null ? null : new QuotePart(q.symbol(), q.price(), q.source(), q.time(),
                        QuoteViews.local(q.time()), a.quoteStale(), q.label()),
                a.settlement(),
                rc == null ? null : rc.coveredShares(), rc == null ? null : rc.uncoveredContracts(),
                rc == null ? null : rc.uncoveredShares(), rc == null ? null : rc.availableShares(),
                sf == null ? null : sf.at(), sf == null ? null : QuoteViews.local(sf.at()),
                sf == null ? null : sf.held(),
                adjusted != null, adjusted == null ? null : adjusted.adjustmentLabel(), s.deliverableSymbol(p),
                adjusted == null ? p.multiplier() : adjusted.deliverableSharesPerContract(),
                adjusted == null || adjusted.cashPending() ? null : Money.of(adjusted.deliverableCashPerContract()),
                adjusted != null && adjusted.cashPending(),
                adhocClosure != null, adhocClosure, a.earlyClose() == null ? null : a.earlyClose().toString(),
                a.tags());
    }
}
