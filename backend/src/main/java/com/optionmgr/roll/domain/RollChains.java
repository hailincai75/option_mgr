package com.optionmgr.roll.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.valuation.domain.RowValuation;
import com.optionmgr.valuation.domain.ValuationStatus;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;

/** FEAT-024 rules 6-9: builds the chains from the links in force. Pure Java. */
public final class RollChains {

    private final RollBook book;
    private final RollGraph graph;
    private final Function<OptionPosition, List<RowValuation>> lotValues;

    private RollChains(RollBook book, RollGraph graph, Function<OptionPosition, List<RowValuation>> lotValues) {
        this.book = book;
        this.graph = graph;
        this.lotValues = lotValues;
    }

    /** @param lotValues the FEAT-048 valuation of a position's lots (same order) */
    public static List<RollChain> of(RollBook book, RollGraph graph,
                                     Function<OptionPosition, List<RowValuation>> lotValues) {
        return new RollChains(book, graph, lotValues).build();
    }

    /**
     * Opens and closes connected by links or by the closes' lots. A close is never divided, so a lot outside the chain
     * that one of its closes covers joins it. Expiries, assignments, exercises and splits do not connect.
     */
    private List<RollChain> build() {
        Components chains = new Components();
        Components rolls = new Components();
        for (RollBook.Closing c : book.closings()) {
            if (c.trade().action().isUserClose()) {
                c.roots().forEach(root -> chains.join(c.trade().id(), root));
            }
        }
        for (RollLink l : graph.links()) {
            chains.join(l.pair().closeId(), l.pair().openId());
            rolls.join(l.pair().closeId(), l.pair().openId());
        }
        Map<Long, List<Set<Long>>> rollsByChain = new LinkedHashMap<>();
        rolls.sets().forEach(r -> rollsByChain.computeIfAbsent(chains.find(r.iterator().next()),
                k -> new ArrayList<>()).add(r));
        Map<Long, Set<Long>> members = new HashMap<>();
        chains.sets().forEach(s -> members.put(chains.find(s.iterator().next()), s));
        List<RollChain> out = new ArrayList<>();
        rollsByChain.forEach((key, groups) -> out.add(chain(members.get(key), groups)));
        out.sort(RollChain.ORDER);
        return out;
    }

    private RollChain chain(Set<Long> members, List<Set<Long>> groups) {
        Set<Long> opens = new TreeSet<>();
        members.stream().filter(id -> book.trade(id).isUserOpen()).forEach(opens::add);
        Map<Long, Integer> numbers = new HashMap<>();
        Map<Long, BigDecimal> nets = new HashMap<>();
        number(groups, numbers, nets);

        List<RollChain.Row> rows = new ArrayList<>();
        for (long id : members) {
            RollTrade t = book.trade(id);
            boolean open = t.isUserOpen();
            List<RollChain.Counterpart> links = open
                    ? graph.linksOfOpen(id).stream().map(l -> new RollChain.Counterpart(
                            book.trade(l.pair().closeId()), l.source())).toList()
                    : graph.linksOfClose(id).stream().map(l -> new RollChain.Counterpart(
                            book.trade(l.pair().openId()), l.source())).toList();
            rows.add(new RollChain.Row(open ? RollChain.RowType.OPEN : RollChain.RowType.CLOSE, t, t.contracts(),
                    t.cashChange(), open ? null : book.closing(id).realizedPnl(), null, numbers.get(id), nets.get(id),
                    links));
        }
        for (RollBook.Closing c : book.closings()) {
            if (!c.trade().action().isUserClose()) {
                List<RollBook.Lot> lots = c.lots().stream().filter(l -> opens.contains(l.root())).toList();
                if (!lots.isEmpty()) {
                    rows.add(systemRow(c.trade(), lots));
                }
            }
        }
        rows.sort(Comparator.comparing(RollChain.Row::trade, RollTrade.ORDER));

        BigDecimal cumulative = sum(rows.stream().map(RollChain.Row::cashChange).toList());
        BigDecimal realized = sum(rows.stream().map(RollChain.Row::realizedPnl).filter(p -> p != null).toList());
        List<RollChain.OpenContract> open = openContracts(opens);
        ValuationStatus status = null;
        BigDecimal current = null;
        RollBook.Closing last = null;
        if (open.isEmpty()) {
            last = opens.stream().map(book::endOf)
                    .max(Comparator.comparing(RollBook.Closing::trade, RollTrade.ORDER)).orElseThrow();
        } else {
            status = open.stream().map(RollChain.OpenContract::status)
                    .reduce(ValuationStatus.OK, RollChains::worse);
            if (status == ValuationStatus.OK) {
                current = realized.add(sum(open.stream().map(RollChain.OpenContract::unrealizedPnl).toList()));
            }
        }
        RollTrade first = opens.stream().map(book::trade).min(RollTrade.ORDER).orElseThrow();
        return new RollChain(opens.iterator().next(), first.underlying(), first.contract().optionType(),
                PositionDirection.openedBy(first.action()), last == null ? null : ending(last.trade().action()),
                groups.size(), cumulative, realized, current, status, open, first.tradedAt(),
                last == null ? null : last.trade().tradedAt(), rows);
    }

    /** Rule 7: rolls numbered by their earliest close; net = all cash of the group. */
    private void number(List<Set<Long>> groups, Map<Long, Integer> numbers, Map<Long, BigDecimal> nets) {
        List<Set<Long>> ordered = new ArrayList<>(groups);
        ordered.sort(Comparator.comparing(g -> g.stream().map(book::trade).filter(t -> !t.isUserOpen())
                .min(RollTrade.ORDER).orElseThrow(), RollTrade.ORDER));
        for (int i = 0; i < ordered.size(); i++) {
            BigDecimal net = sum(ordered.get(i).stream().map(id -> book.trade(id).cashChange()).toList());
            for (long id : ordered.get(i)) {
                numbers.put(id, i + 1);
                nets.put(id, net);
            }
        }
    }

    private RollChain.Row systemRow(RollTrade t, List<RollBook.Lot> lots) {
        int contracts = lots.stream().mapToInt(RollBook.Lot::contracts).sum();
        boolean split = t.action() == TradeAction.SPLIT_REMOVE;
        BigDecimal pnl = split ? Money.ZERO : sum(lots.stream().map(RollBook.Lot::net).toList());
        RollChain.RowType type = split ? RollChain.RowType.SPLIT_ADJUSTMENT
                : RollChain.RowType.valueOf(ending(t.action()).name());
        return new RollChain.Row(type, t, contracts, Money.ZERO, pnl, split ? book.adjustedBy(t) : null, null, null,
                List.of());
    }

    private List<RollChain.OpenContract> openContracts(Set<Long> opens) {
        List<RollChain.OpenContract> out = new ArrayList<>();
        for (OptionPosition p : book.positions()) {
            List<RollBook.Lot> lots = book.openLots(p);
            if (lots.stream().noneMatch(l -> opens.contains(l.root()))) {
                continue;
            }
            List<RowValuation> values = lotValues.apply(p);
            int contracts = 0;
            BigDecimal pnl = Money.ZERO;
            ValuationStatus status = ValuationStatus.OK;
            for (int i = 0; i < lots.size(); i++) {
                if (opens.contains(lots.get(i).root())) {
                    contracts += lots.get(i).contracts();
                    status = worse(status, values.get(i).status());
                    pnl = pnl == null || values.get(i).unrealizedPnl() == null ? null
                            : pnl.add(values.get(i).unrealizedPnl());
                }
            }
            out.add(new RollChain.OpenContract(p.contract(), book.adjusted(p.contract()), contracts, pnl, status));
        }
        out.sort(Comparator.comparing((RollChain.OpenContract o) -> o.contract().expirationDate())
                .thenComparing(o -> o.contract().strike()).thenComparing(o -> o.contract().symbol()));
        return out;
    }

    /** EXPIRED_PENDING before NO_QUOTE before OK. */
    private static ValuationStatus worse(ValuationStatus a, ValuationStatus b) {
        if (a == ValuationStatus.EXPIRED_PENDING || b == ValuationStatus.EXPIRED_PENDING) {
            return ValuationStatus.EXPIRED_PENDING;
        }
        return a == ValuationStatus.OK ? b : a;
    }

    private static RollChain.Ending ending(TradeAction a) {
        return switch (a) {
            case EXP -> RollChain.Ending.EXPIRED;
            case ASG -> RollChain.Ending.ASSIGNED;
            case EXR -> RollChain.Ending.EXERCISED;
            default -> RollChain.Ending.CLOSED;
        };
    }

    private static BigDecimal sum(Collection<BigDecimal> amounts) {
        return amounts.stream().reduce(Money.ZERO, BigDecimal::add);
    }

    /** Union-find over trade ids. */
    private static final class Components {
        private final Map<Long, Long> parent = new LinkedHashMap<>();

        long find(long id) {
            long root = id;
            while (parent.computeIfAbsent(root, k -> k) != root) {
                root = parent.get(root);
            }
            parent.put(id, root);
            return root;
        }

        void join(long a, long b) {
            parent.put(find(a), find(b));
        }

        Collection<Set<Long>> sets() {
            Map<Long, Set<Long>> out = new LinkedHashMap<>();
            List.copyOf(parent.keySet()).forEach(id -> out.computeIfAbsent(find(id), k -> new TreeSet<>()).add(id));
            return out.values();
        }
    }
}
