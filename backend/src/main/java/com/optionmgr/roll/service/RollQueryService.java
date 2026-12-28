package com.optionmgr.roll.service;

import com.optionmgr.account.web.AccountScope;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.quote.service.QuoteQueryService;
import com.optionmgr.quote.service.QuoteViews;
import com.optionmgr.roll.domain.RollBook;
import com.optionmgr.roll.domain.RollChain;
import com.optionmgr.roll.domain.RollChains;
import com.optionmgr.roll.domain.RollGraph;
import com.optionmgr.roll.domain.RollPair;
import com.optionmgr.roll.domain.RollTrade;
import com.optionmgr.roll.repository.RollLinkEntity;
import com.optionmgr.roll.repository.RollLinkRepository;
import com.optionmgr.trade.service.AdjustedContractService;
import com.optionmgr.trade.service.OptionPositionService;
import com.optionmgr.valuation.service.UnrealizedValuationService;
import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** FEAT-024: roll links and chains, derived from the current records on every read. */
@Service
public class RollQueryService {

    private final OptionPositionService options;
    private final AdjustedContractService adjusted;
    private final RollLinkRepository links;
    private final QuoteQueryService quotes;
    private final Clock clock;

    public RollQueryService(OptionPositionService options, AdjustedContractService adjusted, RollLinkRepository links,
                            QuoteQueryService quotes, Clock clock) {
        this.options = options;
        this.adjusted = adjusted;
        this.links = links;
        this.quotes = quotes;
        this.clock = clock;
    }

    /** One account's records and links in force. */
    public record State(RollBook book, RollGraph graph) {

        /** @throws ApiException NOT_FOUND when the account has no such record */
        public RollTrade require(long tradeId) {
            RollTrade t = book.trade(tradeId);
            if (t == null) {
                throw ApiException.notFound("Option trade " + tradeId + " not found");
            }
            return t;
        }
    }

    public record AccountChain(AccountScope.Member account, RollChain chain) {
    }

    public record ChainList(LocalDate asOfDate, List<AccountChain> chains) {
    }

    RollBook book(long accountId) {
        return RollBook.of(options.replayInput(accountId), adjusted.byAccount(accountId));
    }

    @Transactional(readOnly = true)
    public State state(long accountId) {
        RollBook book = book(accountId);
        List<RollPair> manual = new ArrayList<>();
        Set<RollPair> dismissed = new HashSet<>();
        for (RollLinkEntity e : links.findByAccountIdOrderByCreatedAtAscCloseTradeIdAscOpenTradeIdAsc(accountId)) {
            (e.getKind() == RollLinkEntity.Kind.MANUAL ? manual : dismissed).add(e.pair());
        }
        return new State(book, RollGraph.of(book, manual, dismissed));
    }

    /** The chains of each account, never merged across accounts, in one display order. */
    @Transactional(readOnly = true)
    public ChainList chains(List<AccountScope.Member> accounts) {
        LocalDate today = MarketTime.toLocal(clock.instant()).toLocalDate();
        QuoteViews.QuoteBook quoteBook = quotes.book();
        List<AccountChain> out = new ArrayList<>();
        for (AccountScope.Member a : accounts) {
            State s = state(a.id());
            RollChains.of(s.book(), s.graph(), p -> UnrealizedValuationService.optionRow(p,
                            s.book().adjusted(p.contract()), today, quoteBook).lots())
                    .forEach(c -> out.add(new AccountChain(a, c)));
        }
        out.sort(Comparator.comparing(AccountChain::chain, RollChain.ORDER));
        return new ChainList(today, out);
    }
}
