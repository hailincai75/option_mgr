package com.optionmgr.roll.repository;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RollLinkRepository extends JpaRepository<RollLinkEntity, RollLinkEntity.Key> {

    /** Every decision of the account in the order it was made. */
    List<RollLinkEntity> findByAccountIdOrderByCreatedAtAscCloseTradeIdAscOpenTradeIdAsc(long accountId);
}
