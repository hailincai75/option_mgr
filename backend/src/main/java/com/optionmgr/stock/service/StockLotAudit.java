package com.optionmgr.stock.service;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.stock.domain.LotSale;
import com.optionmgr.stock.domain.SaleMatch;
import com.optionmgr.stock.domain.StockMessages;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeType;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/** FEAT-054: the lots of a stock outflow in audit records (before / after {@code selectedLots}, changes text). */
public final class StockLotAudit {

    private static final DateTimeFormatter LOCAL_SECONDS = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss");

    private StockLotAudit() {
    }

    /** Puts {@code lotMode} and {@code selectedLots} (lot order; no cost) into an audit snapshot. */
    public static void put(Map<String, Object> snapshot, SaleMatch match) {
        snapshot.put("lotMode", match == null ? null : match.mode().name());
        snapshot.put("selectedLots", match == null ? null : match.lots().stream().map(StockLotAudit::lot).toList());
    }

    private static Map<String, Object> lot(LotSale l) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("tradeId", l.sourceId());
        m.put("type", l.sourceType().name());
        m.put("tradedAt", l.tradedAt());
        m.put("tradedAtLocal", LOCAL_SECONDS.format(MarketTime.toLocal(l.tradedAt())));
        m.put("tradeDate", l.sourceType() == StockTradeType.TRANSFER_IN
                ? StockTimes.marketDate(l.tradedAt()).toString() : null);
        m.put("shares", l.shares());
        return m;
    }

    /** "转入 2026-11-05 300 股、指派买入 2026-11-20 16:00 100 股（指定）"; null without a match. */
    public static String display(SaleMatch match) {
        if (match == null) {
            return null;
        }
        List<LotSale> lots = match.lots();
        return lots.stream().map(l -> StockMessages.lotLabel(l.sourceType(), l.tradedAt()) + " " + l.shares() + " 股")
                .collect(Collectors.joining("、")) + "（" + match.mode().label() + "）";
    }
}
