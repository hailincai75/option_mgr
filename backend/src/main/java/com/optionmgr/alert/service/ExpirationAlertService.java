package com.optionmgr.alert.service;

import com.optionmgr.account.domain.AccountRows;
import com.optionmgr.account.web.AccountScope;
import com.optionmgr.alert.domain.AlertAssessment;
import com.optionmgr.alert.domain.AlertAssessment.Outcome;
import com.optionmgr.alert.domain.AlertQuote;
import com.optionmgr.alert.domain.Unjudged;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.service.OptionPositionService;
import com.optionmgr.trade.service.OptionPositionService.PositionSummary;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** FEAT-065: expiration / assignment alerts, computed from the current positions, quotes and calendar (read-only). */
@Service
public class ExpirationAlertService {

    private final OptionPositionService positions;
    private final QuoteQueryService quotes;

    public ExpirationAlertService(OptionPositionService positions, QuoteQueryService quotes) {
        this.positions = positions;
        this.quotes = quotes;
    }

    /** One position, the summary of its own account and what the alerts say about it. */
    public record Alert(OptionPosition position, PositionSummary summary, AlertAssessment assessment) {
    }

    /** Both groups sorted by Q35, then account id. */
    public record Alerts(Instant asOf, LocalDate asOfDate, List<AccountRows.Row<Alert>> attention,
                         List<AccountRows.Row<Alert>> upcoming, Unjudged unjudged) {
    }

    @Transactional(readOnly = true)
    public Alerts alerts(AccountScope scope) {
        List<PositionSummary> summaries = positions.currentPositions(scope.ids());
        QuoteViews.QuoteBook book = quotes.book();
        List<AccountRows.Row<Alert>> rows = new ArrayList<>();
        for (int i = 0; i < summaries.size(); i++) {
            AccountScope.Member m = scope.accounts().get(i);
            PositionSummary s = summaries.get(i);
            AlertAssessment.Moment at = new AlertAssessment.Moment(s.now(), s.asOfDate(), s.calendar());
            for (OptionPosition p : s.positions()) {
                AlertAssessment a = AlertAssessment.of(p, s.adjusted(p), s.adhocClosureEventName(p) != null,
                        quote(book.underlying(s.deliverableSymbol(p))), at);
                rows.add(new AccountRows.Row<>(m.id(), m.name(), new Alert(p, s, a)));
            }
        }
        List<AccountRows.Row<Alert>> sorted = AccountRows.sorted(rows,
                Comparator.comparing(Alert::position, OptionPosition.DISPLAY_ORDER));
        PositionSummary first = summaries.get(0);
        return new Alerts(first.now(), first.asOfDate(), group(sorted, Outcome.ATTENTION),
                group(sorted, Outcome.UPCOMING),
                Unjudged.of(sorted.stream().map(r -> r.value().assessment().outcome()).toList()));
    }

    private static List<AccountRows.Row<Alert>> group(List<AccountRows.Row<Alert>> rows, Outcome outcome) {
        return rows.stream().filter(r -> r.value().assessment().outcome() == outcome).toList();
    }

    /** The price shown on the position row (manual first, Q140); null without one. */
    private static AlertQuote quote(QuoteViews.UnderlyingQuote q) {
        if (q.price() == null) {
            return null;
        }
        return q.manual() ? new AlertQuote(q.symbol(), q.price(), AlertQuote.MANUAL, q.manualEnteredAt())
                : new AlertQuote(q.symbol(), q.price(), q.source().name(), q.quoteTime());
    }
}
