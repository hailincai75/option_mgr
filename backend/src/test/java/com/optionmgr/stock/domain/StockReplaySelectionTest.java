package com.optionmgr.stock.domain;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * FEAT-054: outflows with a selection (stored or specified) take exactly those lots and shares; rule 3 problems in the
 * order of the API contract; stored selections are not re-matched (Q296). Scenario Q of the requirement: T1 = transfer
 * 300 / 4,314.00 (#1), A1 = put-assignment lot 300 / 1,764.00 at 2026-11-20 16:00 (#2). QRTV is fictional.
 */
class StockReplaySelectionTest {

    private static final String T1_AT = "2026-11-05T05:00:00Z";
    private static final String A1_AT = "2026-11-20T21:00:00Z";
    private static final String NOV24_10 = "2026-11-24T15:00:00Z";

    private static StockRecord lot(long id, StockTradeType type, String at, int shares, String amount) {
        return new StockRecord(id, type, Instant.parse(at), shares, new BigDecimal(amount), null);
    }

    private static StockRecord sale(long id, String at, int shares, String amount, LotTake... takes) {
        return new StockRecord(id, StockTradeType.SELL, Instant.parse(at), shares, new BigDecimal(amount), null,
                takes.length == 0 ? null : List.of(takes), takes.length == 0 ? LotMode.FIFO : LotMode.SPECIFIED);
    }

    private static List<StockRecord> scenarioQ(StockRecord... more) {
        List<StockRecord> r = new ArrayList<>();
        r.add(lot(1, StockTradeType.TRANSFER_IN, T1_AT, 300, "4314.00"));
        r.add(lot(2, StockTradeType.ASSIGN_BUY, A1_AT, 300, "1764.00"));
        r.addAll(List.of(more));
        return r;
    }

    private static LotProblem problem(List<StockRecord> records, long id) {
        return StockReplay.replay(records).step(id).orElseThrow().lotProblem().orElseThrow();
    }

    /** AC 2: specified A1 100 -> 588.00, +112.00; T1 untouched. */
    @Test
    void ac2_specifiedLotIsTaken() {
        StockReplay.History h = StockReplay.replay(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100))));
        SaleMatch m = h.step(3).orElseThrow().sale().orElseThrow();
        assertThat(m.mode()).isEqualTo(LotMode.SPECIFIED);
        assertThat(m.lots()).singleElement().satisfies(l -> {
            assertThat(l.sourceId()).isEqualTo(2);
            assertThat(l.cost()).isEqualByComparingTo("588.00");
        });
        assertThat(m.realizedPnl()).isEqualByComparingTo("112.00");
        assertThat(h.openLots()).extracting(StockLot::remainingShares).containsExactly(300, 200);
        assertThat(h.openLots().get(1).remainingCost()).isEqualByComparingTo("1176.00");
    }

    /** AC 3: without a selection the sale is FIFO as before: T1 100 -> 1,438.00, -738.00. */
    @Test
    void ac3_withoutSelectionFifo() {
        SaleMatch m = StockReplay.replay(scenarioQ(sale(3, NOV24_10, 100, "700.00"))).step(3).orElseThrow().sale()
                .orElseThrow();
        assertThat(m.mode()).isEqualTo(LotMode.FIFO);
        assertThat(m.lots()).singleElement().satisfies(l -> assertThat(l.sourceId()).isEqualTo(1));
        assertThat(m.soldCost()).isEqualByComparingTo("1438.00");
        assertThat(m.realizedPnl()).isEqualByComparingTo("-738.00");
    }

    /** Several lots: soldLots in lot order whatever the request order; partial cost per Q87. */
    @Test
    void lotsTakenInLotOrder() {
        SaleMatch m = StockReplay.replay(scenarioQ(sale(3, NOV24_10, 400, "2800.00", new LotTake(2, 100),
                new LotTake(1, 300)))).step(3).orElseThrow().sale().orElseThrow();
        assertThat(m.lots()).extracting(LotSale::sourceId).containsExactly(1L, 2L);
        assertThat(m.soldCost()).isEqualByComparingTo("4902.00");
    }

    /** AC 6, rule 3 a-e. */
    @Test
    void ac6_ruleThreeProblems() {
        assertThat(problem(scenarioQ(sale(3, "2026-11-20T15:00:00Z", 100, "700.00", new LotTake(2, 100))), 3).kind())
                .isEqualTo(LotProblem.Kind.NOT_YET);
        LotProblem d = problem(scenarioQ(sale(3, NOV24_10, 301, "700.00", new LotTake(2, 301))), 3);
        assertThat(d.kind()).isEqualTo(LotProblem.Kind.INSUFFICIENT);
        assertThat(d.remaining()).isEqualTo(300);
        assertThat(d.requested()).isEqualTo(301);
        assertThat(problem(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(9, 100))), 3).kind())
                .isEqualTo(LotProblem.Kind.MISSING);
        assertThat(problem(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 50), new LotTake(2, 50))), 3)
                .kind()).isEqualTo(LotProblem.Kind.DUPLICATE);
        LotProblem e = problem(scenarioQ(sale(3, NOV24_10, 300, "700.00", new LotTake(2, 200))), 3);
        assertThat(e.kind()).isEqualTo(LotProblem.Kind.SUM_MISMATCH);
        assertThat(e.requested()).isEqualTo(200);
        assertThat(e.needed()).isEqualTo(300);
        // a: an outflow is not a lot (checked before the other rules)
        assertThat(problem(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100)),
                sale(4, "2026-11-25T15:00:00Z", 100, "700.00", new LotTake(3, 100), new LotTake(3, 100))), 4).kind())
                .isEqualTo(LotProblem.Kind.NOT_A_LOT);
    }

    /** AC 7: a back-filled sale taking A1 250 leaves the stored S (A1 100) only 50; a back-filled lot changes nothing. */
    @Test
    void ac7_storedSelectionIsReplayedNotRematched() {
        StockRecord s = sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100));
        LotProblem p = problem(scenarioQ(s, sale(4, "2026-11-21T15:00:00Z", 250, "1500.00", new LotTake(2, 250))), 3);
        assertThat(p.kind()).isEqualTo(LotProblem.Kind.INSUFFICIENT);
        assertThat(p.remaining()).isEqualTo(50);

        StockReplay.History h = StockReplay.replay(scenarioQ(s,
                lot(5, StockTradeType.TRANSFER_IN, "2026-11-01T04:00:00Z", 100, "1000.00")));
        SaleMatch m = h.step(3).orElseThrow().sale().orElseThrow();
        assertThat(m.lots()).singleElement().satisfies(l -> assertThat(l.sourceId()).isEqualTo(2));
        assertThat(m.realizedPnl()).isEqualByComparingTo("112.00");
        assertThat(h.firstProblem()).isEmpty();
    }

    /** A deleted lot of a stored selection is MISSING; a FIFO sale is unaffected by a stored later selection. */
    @Test
    void deletedLotAndFifoBeforeStoredSelection() {
        List<StockRecord> withoutA1 = new ArrayList<>(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100))));
        withoutA1.removeIf(r -> r.id() == 2);
        assertThat(problem(withoutA1, 3).kind()).isEqualTo(LotProblem.Kind.MISSING);

        // a FIFO sale at 11-21 takes T1 first, so the stored A1 selection stays valid
        StockReplay.History h = StockReplay.replay(scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100)),
                sale(4, "2026-11-21T15:00:00Z", 300, "2000.00")));
        assertThat(h.firstProblem()).isEmpty();
        assertThat(h.step(4).orElseThrow().sale().orElseThrow().lots()).extracting(LotSale::sourceId)
                .containsExactly(1L);
    }

    /** Lot choices: lots open right before the outflow; same-instant lots entered earlier count. */
    @Test
    void openLotsBefore() {
        List<StockRecord> records = scenarioQ(sale(3, NOV24_10, 100, "700.00", new LotTake(2, 100)));
        assertThat(StockReplay.openLotsBefore(records, Instant.parse("2026-11-20T15:00:00Z"),
                StockRecord.NOT_YET_ENTERED)).extracting(StockLot::sourceId).containsExactly(1L);
        assertThat(StockReplay.openLotsBefore(records, Instant.parse(A1_AT), StockRecord.NOT_YET_ENTERED))
                .extracting(StockLot::sourceId).containsExactly(1L, 2L);
        // the edited sale itself left out: both lots in full
        List<StockLot> lots = StockReplay.openLotsBefore(records.stream().filter(r -> r.id() != 3).toList(),
                Instant.parse(NOV24_10), 3);
        assertThat(lots).extracting(StockLot::remainingShares).containsExactly(300, 300);
    }
}
