package com.optionmgr.cash.repository;

import com.optionmgr.cash.domain.TransferType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CashTransferRepository extends JpaRepository<CashTransferEntity, Long> {

    /** A transfer of the given account; one of another account is "not found" (FEAT-033). */
    Optional<CashTransferEntity> findByIdAndAccountId(Long id, Long accountId);

    /** FEAT-067 / FEAT-068: every fee, dividend and interest of some accounts, any order. */
    List<CashTransferEntity> findByAccountIdInAndTypeIn(Collection<Long> accountIds,
                                                        Collection<TransferType> types);
}
