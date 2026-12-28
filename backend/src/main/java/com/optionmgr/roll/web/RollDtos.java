package com.optionmgr.roll.web;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.roll.domain.RollChain;
import com.optionmgr.roll.domain.RollLink;
import com.optionmgr.roll.domain.RollTrade;
import com.optionmgr.roll.service.RollQueryService;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.PositionDirection;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.valuation.domain.ValuationStatus;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.List;

/** Response bodies of FEAT-024 (docs/api/FEAT-024.md). */
public final class RollDtos {

    private static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");

    private RollDtos() {
    }

    public record TradePart(long tradeId, TradeAction action, Instant tradedAt, String tradedAtLocal, String symbol,
                            LocalDate expirationDate, String strike, OptionType optionType, String contractLabel,
                            int contracts, BigDecimal cashChange) {
        static TradePart of(RollTrade t) {
            ContractKey c = t.contract();
            return new TradePart(t.id(), t.action(), t.tradedAt(), local(t.tradedAt()), c.symbol(), c.expirationDate(),
                    ContractKey.strikeText(c.strike()), c.optionType(), c.label(), t.contracts(), t.cashChange());
        }
    }

    public record LinkPart(long tradeId, TradeAction action, String contractLabel, int contracts, Instant tradedAt,
                           String tradedAtLocal, RollLink.Source source) {
        static LinkPart of(RollTrade t, RollLink.Source source) {
            return new LinkPart(t.id(), t.action(), t.contract().label(), t.contracts(), t.tradedAt(),
                    local(t.tradedAt()), source);
        }
    }

    public record RowPart(long tradeId, RollChain.RowType type, String typeLabel, TradeAction action, Instant tradedAt,
                          String tradedAtLocal, String symbol, LocalDate expirationDate, String strike,
                          OptionType optionType, String contractLabel, String adjustedContractLabel, String splitRatio,
                          int contracts, BigDecimal cashChange, BigDecimal realizedPnl, Integer rollNumber,
                          BigDecimal rollNetAmount, List<LinkPart> links) {
        static RowPart of(RollChain.Row r) {
            RollTrade t = r.trade();
            ContractKey c = t.contract();
            return new RowPart(t.id(), r.type(), r.type().label(), t.action(), t.tradedAt(), local(t.tradedAt()),
                    c.symbol(), c.expirationDate(), ContractKey.strikeText(c.strike()), c.optionType(), c.label(),
                    r.adjusted() == null ? null : r.adjusted().contract().label(),
                    r.adjusted() == null ? null : r.adjusted().splitRatio(), r.contracts(), r.cashChange(),
                    r.realizedPnl(), r.rollNumber(), r.rollNet(),
                    r.links().stream().map(l -> LinkPart.of(l.trade(), l.source())).toList());
        }
    }

    public record OpenContractPart(String symbol, LocalDate expirationDate, String strike, OptionType optionType,
                                   String contractLabel, String adjustmentLabel, PositionDirection direction,
                                   int contracts, BigDecimal unrealizedPnl, ValuationStatus unrealizedStatus,
                                   String unrealizedLabel) {
    }

    public record ChainPart(String chainId, long accountId, String accountName, String symbol, OptionType optionType,
                            PositionDirection direction, String status, RollChain.Ending endReason, String statusLabel,
                            int rollCount, BigDecimal cumulativeNet, BigDecimal realizedPnl, BigDecimal currentPnl,
                            ValuationStatus currentPnlStatus, String currentPnlLabel, BigDecimal finalPnl,
                            List<OpenContractPart> openContracts, Instant startedAt, LocalDate startDate,
                            Instant endedAt, LocalDate endDate, List<RowPart> rows) {
    }

    public record ChainsResponse(LocalDate asOfDate, List<ChainPart> chains) {
    }

    public record SuggestionPart(TradePart close, List<TradePart> candidates) {
    }

    public record SuggestionsResponse(int count, List<SuggestionPart> items) {
    }

    public record ClosePart(@JsonUnwrapped TradePart trade, List<LinkPart> links) {
    }

    public record ClosesResponse(List<ClosePart> closes) {
    }

    /** @param link the pair's current link; null when not linked */
    public record OpenPart(@JsonUnwrapped TradePart trade, RollLink.Source link, boolean dismissed) {
    }

    public record OpensResponse(long closeTradeId, List<OpenPart> opens) {
    }

    public record LinksResponse(long closeTradeId, List<LinkPart> links) {
    }

    static List<LinkPart> linksOfClose(RollQueryService.State s, long closeId) {
        return s.graph().linksOfClose(closeId).stream()
                .map(l -> LinkPart.of(s.book().trade(l.pair().openId()), l.source())).toList();
    }

    static ChainPart chain(RollQueryService.AccountChain ac) {
        RollChain c = ac.chain();
        List<OpenContractPart> open = c.openContracts().stream().map(o -> {
            ContractKey k = o.contract();
            return new OpenContractPart(k.symbol(), k.expirationDate(), ContractKey.strikeText(k.strike()),
                    k.optionType(), k.label(), o.adjusted() == null ? null : o.adjusted().adjustmentLabel(),
                    c.direction(), o.contracts(), o.unrealizedPnl(), o.status(), o.status().label());
        }).toList();
        return new ChainPart(c.id(), ac.account().id(), ac.account().name(), c.symbol(), c.optionType(), c.direction(),
                c.ended() ? "ENDED" : "IN_PROGRESS", c.ending(),
                c.ended() ? "已结束 · " + c.ending().label() : "进行中", c.rollCount(), c.cumulativeNet(),
                c.realizedPnl(), c.currentPnl(), c.currentStatus(),
                c.currentStatus() == null ? null : c.currentStatus().label(), c.finalPnl(), open, c.startedAt(),
                date(c.startedAt()), c.endedAt(), c.endedAt() == null ? null : date(c.endedAt()),
                c.rows().stream().map(RowPart::of).toList());
    }

    private static LocalDate date(Instant at) {
        return MarketTime.toLocal(at).toLocalDate();
    }

    private static String local(Instant at) {
        return LOCAL_SECONDS.format(MarketTime.toLocal(at));
    }
}
