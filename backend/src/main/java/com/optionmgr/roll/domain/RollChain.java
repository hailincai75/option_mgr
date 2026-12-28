package com.optionmgr.roll.domain;

import com.optionmgr.trade.domain.AdjustedContract;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.valuation.domain.ValuationStatus;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;

/**
 * FEAT-024 rules 6-9: one roll chain with its figures.
 *
 * @param firstOpenId   smallest STO / BTO id of the chain (its stable identity)
 * @param ending        how the last lot ended; null while a lot is open
 * @param cumulativeNet cash of all opens and closes
 * @param currentPnl    realized + unrealized of the open lots; null when ended or not computable
 * @param currentStatus null when ended; not OK = why currentPnl is null
 * @param endedAt       null while a lot is open
 */
public record RollChain(long firstOpenId, String symbol, OptionType optionType, PositionDirection direction,
                        Ending ending, int rollCount, BigDecimal cumulativeNet, BigDecimal realizedPnl,
                        BigDecimal currentPnl, ValuationStatus currentStatus, List<OpenContract> openContracts,
                        Instant startedAt, Instant endedAt, List<Row> rows) {

    public enum Ending {
        CLOSED("平仓"), EXPIRED("作废"), ASSIGNED("被指派"), EXERCISED("行权");

        private final String label;

        Ending(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum RowType {
        OPEN("开仓"), CLOSE("平仓"), SPLIT_ADJUSTMENT("拆股调整"), EXPIRED("作废"), ASSIGNED("被指派"), EXERCISED("行权");

        private final String label;

        RowType(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    /** The chain's open lots of one contract; {@code unrealizedPnl} null unless status is OK. */
    public record OpenContract(ContractKey contract, AdjustedContract adjusted, int contracts,
                               BigDecimal unrealizedPnl, ValuationStatus status) {
    }

    /**
     * @param contracts   the chain's part (a whole STO / BTO / BTC / STC; the chain's lots of any other record)
     * @param realizedPnl null for an open
     * @param adjusted    SPLIT_ADJUSTMENT only: the adjusted contract
     * @param rollNumber  null (with rollNet) when the record has no link
     * @param links       the linked counterparts
     */
    public record Row(RowType type, RollTrade trade, int contracts, BigDecimal cashChange, BigDecimal realizedPnl,
                      AdjustedContract adjusted, Integer rollNumber, BigDecimal rollNet, List<Counterpart> links) {
    }

    public record Counterpart(RollTrade trade, RollLink.Source source) {
    }

    /** In progress first by nearest expiration, symbol; then ended, latest first; ties by the chain's identity. */
    public static final Comparator<RollChain> ORDER = (a, b) -> {
        if (a.ended() != b.ended()) {
            return a.ended() ? 1 : -1;
        }
        int c = a.ended() ? b.endedAt.compareTo(a.endedAt)
                : a.openContracts.get(0).contract().expirationDate()
                        .compareTo(b.openContracts.get(0).contract().expirationDate());
        if (c != 0) {
            return c;
        }
        c = a.symbol.compareTo(b.symbol);
        return c != 0 ? c : Long.compare(a.firstOpenId, b.firstOpenId);
    };

    public boolean ended() {
        return ending != null;
    }

    /** Rule 8: only once every lot has ended; equals the realized P&amp;L. */
    public BigDecimal finalPnl() {
        return ended() ? cumulativeNet : null;
    }

    public String id() {
        return "R" + firstOpenId;
    }
}
