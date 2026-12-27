package com.optionmgr.quote.repository;

import java.time.LocalDate;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

/** FEAT-016 Q142 close snapshots. */
public interface OptionQuoteCloseRepository extends JpaRepository<OptionQuoteCloseEntity, Long> {

    List<OptionQuoteCloseEntity> findBySnapshotDate(LocalDate snapshotDate);

    /** FEAT-064: both ends included. */
    List<OptionQuoteCloseEntity> findBySnapshotDateBetween(LocalDate from, LocalDate to);
}
