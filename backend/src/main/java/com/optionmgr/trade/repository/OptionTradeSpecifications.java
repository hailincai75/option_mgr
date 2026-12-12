package com.optionmgr.trade.repository;

import com.optionmgr.trade.domain.TradeFilter;
import jakarta.persistence.criteria.Predicate;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.domain.Specification;

/** FEAT-002: the trade list filter as a JPA query. */
public final class OptionTradeSpecifications {

    private OptionTradeSpecifications() {
    }

    /** Trades of {@code accountId} matching {@code f} (FEAT-033: always within one account). */
    public static Specification<OptionTradeEntity> matching(long accountId, TradeFilter f) {
        return matching(List.of(accountId), f);
    }

    /** FEAT-046: trades of any of {@code accountIds} matching {@code f} (the all-accounts list, one query). */
    public static Specification<OptionTradeEntity> matching(Collection<Long> accountIds, TradeFilter f) {
        return (root, query, cb) -> {
            List<Predicate> p = new ArrayList<>();
            p.add(accountIds.size() == 1
                    ? cb.equal(root.get("accountId"), accountIds.iterator().next())
                    : root.get("accountId").in(accountIds));
            if (f.symbol() != null) {
                // FEAT-062: symbol or deliverable symbol (records of adjusted contracts delivering it)
                jakarta.persistence.criteria.Subquery<Long> adjusted = query.subquery(Long.class);
                jakarta.persistence.criteria.Root<OptionContractAdjustmentEntity> a =
                        adjusted.from(OptionContractAdjustmentEntity.class);
                adjusted.select(a.get("id")).where(
                        cb.equal(a.get("accountId"), root.get("accountId")),
                        cb.equal(a.get("newSymbol"), root.get("symbol")),
                        cb.equal(a.get("expirationDate"), root.get("expirationDate")),
                        cb.equal(a.get("strike"), root.get("strike")),
                        cb.equal(a.get("optionType"), root.get("optionType")),
                        cb.equal(a.get("deliverableSymbol"), f.symbol()));
                p.add(cb.or(cb.equal(root.get("symbol"), f.symbol()), cb.exists(adjusted)));
            }
            if (f.expirationDate() != null) {
                p.add(cb.equal(root.get("expirationDate"), f.expirationDate()));
            }
            if (f.strike() != null) {
                // NUMERIC column: the database compares by value (200 = 200.000)
                p.add(cb.equal(root.get("strike"), f.strike()));
            }
            if (f.optionType() != null) {
                p.add(cb.equal(root.get("optionType"), f.optionType()));
            }
            if (!f.actions().isEmpty()) {
                p.add(root.get("action").in(f.actions()));
            }
            f.tradedFrom().ifPresent(from -> p.add(cb.greaterThanOrEqualTo(root.<Instant>get("tradedAt"), from)));
            f.tradedBefore().ifPresent(to -> p.add(cb.lessThan(root.<Instant>get("tradedAt"), to)));
            return cb.and(p.toArray(Predicate[]::new));
        };
    }
}
