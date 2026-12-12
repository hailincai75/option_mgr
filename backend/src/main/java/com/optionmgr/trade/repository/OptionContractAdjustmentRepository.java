package com.optionmgr.trade.repository;

import com.optionmgr.trade.domain.OptionType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

/** FEAT-062 adjusted contracts. */
public interface OptionContractAdjustmentRepository extends JpaRepository<OptionContractAdjustmentEntity, Long> {

    List<OptionContractAdjustmentEntity> findByAccountIdOrderByIdAsc(Long accountId);

    List<OptionContractAdjustmentEntity> findByAccountIdInOrderByIdAsc(Collection<Long> accountIds);

    List<OptionContractAdjustmentEntity> findBySplitTradeIdOrderByIdAsc(Long splitTradeId);

    List<OptionContractAdjustmentEntity> findByAccountIdAndDeliverableSymbol(Long accountId, String deliverableSymbol);

    List<OptionContractAdjustmentEntity> findByAccountIdAndNewSymbol(Long accountId, String newSymbol);

    /** The adjusted contract with this key (strike compared by the database). */
    Optional<OptionContractAdjustmentEntity> findByAccountIdAndNewSymbolAndExpirationDateAndStrikeAndOptionType(
            Long accountId, String newSymbol, LocalDate expirationDate, BigDecimal strike, OptionType optionType);
}
