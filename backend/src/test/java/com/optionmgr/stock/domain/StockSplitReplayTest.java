package com.optionmgr.stock.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * FEAT-028 replay of a split / reverse split (rules 2-4, Q316-Q318). Scenario S of the requirement: ZEXA is a
 * fictional ticker; T1 = #1, T2 = #2, S1 = #3, the split = #4.
 */
class StockSplitReplayTest {

    static final Instant SPLIT_AT = StockTimes.splitInstant(LocalDate.of(2026, 12, 7));

    private static StockRecord rec(long id, StockTradeType type, String instant, int shares, String amount) {
        return new StockRecord(id, type, Instant.parse(instant), shares, new BigDecimal(amount), null);
    }

    private static List<StockRecord> scenarioS() {
        List<StockRecord> records = new ArrayList<>();
        records.add(new StockRecord(1, StockTradeType.TRANSFER_IN, StockTimes.transferInstant(LocalDate.of(2026, 10, 1)),
                100, new BigDecimal("1000.00"), null));
        records.add(rec(2, StockTradeType.BUY, "2026-11-10T15:00:00Z", 34, "272.00"));
        records.add(rec(3, StockTradeType.SELL, "2026-11-20T15:00:00Z", 10, "120.00"));
        return records;
    }

    @Test
    void splitTimeIsEffectiveDate0930NewYork() {
        assertThat(SPLIT_AT).isEqualTo("2026-12-07T14:30:00Z");
        assertThat(StockTimes.fractionCashInstant(LocalDate.of(2026, 12, 10))).isEqualTo("2026-12-10T21:00:00Z");
    }

    @Test
    void ac1_reverseSplit8to1_fractionFromTheEarliestLotProRata() {
        List<StockRecord> records = scenarioS();
        records.add(StockRecord.split(4, SPLIT_AT, new StockSplitRatio(8, 1)));
        StockReplay.History h = StockReplay.replay(records);

        SplitOutcome s = h.splits().get(0);
        assertThat(s.sharesBefore()).isEqualTo(124);
        assertThat(s.sharesAfter()).isEqualTo(15);
        assertThat(s.costBefore()).isEqualByComparingTo("1172.00");
        assertThat(s.costAfter()).isEqualByComparingTo("1132.87");
        SplitOutcome.Fraction f = s.fraction().orElseThrow();
        assertThat(f.shares().display()).isEqualByComparingTo("0.5000");
        assertThat(f.cost()).isEqualByComparingTo("39.13");
        assertThat(f.sourceLot().sourceId()).isEqualTo(1);
        assertThat(s.lots()).extracting(SplitOutcome.LotChange::sharesAfter).containsExactly(11, 4);
        assertThat(s.lots().get(0).costAfter()).isEqualByComparingTo("860.87");
        assertThat(s.lots().get(0).fractionSource()).isTrue();
        assertThat(s.lots().get(1).costAfter()).isEqualByComparingTo("272.00");

        assertThat(h.shares()).isEqualTo(15);
        assertThat(h.openLots()).extracting(StockLot::remainingShares).containsExactly(11, 4);
        StockLot t1 = h.openLots().get(0);
        assertThat(t1.remainingCost()).isEqualByComparingTo("860.87");
        assertThat(t1.originalShares()).isEqualTo(100);
        assertThat(t1.adjustments()).singleElement().satisfies(a -> {
            assertThat(a.sharesBefore()).isEqualTo(90);
            assertThat(a.sharesAfter()).isEqualTo(11);
        });
    }

    @Test
    void ac4_forwardSplit1to2_hasNoFraction() {
        List<StockRecord> records = scenarioS();
        records.add(StockRecord.split(4, SPLIT_AT, new StockSplitRatio(1, 2)));
        StockReplay.History h = StockReplay.replay(records);
        SplitOutcome s = h.splits().get(0);
        assertThat(s.sharesAfter()).isEqualTo(248);
        assertThat(s.fraction()).isEmpty();
        assertThat(s.costAfter()).isEqualByComparingTo("1172.00");
        assertThat(h.openLots()).extracting(StockLot::remainingShares).containsExactly(180, 68);
        assertThat(h.openLots().get(0).remainingCost()).isEqualByComparingTo("900.00");
    }

    @Test
    void ac5_everyShareBecomesAFraction() {
        StockReplay.History h = StockReplay.replay(List.of(
                new StockRecord(1, StockTradeType.TRANSFER_IN, StockTimes.transferInstant(LocalDate.of(2026, 11, 1)),
                        5, new BigDecimal("50.00"), null),
                StockRecord.split(2, SPLIT_AT, new StockSplitRatio(8, 1))));
        SplitOutcome s = h.splits().get(0);
        assertThat(s.sharesAfter()).isZero();
        assertThat(s.fraction().orElseThrow().shares().display()).isEqualByComparingTo("0.6250");
        assertThat(s.fraction().orElseThrow().cost()).isEqualByComparingTo("50.00");
        assertThat(s.costAfter()).isEqualByComparingTo("0.00");
        assertThat(h.openLots()).isEmpty();
    }

    @Test
    void laterLotLeftWithNoSharesHandsItsCostToTheEarliestLot() {
        StockReplay.History h = StockReplay.replay(List.of(
                rec(1, StockTradeType.BUY, "2026-11-02T15:00:00Z", 1, "10.00"),
                rec(2, StockTradeType.BUY, "2026-11-03T15:00:00Z", 7, "70.00"),
                StockRecord.split(3, SPLIT_AT, new StockSplitRatio(8, 1))));
        SplitOutcome s = h.splits().get(0);
        assertThat(s.sharesAfter()).isEqualTo(1);
        assertThat(s.fraction()).isEmpty();
        assertThat(s.lots()).extracting(SplitOutcome.LotChange::sharesAfter).containsExactly(1, 0);
        assertThat(h.openLots()).singleElement().satisfies(l -> {
            assertThat(l.sourceId()).isEqualTo(1);
            assertThat(l.remainingCost()).isEqualByComparingTo("80.00");
        });
    }

    @Test
    void recordAt0930IsBeforeTheSplitEvenIfEnteredLater_andSalesAfterTakeAdjustedLots() {
        List<StockRecord> records = scenarioS();
        records.add(StockRecord.split(4, SPLIT_AT, new StockSplitRatio(8, 1)));
        records.add(rec(5, StockTradeType.BUY, "2026-12-07T14:30:00Z", 4, "40.00")); // 09:30 sharp, entered later
        records.add(rec(6, StockTradeType.SELL, "2026-12-07T15:00:00Z", 15, "1500.00"));
        StockReplay.History h = StockReplay.replay(records);
        assertThat(h.splits().get(0).sharesBefore()).isEqualTo(128);
        assertThat(h.splits().get(0).sharesAfter()).isEqualTo(16);
        assertThat(h.step(6).orElseThrow().sale().orElseThrow().lots()).extracting(LotSale::sourceId)
                .containsExactly(1L, 2L);
        assertThat(h.firstViolation()).isEmpty();
    }

    @Test
    void secondSplitUsesWholeSharesOfTheFirst() {
        List<StockRecord> records = scenarioS();
        records.add(StockRecord.split(4, SPLIT_AT, new StockSplitRatio(8, 1)));
        records.add(StockRecord.split(5, StockTimes.splitInstant(LocalDate.of(2026, 12, 8)), new StockSplitRatio(1, 2)));
        StockReplay.History h = StockReplay.replay(records);
        assertThat(h.splits()).hasSize(2);
        assertThat(h.splits().get(1).sharesBefore()).isEqualTo(15);
        assertThat(h.splits().get(1).sharesAfter()).isEqualTo(30);
        assertThat(h.openLots()).extracting(StockLot::remainingShares).containsExactly(22, 8);
        assertThat(h.openLots().get(0).remainingCost()).isEqualByComparingTo("860.87");
        assertThat(h.openLots().get(0).adjustments()).hasSize(2);
    }

    @Test
    void saleAfterReverseSplitBeyondAdjustedHoldingIsAViolation() {
        List<StockRecord> records = scenarioS();
        records.add(StockRecord.split(4, SPLIT_AT, new StockSplitRatio(8, 1)));
        records.add(rec(5, StockTradeType.SELL, "2026-12-07T15:00:00Z", 16, "1600.00"));
        assertThat(StockReplay.replay(records).firstViolation()).hasValueSatisfying(
                s -> assertThat(s.record().id()).isEqualTo(5));
    }

    @Test
    void ratioKindAndLabels() {
        assertThat(new StockSplitRatio(8, 1).reverse()).isTrue();
        assertThat(new StockSplitRatio(8, 1).kindLabel()).isEqualTo("合股");
        assertThat(new StockSplitRatio(1, 2).reverse()).isFalse();
        assertThat(new FractionalShares(1, 3).display()).isEqualByComparingTo("0.3333");
    }
}
