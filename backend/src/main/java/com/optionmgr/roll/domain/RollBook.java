package com.optionmgr.roll.domain;

import com.optionmgr.common.money.Money;
import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractHistory;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.ContractReplay;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OptionPosition;
import com.optionmgr.trade.domain.PositionBuilder;
import com.optionmgr.trade.domain.PositionLot;
import com.optionmgr.trade.domain.ReplayedTrade;
import com.optionmgr.trade.domain.TradeAction;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * FEAT-024: the option records of one account, replayed once: which lots every closing record covers and which are
 * still open. A lot is identified by its original STO / BTO id ("root"), also after a stock split carried it to an
 * adjusted contract (rule 6). Pure Java.
 */
public final class RollBook {

    /** A lot covered by a closing record: contracts and opening net (cash sign). */
    public record Lot(long root, int contracts, BigDecimal net) {
    }

    /** A closing record (BTC / STC / EXP / ASG / EXR / SPLIT_REMOVE), its lots and its realized P&amp;L. */
    public record Closing(RollTrade trade, List<Lot> lots, BigDecimal realizedPnl) {
        public List<Long> roots() {
            return lots.stream().map(Lot::root).toList();
        }
    }

    private final Map<Long, RollTrade> trades = new HashMap<>();
    private final Map<Long, Closing> closings = new LinkedHashMap<>();
    private final Map<Long, Closing> endedBy = new HashMap<>();
    private final Map<Long, Long> carriedFrom = new HashMap<>();
    private final List<OptionPosition> positions = new ArrayList<>();
    private final Map<ContractKey, AdjustedContract> adjusted;

    private RollBook(Map<ContractKey, AdjustedContract> adjusted) {
        this.adjusted = adjusted;
    }

    /**
     * @param byContract every option record of the account by contract (with the stored lot selections)
     * @param adjusted   the account's adjusted contracts by key
     */
    public static RollBook of(Map<ContractKey, ? extends Collection<LotTrade>> byContract,
                              Map<ContractKey, AdjustedContract> adjusted) {
        RollBook book = new RollBook(adjusted);
        byContract.values().forEach(list -> list.stream().filter(t -> t.carry() != null)
                .forEach(t -> book.carriedFrom.put(t.tradeId(), t.carry().fromTradeId())));
        byContract.forEach(book::add);
        return book;
    }

    private void add(ContractKey contract, Collection<LotTrade> records) {
        AdjustedContract a = adjusted.get(contract);
        String underlying = a == null ? contract.symbol() : a.deliverableSymbol();
        ContractHistory history = ContractReplay.replay(records);
        for (ReplayedTrade step : history.steps()) {
            LotTrade t = step.trade();
            RollTrade r = new RollTrade(t.tradeId(), t.tradedAt(),
                    t.carry() == null ? t.action() : TradeAction.SPLIT_OPEN, t.contracts(), contract, underlying,
                    t.carry() == null ? t.cashChange() : Money.ZERO);
            trades.put(r.id(), r);
            step.match().ifPresent(m -> {
                Closing c = new Closing(r, m.coveredLots().stream().map(l -> new Lot(root(l.tradeId()),
                        l.remainingContracts(), l.remainingNetAmount())).toList(), m.realizedPnl());
                closings.put(r.id(), c);
                if (r.action() != TradeAction.SPLIT_REMOVE) {
                    c.roots().forEach(root -> endedBy.put(root, c));
                }
            });
        }
        PositionBuilder.fromLots(contract, history.openLots()).ifPresent(positions::add);
    }

    /** The original STO / BTO of a (possibly carried) lot. */
    public long root(long lotTradeId) {
        long id = lotTradeId;
        while (carriedFrom.containsKey(id)) {
            id = carriedFrom.get(id);
        }
        return id;
    }

    /** The record with this id; null when the account has none. */
    public RollTrade trade(long id) {
        return trades.get(id);
    }

    /** The BTO / STO records, by time and id. */
    public List<RollTrade> opens() {
        return trades.values().stream().filter(RollTrade::isUserOpen).sorted(RollTrade.ORDER).toList();
    }

    /** The BTC / STC records, by time and id. */
    public List<RollTrade> closes() {
        return trades.values().stream().filter(t -> t.action().isUserClose()).sorted(RollTrade.ORDER).toList();
    }

    /** The lots of a closing record; null for an open. */
    public Closing closing(long id) {
        return closings.get(id);
    }

    public Collection<Closing> closings() {
        return closings.values();
    }

    /** What finally closed the lot (not a split); null while it is open. */
    public Closing endOf(long root) {
        return endedBy.get(root);
    }

    /** The current positions of the account. */
    public List<OptionPosition> positions() {
        return List.copyOf(positions);
    }

    /** Null for an ordinary contract. */
    public AdjustedContract adjusted(ContractKey contract) {
        return adjusted.get(contract);
    }

    /** The adjusted contract a split moved {@code removal}'s position to. */
    public AdjustedContract adjustedBy(RollTrade removal) {
        return adjusted.values().stream().filter(a -> a.original().equals(removal.contract())
                && a.splitAt().equals(removal.tradedAt())).findFirst().orElseThrow();
    }

    /** Lots of a position with their root ids, in the position's order. */
    public List<Lot> openLots(OptionPosition p) {
        List<Lot> out = new ArrayList<>();
        for (PositionLot l : p.lots()) {
            out.add(new Lot(root(l.tradeId()), l.remainingContracts(), l.remainingNetAmount()));
        }
        return out;
    }
}
