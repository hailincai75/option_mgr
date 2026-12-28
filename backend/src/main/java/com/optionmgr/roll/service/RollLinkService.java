package com.optionmgr.roll.service;

import com.optionmgr.audit.domain.SideEffect;
import com.optionmgr.cash.service.CashLedgerService;
import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse.FieldError;
import com.optionmgr.roll.domain.RollBook;
import com.optionmgr.roll.domain.RollGraph;
import com.optionmgr.roll.domain.RollLink;
import com.optionmgr.roll.domain.RollPair;
import com.optionmgr.roll.domain.RollRules;
import com.optionmgr.roll.domain.RollTrade;
import com.optionmgr.roll.repository.RollLinkEntity;
import com.optionmgr.roll.repository.RollLinkEntity.Kind;
import com.optionmgr.roll.repository.RollLinkRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * FEAT-024: the user's decisions about links (rule 5) and their upkeep when a trade is edited or deleted (rule 10).
 * Every write holds the account lock, so it is serial with the trade writes. No audit record of its own.
 */
@Service
public class RollLinkService {

    public static final String LINK_NOT_FOUND = "该关联已不存在，请刷新后重试";
    public static final String SUGGESTION_CHANGED = "可能的展期已变化，请刷新后重试";

    private final RollQueryService queries;
    private final RollLinkRepository links;
    private final CashLedgerService ledger;
    private final Clock clock;

    public RollLinkService(RollQueryService queries, RollLinkRepository links, CashLedgerService ledger, Clock clock) {
        this.queries = queries;
        this.links = links;
        this.ledger = ledger;
        this.clock = clock;
    }

    /**
     * Links the opens to the close, all or none, in addition to its existing links. An automatic link of the close is
     * saved as well: a close with a manual link has no automatic ones (rule 3), so it would otherwise disappear.
     */
    @Transactional
    public RollQueryService.State link(long accountId, long closeId, List<Long> openIds) {
        ledger.lockAccount(accountId);
        RollQueryService.State s = queries.state(accountId);
        RollTrade close = s.require(closeId);
        openIds.forEach(s::require);
        rejectNotAClose(close);
        List<FieldError> errors = new ArrayList<>();
        for (int i = 0; i < openIds.size(); i++) {
            String field = "openTradeIds[" + i + "]";
            s.graph().problem(close, s.book().trade(openIds.get(i)))
                    .ifPresent(m -> errors.add(new FieldError(field, m)));
        }
        if (!errors.isEmpty()) {
            throw new ApiException(ErrorCode.ROLL_LINK_INVALID, errors.get(0).message(), errors);
        }
        List<RollPair> pairs = new ArrayList<>(s.graph().linksOfClose(closeId).stream()
                .filter(l -> l.source() == RollLink.Source.AUTO).map(RollLink::pair).toList());
        openIds.forEach(o -> pairs.add(new RollPair(closeId, o)));
        save(accountId, pairs, Kind.MANUAL);
        return queries.state(accountId);
    }

    /** @throws ApiException ROLL_LINK_INVALID when the record is not a BTC / STC */
    public static void rejectNotAClose(RollTrade close) {
        RollRules.closeProblem(close).ifPresent(m -> {
            throw new ApiException(ErrorCode.ROLL_LINK_INVALID, m, List.of(new FieldError("closeTradeId", m)));
        });
    }

    /** Cancels a link (automatic or manual) and remembers it. */
    @Transactional
    public void unlink(long accountId, long closeId, long openId) {
        ledger.lockAccount(accountId);
        RollQueryService.State s = queries.state(accountId);
        s.require(closeId);
        s.require(openId);
        RollPair pair = new RollPair(closeId, openId);
        if (s.graph().link(pair).isEmpty()) {
            throw new ApiException(ErrorCode.ROLL_LINK_NOT_FOUND, LINK_NOT_FOUND);
        }
        save(accountId, List.of(pair), Kind.DISMISSED);
    }

    /** "Not a roll": every pair must be suggested now (or dismissed before). */
    @Transactional
    public void dismiss(long accountId, long closeId, List<Long> openIds) {
        ledger.lockAccount(accountId);
        RollQueryService.State s = queries.state(accountId);
        s.require(closeId);
        openIds.forEach(s::require);
        Set<Long> suggested = s.graph().suggestions().stream().filter(c -> c.close().id() == closeId)
                .flatMap(c -> c.opens().stream()).map(RollTrade::id).collect(Collectors.toSet());
        List<RollPair> pairs = openIds.stream().map(o -> new RollPair(closeId, o)).toList();
        if (pairs.stream().anyMatch(p -> !suggested.contains(p.openId()) && !s.graph().isDismissed(p))) {
            throw new ApiException(ErrorCode.ROLL_SUGGESTION_CHANGED, SUGGESTION_CHANGED);
        }
        save(accountId, pairs, Kind.DISMISSED);
    }

    /** One row per pair; a pair already in that state keeps its row (and its order). */
    private void save(long accountId, Collection<RollPair> pairs, Kind kind) {
        Instant now = clock.instant();
        for (RollPair p : new java.util.LinkedHashSet<>(pairs)) {
            Optional<RollLinkEntity> row = links.findById(new RollLinkEntity.Key(p));
            if (row.isEmpty()) {
                links.save(new RollLinkEntity(accountId, p, kind, now));
            } else if (row.get().getKind() != kind) {
                row.get().change(kind, now);
            }
        }
        links.flush();
    }

    /**
     * Rule 10, before a trade is deleted: removes every decision about it.
     *
     * @return the removed manual links, for the delete audit
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public List<SideEffect> removeOf(long accountId, long tradeId) {
        List<RollLinkEntity> rows = rows(accountId).stream()
                .filter(e -> e.pair().closeId() == tradeId || e.pair().openId() == tradeId).toList();
        return rows.isEmpty() ? List.of() : remove(queries.book(accountId), rows);
    }

    /**
     * Rule 10, after a trade was edited: removes the account's manual links that rule 2 no longer allows (a changed
     * lot selection can make a link of other trades circular). They are not remembered as cancelled.
     *
     * @return the removed links, for the edit audit
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public List<SideEffect> removeInvalid(long accountId) {
        List<RollLinkEntity> manual = rows(accountId).stream().filter(e -> e.getKind() == Kind.MANUAL).toList();
        if (manual.isEmpty()) {
            return List.of();
        }
        RollBook book = queries.book(accountId);
        Set<RollPair> invalid = Set.copyOf(RollGraph.invalid(book, manual.stream().map(RollLinkEntity::pair)
                .toList()));
        return remove(book, manual.stream().filter(e -> invalid.contains(e.pair())).toList());
    }

    private List<RollLinkEntity> rows(long accountId) {
        return links.findByAccountIdOrderByCreatedAtAscCloseTradeIdAscOpenTradeIdAsc(accountId);
    }

    private List<SideEffect> remove(RollBook book, List<RollLinkEntity> rows) {
        List<SideEffect> effects = rows.stream().filter(e -> e.getKind() == Kind.MANUAL).map(RollLinkEntity::pair)
                .sorted(Comparator.comparing((RollPair p) -> book.trade(p.closeId()), RollTrade.ORDER)
                        .thenComparing(p -> book.trade(p.openId()), RollTrade.ORDER))
                .map(p -> {
                    RollTrade c = book.trade(p.closeId());
                    return new SideEffect(c.id(), c.action().name(), c.contract().label(), SideEffect.ROLL_LINK,
                            book.trade(p.openId()).reference(), "—");
                }).toList();
        links.deleteAll(rows);
        links.flush();
        return effects;
    }
}
