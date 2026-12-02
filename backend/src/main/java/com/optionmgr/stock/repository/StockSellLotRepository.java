package com.optionmgr.stock.repository;

import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

/** FEAT-054: stored lot selections of stock outflows. */
public interface StockSellLotRepository extends JpaRepository<StockSellLotEntity, StockSellLotEntity.Key> {

    List<StockSellLotEntity> findByAccountId(long accountId);

    List<StockSellLotEntity> findBySellTradeIdIn(Collection<Long> sellTradeIds);
}
