package com.optionmgr.stock.service;

import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.stock.domain.SplitMessages;
import com.optionmgr.stock.domain.StockTimes;
import com.optionmgr.stock.domain.StockTradeType;
import com.optionmgr.stock.repository.StockTradeEntity;
import com.optionmgr.stock.repository.StockTradeRepository;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.repository.OptionContractAdjustmentEntity;
import com.optionmgr.trade.repository.OptionContractAdjustmentRepository;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * FEAT-028 / FEAT-062 checks other writes must pass while a symbol has splits: R7 (stock and option records at or
 * before the latest split point are locked, Q321, FEAT-062 rule 10). FEAT-028 R6 is superseded by FEAT-062. Callers
 * hold the account lock.
 */
@Component
public class StockSplitGuard {

    private final StockTradeRepository stockTrades;
    private final OptionContractAdjustmentRepository adjustments;

    public StockSplitGuard(StockTradeRepository stockTrades, OptionContractAdjustmentRepository adjustments) {
        this.stockTrades = stockTrades;
        this.adjustments = adjustments;
    }

    /** The symbol's splits in the account, oldest first. */
    public List<StockTradeEntity> splits(long accountId, String symbol) {
        return stockTrades.findByAccountIdAndSymbolAndTypeOrderByTradedAtAscIdAsc(accountId, symbol,
                StockTradeType.SPLIT);
    }

    public Optional<StockTradeEntity> latestSplit(long accountId, String symbol) {
        List<StockTradeEntity> all = splits(accountId, symbol);
        return all.isEmpty() ? Optional.empty() : Optional.of(all.get(all.size() - 1));
    }

    /**
     * R7: a stock record at any of {@code times} (its old and new time) would be at or before the latest split point
     * of the symbol.
     *
     * @throws ApiException STOCK_SPLIT_LOCKED
     */
    public void checkStockLock(long accountId, String symbol, Instant... times) {
        Optional<StockTradeEntity> latest = latestSplit(accountId, symbol);
        if (latest.isEmpty()) {
            return;
        }
        for (Instant t : times) {
            if (t != null && !t.isAfter(latest.get().getTradedAt())) {
                throw locked(symbol, latest.get());
            }
        }
    }

    public static ApiException locked(String symbol, StockTradeEntity split) {
        return new ApiException(ErrorCode.STOCK_SPLIT_LOCKED, SplitMessages.locked(symbol,
                StockTimes.marketDate(split.getTradedAt()), split.splitRatio(), split.getTradedAt()));
    }

    /**
     * FEAT-062 rule 10 (R7 for options): an option record at any of {@code times} (old and new time of an edit) is
     * at or before the latest split point of its deliverable symbol.
     *
     * @throws ApiException STOCK_SPLIT_LOCKED (option wording)
     */
    public void checkOptionLock(long accountId, ContractKey contract, Instant... times) {
        String symbol = adjustments.findByAccountIdAndNewSymbolAndExpirationDateAndStrikeAndOptionType(accountId,
                        contract.symbol(), contract.expirationDate(), contract.strike(), contract.optionType())
                .map(OptionContractAdjustmentEntity::getDeliverableSymbol).orElse(contract.symbol());
        Optional<StockTradeEntity> latest = latestSplit(accountId, symbol);
        if (latest.isEmpty()) {
            return;
        }
        for (Instant t : times) {
            if (t != null && !t.isAfter(latest.get().getTradedAt())) {
                StockTradeEntity split = latest.get();
                throw new ApiException(ErrorCode.STOCK_SPLIT_LOCKED, SplitMessages.optionLocked(symbol,
                        StockTimes.marketDate(split.getTradedAt()), split.splitRatio(), split.getTradedAt()));
            }
        }
    }
}
