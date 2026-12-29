package com.optionmgr.valuation.service;

import com.optionmgr.cash.service.AccountFeeService;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.trade.domain.PnlSummary;
import com.optionmgr.trade.service.PnlSummaryService;
import com.optionmgr.valuation.domain.RealizedPlusUnrealized;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-063: {@code GET /api/pnl-summary} = the realized summary (FEAT-008 / 040, unchanged) + the current unrealized
 * snapshot (exactly {@link UnrealizedValuationService#summary(List)}, the code behind
 * {@code GET /api/positions/unrealized-summary}, so FEAT-035 ALL and FEAT-062 adjusted contracts are included) + the
 * time of the last successful quote run + the all-time sums + the account fees of the range (FEAT-067, not part of any
 * realized number). Everything in one read-only transaction, so the realized
 * and unrealized parts come from the same read.
 */
@Service
public class PnlWithUnrealizedService {

    private final PnlSummaryService realized;
    private final UnrealizedValuationService unrealized;
    private final QuoteQueryService quotes;
    private final AccountFeeService fees;

    public PnlWithUnrealizedService(PnlSummaryService realized, UnrealizedValuationService unrealized,
                                    QuoteQueryService quotes, AccountFeeService fees) {
        this.realized = realized;
        this.unrealized = unrealized;
        this.quotes = quotes;
        this.fees = fees;
    }

    /**
     * @param realizedPlusUnrealized null unless both dates are absent (Q339 A)
     * @param accountFees            FEAT-067: -(fees of the date range); null = none
     * @param afterFees              FEAT-067: the all-time total after fees; null with a date bound or without fees
     */
    public record Result(PnlSummary realized, UnrealizedValuationService.Summary unrealized,
                         Instant quotesLastSuccessAt, RealizedPlusUnrealized realizedPlusUnrealized,
                         BigDecimal accountFees, BigDecimal afterFees) {
    }

    @Transactional(readOnly = true)
    public Result summary(List<Long> accountIds, LocalDate startDate, LocalDate endDate) {
        PnlSummary r = realized.summary(accountIds, startDate, endDate);
        UnrealizedValuationService.Summary u = unrealized.summary(accountIds);
        Instant lastSuccess = quotes.lastSuccessAt();
        RealizedPlusUnrealized both =
                RealizedPlusUnrealized.of(r.total(), u.totals(), startDate == null && endDate == null);
        BigDecimal accountFees = fees.fees(accountIds).total(startDate, endDate);
        return new Result(r, u, lastSuccess, both, accountFees,
                both == null ? null : both.totalAfterFees(accountFees));
    }
}
