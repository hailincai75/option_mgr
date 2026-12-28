package com.optionmgr.roll.domain;

import java.time.LocalDate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * FEAT-024: the links in force over a {@link RollBook}: the user's manual links, then the automatic ones (rule 3).
 * Also answers what can be linked or suggested (rules 2, 4, 5). Pure Java.
 */
public final class RollGraph {

    /** Rule 4 (Q351): suggestions reach this many calendar days after the close's day. */
    public static final int SUGGESTION_DAYS = 14;

    /** A close and the opens suggested for it (or eligible to be linked). */
    public record Candidates(RollTrade close, List<RollTrade> opens) {
    }

    private final RollBook book;
    private final Set<RollPair> dismissed;
    private final Map<Long, Map<Long, RollLink>> byClose = new LinkedHashMap<>();
    private final Map<Long, List<Long>> closesByOpen = new HashMap<>();

    private RollGraph(RollBook book, Set<RollPair> dismissed) {
        this.book = book;
        this.dismissed = dismissed;
    }

    public static RollGraph of(RollBook book, Collection<RollPair> manual, Set<RollPair> dismissed) {
        RollGraph g = new RollGraph(book, dismissed);
        manual.forEach(p -> g.add(new RollLink(p, RollLink.Source.MANUAL)));
        g.addAutomatic();
        return g;
    }

    /**
     * Rule 10: the manual links that no longer satisfy rule 2, checked in the given order (the order they were made)
     * without the automatic ones, which are derived afterwards.
     */
    public static List<RollPair> invalid(RollBook book, List<RollPair> manual) {
        RollGraph g = new RollGraph(book, Set.of());
        List<RollPair> out = new ArrayList<>();
        for (RollPair p : manual) {
            if (g.problem(book.trade(p.closeId()), book.trade(p.openId())).isPresent()) {
                out.add(p);
            } else {
                g.add(new RollLink(p, RollLink.Source.MANUAL));
            }
        }
        return out;
    }

    private void add(RollLink link) {
        byClose.computeIfAbsent(link.pair().closeId(), k -> new LinkedHashMap<>()).put(link.pair().openId(), link);
        closesByOpen.computeIfAbsent(link.pair().openId(), k -> new ArrayList<>()).add(link.pair().closeId());
    }

    /** Rule 3: one-to-one is judged on the trades alone, then the user's decisions apply. */
    private void addAutomatic() {
        Map<LocalDate, List<RollTrade>> opensByDay = new HashMap<>();
        book.opens().forEach(o -> opensByDay.computeIfAbsent(o.date(), k -> new ArrayList<>()).add(o));
        Map<Long, List<RollTrade>> matches = new LinkedHashMap<>();
        Map<Long, Integer> closesOfOpen = new HashMap<>();
        for (RollTrade c : book.closes()) {
            List<RollTrade> found = opensByDay.getOrDefault(c.date(), List.of()).stream()
                    .filter(o -> RollRules.autoMatch(c, o)).toList();
            matches.put(c.id(), found);
            found.forEach(o -> closesOfOpen.merge(o.id(), 1, Integer::sum));
        }
        matches.forEach((closeId, found) -> {
            if (found.size() != 1 || closesOfOpen.get(found.get(0).id()) != 1 || byClose.containsKey(closeId)) {
                return;
            }
            RollPair pair = new RollPair(closeId, found.get(0).id());
            if (!dismissed.contains(pair) && !upstream(closeId).contains(pair.openId())) {
                add(new RollLink(pair, RollLink.Source.AUTO));
            }
        });
    }

    /** The opens reachable backwards from a close: its lots, the closes linked to them, their lots, ... */
    private Set<Long> upstream(long closeId) {
        Set<Long> opens = new HashSet<>();
        Set<Long> seen = new HashSet<>();
        Deque<Long> queue = new ArrayDeque<>(List.of(closeId));
        while (!queue.isEmpty()) {
            long c = queue.poll();
            RollBook.Closing closing = book.closing(c);
            if (!seen.add(c) || closing == null) {
                continue;
            }
            for (long root : closing.roots()) {
                if (opens.add(root)) {
                    queue.addAll(closesByOpen.getOrDefault(root, List.of()));
                }
            }
        }
        return opens;
    }

    /** Rule 2: the first reason why the pair cannot be linked. */
    public Optional<String> problem(RollTrade close, RollTrade open) {
        Optional<String> p = RollRules.pairProblem(close, open);
        return p.isPresent() || !upstream(close.id()).contains(open.id()) ? p : Optional.of(RollRules.UPSTREAM);
    }

    /** The links of a close, by the open's time and id. */
    public List<RollLink> linksOfClose(long closeId) {
        return byClose.getOrDefault(closeId, Map.of()).values().stream()
                .sorted(java.util.Comparator.comparing(l -> book.trade(l.pair().openId()), RollTrade.ORDER)).toList();
    }

    /** The links of an open, by the close's time and id. */
    public List<RollLink> linksOfOpen(long openId) {
        return closesByOpen.getOrDefault(openId, List.of()).stream().map(c -> byClose.get(c).get(openId))
                .sorted(java.util.Comparator.comparing(l -> book.trade(l.pair().closeId()), RollTrade.ORDER)).toList();
    }

    public List<RollLink> links() {
        return byClose.values().stream().flatMap(m -> m.values().stream()).toList();
    }

    /** The link of the pair in force, if any. */
    public Optional<RollLink> link(RollPair pair) {
        return Optional.ofNullable(byClose.getOrDefault(pair.closeId(), Map.of()).get(pair.openId()));
    }

    public boolean isDismissed(RollPair pair) {
        return dismissed.contains(pair);
    }

    /** Rule 5: every open that may be linked to the close (linked and dismissed ones included), oldest first. */
    public List<RollTrade> eligibleOpens(RollTrade close) {
        Set<Long> up = upstream(close.id());
        return book.opens().stream()
                .filter(o -> RollRules.pairProblem(close, o).isEmpty() && !up.contains(o.id())).toList();
    }

    /** Closes that still have an eligible open not linked to them, newest first. */
    public List<RollTrade> linkableCloses() {
        return book.closes().stream().filter(c -> eligibleOpens(c).stream()
                .anyMatch(o -> link(new RollPair(c.id(), o.id())).isEmpty()))
                .sorted(RollTrade.ORDER.reversed()).toList();
    }

    /** Rule 4: closes without any link and the opens suggested for them, oldest first. */
    public List<Candidates> suggestions() {
        List<Candidates> out = new ArrayList<>();
        for (RollTrade c : book.closes()) {
            if (byClose.containsKey(c.id())) {
                continue;
            }
            LocalDate last = c.date().plusDays(SUGGESTION_DAYS);
            List<RollTrade> opens = eligibleOpens(c).stream().filter(o -> !o.date().isAfter(last)
                    && !dismissed.contains(new RollPair(c.id(), o.id())) && linkedContracts(o.id()) < o.contracts())
                    .toList();
            if (!opens.isEmpty()) {
                out.add(new Candidates(c, opens));
            }
        }
        return out;
    }

    private int linkedContracts(long openId) {
        return closesByOpen.getOrDefault(openId, List.of()).stream().mapToInt(c -> book.trade(c).contracts()).sum();
    }
}
