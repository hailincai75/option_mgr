package com.optionmgr.performance.web;

import com.optionmgr.account.web.AccountScope;
import com.optionmgr.performance.domain.DayValue;
import com.optionmgr.performance.domain.ValueCurve;
import com.optionmgr.performance.domain.ValueReason;
import com.optionmgr.performance.service.AccountValueHistoryService;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** FEAT-064: account value history (read-only; one account or {@code ALL}). See docs/api/FEAT-064.md. */
@RestController
public class AccountValueHistoryController {

    private final AccountValueHistoryService service;

    public AccountValueHistoryController(AccountValueHistoryService service) {
        this.service = service;
    }

    public record HoldingPart(String type, String symbol, LocalDate expirationDate, String strike,
                              OptionType optionType, String label) {
        static HoldingPart of(ValueReason.Holding h) {
            if (h == null) {
                return null;
            }
            ContractKey c = h.contract();
            return c == null ? new HoldingPart("STOCK", h.symbol(), null, null, null, h.label())
                    : new HoldingPart("OPTION", h.symbol(), c.expirationDate(), ContractKey.strikeText(c.strike()),
                            c.optionType(), h.label());
        }
    }

    public record ReasonPart(ValueReason.Code code, long accountId, String accountName, HoldingPart holding,
                             LocalDate priceDate, String message) {
        static ReasonPart of(ValueReason r) {
            return new ReasonPart(r.code(), r.accountId(), r.accountName(), HoldingPart.of(r.holding()), r.priceDate(),
                    r.message());
        }
    }

    public record PointPart(LocalDate date, DayValue.Status status, BigDecimal totalValue, BigDecimal cash,
                            BigDecimal stockMarketValue, BigDecimal optionMarketValue, BigDecimal netInvested,
                            BigDecimal cumulativePnl, List<ReasonPart> reasons) {
        static PointPart of(DayValue d) {
            return new PointPart(d.date(), d.status(), d.totalValue(), d.cash(), d.stockMarketValue(),
                    d.optionMarketValue(), d.netInvested(), d.cumulativePnl(),
                    d.reasons().stream().map(ReasonPart::of).toList());
        }
    }

    public record LatestPart(LocalDate date, DayValue.Status status, BigDecimal totalValue, BigDecimal netInvested,
                             BigDecimal cumulativePnl) {
    }

    public record SummaryPart(int valuedCount, int estimatedCount, int gapCount, LatestPart latest,
                              BigDecimal rangePnl, LocalDate rangePnlFromDate, LocalDate rangePnlToDate) {
        static SummaryPart of(ValueCurve c) {
            DayValue last = c.lastValued();
            BigDecimal pnl = c.rangePnl();
            return new SummaryPart(c.valuedCount(), c.count(DayValue.Status.ESTIMATED), c.count(DayValue.Status.GAP),
                    last == null ? null : new LatestPart(last.date(), last.status(), last.totalValue(),
                            last.netInvested(), last.cumulativePnl()),
                    pnl, pnl == null ? null : c.firstValued().date(), pnl == null ? null : last.date());
        }
    }

    public record HistoryResponse(LocalDate asOfDate, String range, LocalDate startDate, LocalDate endDate,
                                  LocalDate firstValuedDate, LocalDate lastValuedDate, SummaryPart summary,
                                  List<PointPart> points) {
    }

    @GetMapping("/api/account-value-history")
    public HistoryResponse history(AccountScope scope, @RequestParam(required = false) String range,
                                   @RequestParam(required = false) String startDate,
                                   @RequestParam(required = false) String endDate) {
        AccountValueHistoryQuery q = AccountValueHistoryQuery.parse(range, startDate, endDate);
        AccountValueHistoryService.Result r =
                service.history(scope.accounts(), q.type(), q.startDate(), q.endDate());
        DayValue first = r.all().firstValued();
        DayValue last = r.all().lastValued();
        return new HistoryResponse(r.asOfDate(), r.range().type().name(), r.range().startDate(), r.range().endDate(),
                first == null ? null : first.date(), last == null ? null : last.date(),
                SummaryPart.of(r.inRange()), r.inRange().points().stream().map(PointPart::of).toList());
    }
}
