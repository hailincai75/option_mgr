package com.optionmgr.trade.repository;

import com.optionmgr.trade.domain.OptionType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

public interface OptionTradeRepository extends JpaRepository<OptionTradeEntity, Long>,
        JpaSpecificationExecutor<OptionTradeEntity> {

    /** All trades of one contract in one account (strike compared numerically by the database), replay order. */
    List<OptionTradeEntity> findByAccountIdAndSymbolAndExpirationDateAndStrikeAndOptionTypeOrderByTradedAtAscIdAsc(
            Long accountId, String symbol, LocalDate expirationDate, BigDecimal strike, OptionType optionType);

    /** A trade of the given account; one of another account is "not found" (FEAT-033). */
    Optional<OptionTradeEntity> findByIdAndAccountId(Long id, Long accountId);

    /** FEAT-028: every record of a symbol in an account (all contracts), replay order. */
    List<OptionTradeEntity> findByAccountIdAndSymbolOrderByTradedAtAscIdAsc(Long accountId, String symbol);

    /** All trades of an account in replay order. */
    List<OptionTradeEntity> findByAccountIdOrderByTradedAtAscIdAsc(Long accountId);

    /** FEAT-039: every record of one option type (calls) of a symbol in an account, all contracts. */
    List<OptionTradeEntity> findByAccountIdAndSymbolAndOptionTypeOrderByTradedAtAscIdAsc(Long accountId, String symbol,
                                                                                         OptionType optionType);

    /** FEAT-039: lots with the given coverage status (startup inclusion of LEGACY lots). */
    List<OptionTradeEntity> findByCoverageStatus(com.optionmgr.trade.domain.CoverageStatus status);

    /** FEAT-062: the SPLIT_REMOVE / SPLIT_OPEN records of a split, id order. */
    List<OptionTradeEntity> findBySplitTradeIdOrderByIdAsc(Long splitTradeId);

    /** FEAT-062: whether any record (any action, any time) exists on this contract key. */
    boolean existsByAccountIdAndSymbolAndExpirationDateAndStrikeAndOptionType(Long accountId, String symbol,
                                                                            LocalDate expirationDate,
                                                                            BigDecimal strike,
                                                                            OptionType optionType);

    /** FEAT-062: records of several symbols (adjusted contracts delivering a symbol), replay order. */
    List<OptionTradeEntity> findByAccountIdAndSymbolInAndOptionTypeOrderByTradedAtAscIdAsc(
            Long accountId, java.util.Collection<String> symbols, OptionType optionType);
}
