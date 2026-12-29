package com.optionmgr.cash.repository;

import com.optionmgr.cash.domain.CashSourceType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CashLedgerEntryRepository extends JpaRepository<CashLedgerEntryEntity, Long> {

    /** Every entry of an account in replay order: by time, then entry order. */
    List<CashLedgerEntryEntity> findAllByAccountIdOrderByOccurredAtAscIdAsc(Long accountId);

    /** Entries of an account's originating records of the given kinds, in entry order. */
    List<CashLedgerEntryEntity> findByAccountIdAndSourceTypeInAndSourceIdInOrderByIdAsc(
            Long accountId, Collection<CashSourceType> sourceTypes, Collection<Long> sourceIds);

    /** FEAT-069: the time of the first record of the accounts; null = none. */
    @Query("select min(t.occurredAt) from CashLedgerEntryEntity t where t.accountId in :accountIds")
    Instant earliestOccurredAt(@Param("accountIds") Collection<Long> accountIds);
}
