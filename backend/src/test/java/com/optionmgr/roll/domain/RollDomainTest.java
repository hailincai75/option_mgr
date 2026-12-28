package com.optionmgr.roll.domain;

import static org.assertj.core.api.Assertions.assertThat;

import com.optionmgr.common.time.MarketTime;
import com.optionmgr.trade.domain.ContractKey;
import com.optionmgr.trade.domain.LotTrade;
import com.optionmgr.trade.domain.OptionType;
import com.optionmgr.trade.domain.TradeAction;
import com.optionmgr.valuation.domain.RowValuation;
import com.optionmgr.valuation.domain.ValuationStatus;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** FEAT-024 rules 2-9 without Spring. Fictional ticker; ids are the entry order. */
class RollDomainTest {

    private final Map<ContractKey, List<LotTrade>> trades = new LinkedHashMap<>();
    private final List<RollPair> manual = new ArrayList<>();
    private Set<RollPair> dismissed = Set.of();
    private long nextId = 1;
    private ValuationStatus valuation = ValuationStatus.OK;

    /** contract "2026-12-18 50C"; time "11-18 10:00"; positive cash for sells. Returns the id. */
    private long t(String time, TradeAction action, int contracts, String contract, String cash, Long... lots) {
        String[] c = contract.split(" ");
        ContractKey key = new ContractKey("ZEXA", LocalDate.parse(c[0]),
                new BigDecimal(c[1].substring(0, c[1].length() - 1)),
                c[1].endsWith("C") ? OptionType.CALL : OptionType.PUT);
        long id = nextId++;
        trades.computeIfAbsent(key, k -> new ArrayList<>()).add(new LotTrade(id,
                MarketTime.toInstant(LocalDateTime.parse("2026-" + time.replace(' ', 'T'))), action, contracts, 100,
                new BigDecimal(cash), BigDecimal.ZERO, null, lots.length == 0 ? null : List.of(lots)));
        return id;
    }

    private RollBook book() {
        return RollBook.of(trades, Map.of());
    }

    private RollGraph graph() {
        return RollGraph.of(book(), manual, dismissed);
    }

    private List<RollChain> chains() {
        return RollChains.of(book(), graph(), p -> p.lots().stream().map(l -> valuation == ValuationStatus.OK
                ? new RowValuation(valuation, new BigDecimal("-10.00"), l.remainingNetAmount()
                        .subtract(new BigDecimal("10.00")), null)
                : new RowValuation(valuation, null, null, null)).toList());
    }

    private void link(long close, long open) {
        manual.add(new RollPair(close, open));
    }

    private List<String> links() {
        return graph().links().stream().map(l -> l.pair().closeId() + "-" + l.pair().openId() + " " + l.source())
                .toList();
    }

    private String problem(long close, long open) {
        RollGraph g = graph();
        return g.problem(book().trade(close), book().trade(open)).orElse(null);
    }

    @Test
    void autoLink_sameDayAnyOrder_sameSize_laterExpiration() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "85.35");
        long b = t("11-18 10:00", TradeAction.STO, 1, "2026-12-18 52C", "150.35");
        long c = t("11-18 10:05", TradeAction.BTC, 1, "2026-11-20 50C", "-120.65", a);
        assertThat(links()).containsExactly(c + "-" + b + " AUTO");
        RollChain chain = chains().get(0);
        assertThat(chain.id()).isEqualTo("R1");
        assertThat(chain.rollCount()).isEqualTo(1);
        assertThat(chain.cumulativeNet()).isEqualByComparingTo("115.05");
        assertThat(chain.realizedPnl()).isEqualByComparingTo("-35.30");
        assertThat(chain.currentPnl()).isEqualByComparingTo("105.05");
        assertThat(chain.finalPnl()).isNull();
        assertThat(chain.rows()).extracting(r -> r.trade().id()).containsExactly(a, b, c);
        assertThat(chain.rows()).extracting(RollChain.Row::rollNumber).containsExactly(null, 1, 1);
    }

    @Test
    void sameOrEarlierExpiration_otherDay_otherSize_areOnlySuggested() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-12-18 50C", "85.35");
        long same = t("11-18 10:01", TradeAction.STO, 1, "2026-12-18 55C", "60.00");
        long earlier = t("11-18 10:02", TradeAction.STO, 1, "2026-12-11 50C", "50.00");
        long size = t("11-18 10:03", TradeAction.STO, 2, "2027-01-15 50C", "200.00");
        long day14 = t("12-02 10:00", TradeAction.STO, 1, "2027-01-15 55C", "70.00");
        t("12-03 10:00", TradeAction.STO, 1, "2027-01-15 60C", "70.00"); // day 15
        t("11-17 10:00", TradeAction.STO, 1, "2027-01-15 65C", "70.00"); // before the close
        long c = t("11-18 10:00", TradeAction.BTC, 1, "2026-12-18 50C", "-120.65", a);
        assertThat(links()).isEmpty();
        assertThat(graph().suggestions()).hasSize(1);
        assertThat(graph().suggestions().get(0).opens()).extracting(RollTrade::id)
                .containsExactly(same, earlier, size, day14);
        assertThat(graph().eligibleOpens(book().trade(c))).hasSize(5);
        assertThat(chains()).isEmpty();
    }

    @Test
    void longRoll_stcToBto() {
        long a = t("10-20 10:00", TradeAction.BTO, 1, "2026-11-20 50C", "-300.00");
        t("11-18 10:00", TradeAction.STC, 1, "2026-11-20 50C", "100.00", a);
        t("11-18 10:05", TradeAction.BTO, 1, "2026-12-18 50C", "-250.00");
        RollChain c = chains().get(0);
        assertThat(c.direction()).hasToString("LONG");
        assertThat(c.cumulativeNet()).isEqualByComparingTo("-450.00");
        assertThat(c.realizedPnl()).isEqualByComparingTo("-200.00");
    }

    @Test
    void backfillMakesItAmbiguous_autoLinkIsWithdrawn_theUsersDecisionsDoNotMakeItOneToOne() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "85.35");
        long c = t("11-18 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-120.65", a);
        long b = t("11-18 10:05", TradeAction.STO, 1, "2026-12-18 52C", "150.35");
        assertThat(links()).hasSize(1);
        long d = t("11-18 10:10", TradeAction.STO, 1, "2026-12-18 55C", "100.00");
        assertThat(links()).isEmpty();
        assertThat(graph().suggestions().get(0).opens()).extracting(RollTrade::id).containsExactly(b, d);
        dismissed = Set.of(new RollPair(c, d));
        assertThat(links()).isEmpty();
        assertThat(graph().suggestions().get(0).opens()).extracting(RollTrade::id).containsExactly(b);
        link(c, b);
        assertThat(links()).containsExactly(c + "-" + b + " MANUAL");
    }

    @Test
    void circularLinksAreRejected_andAnAutoLinkNeverClosesACircle() {
        // all on one day: Mar closed -> Feb opened -> Feb closed -> (auto) Mar opened
        long mar = t("11-18 09:30", TradeAction.STO, 1, "2027-03-19 50C", "300.00");
        long c1 = t("11-18 10:00", TradeAction.BTC, 1, "2027-03-19 50C", "-310.00", mar);
        long feb = t("11-18 10:05", TradeAction.STO, 1, "2027-02-19 50C", "200.00");
        long c2 = t("11-18 11:00", TradeAction.BTC, 1, "2027-02-19 50C", "-210.00", feb);
        assertThat(links()).containsExactly(c2 + "-" + mar + " AUTO");
        assertThat(problem(c1, feb)).isEqualTo(RollRules.UPSTREAM);
        link(c1, feb);
        assertThat(links()).containsExactly(c1 + "-" + feb + " MANUAL");
        assertThat(problem(c2, mar)).isEqualTo(RollRules.UPSTREAM);
        assertThat(graph().suggestions()).isEmpty();
    }

    @Test
    void changedLotSelectionCanMakeALinkCircular_theLaterLinkIsRemoved() {
        long a = t("11-18 09:30", TradeAction.STO, 1, "2027-03-19 50C", "300.00");
        long a2 = t("11-18 09:31", TradeAction.STO, 1, "2027-03-19 50C", "300.00");
        long feb = t("11-18 09:32", TradeAction.STO, 1, "2027-02-19 50C", "200.00");
        long c1 = t("11-18 10:00", TradeAction.BTC, 1, "2027-03-19 50C", "-310.00", a);
        long c2 = t("11-18 11:00", TradeAction.BTC, 1, "2027-02-19 50C", "-210.00", feb);
        List<RollPair> made = List.of(new RollPair(c1, feb), new RollPair(c2, a2));
        assertThat(RollGraph.invalid(book(), made)).isEmpty();
        List<LotTrade> march = trades.values().iterator().next();
        march.set(2, march.get(2).withLots(List.of(a2)));
        assertThat(RollGraph.invalid(book(), made)).containsExactly(new RollPair(c2, a2));
    }

    @Test
    void aCloseCoveringALotOutsideTheChain_bringsItIn_soTheIdentityHolds() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "85.00");
        long c = t("11-18 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-120.00", a);
        long b = t("11-18 10:05", TradeAction.STO, 1, "2026-12-18 52C", "150.00");
        long other = t("11-20 10:00", TradeAction.STO, 1, "2026-12-18 52C", "140.00");
        long third = t("11-21 10:00", TradeAction.STO, 1, "2026-12-18 52C", "130.00");
        t("12-01 10:00", TradeAction.BTC, 2, "2026-12-18 52C", "-100.00", b, other);
        RollChain chain = chains().get(0);
        assertThat(links()).containsExactly(c + "-" + b + " AUTO");
        assertThat(chain.rows()).extracting(r -> r.trade().id()).contains(other).doesNotContain(third);
        assertThat(chain.ending()).isEqualTo(RollChain.Ending.CLOSED);
        assertThat(chain.cumulativeNet()).isEqualByComparingTo("155.00");
        assertThat(chain.realizedPnl()).isEqualByComparingTo(chain.cumulativeNet());
        assertThat(chain.finalPnl()).isEqualByComparingTo("155.00");
    }

    @Test
    void twoChainsClosedTogetherMerge_expiredTogetherDoNot() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "10.00");
        long b = t("10-20 10:01", TradeAction.STO, 1, "2026-11-20 51C", "20.00");
        t("11-16 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-1.00", a);
        long x = t("11-16 10:05", TradeAction.STO, 1, "2026-12-18 52C", "30.00");
        t("11-17 10:00", TradeAction.BTC, 1, "2026-11-20 51C", "-2.00", b);
        long y = t("11-17 10:05", TradeAction.STO, 1, "2026-12-18 52C", "40.00");
        assertThat(chains()).extracting(RollChain::id).containsExactly("R1", "R2");

        ContractKey dec = new ContractKey("ZEXA", LocalDate.parse("2026-12-18"), new BigDecimal("52"), OptionType.CALL);
        long exp = t("12-18 16:00", TradeAction.EXP, 2, "2026-12-18 52C", "0.00");
        List<RollChain> expired = chains();
        assertThat(expired).extracting(RollChain::cumulativeNet).containsExactly(new BigDecimal("39.00"),
                new BigDecimal("58.00"));
        assertThat(expired).allSatisfy(c -> {
            RollChain.Row last = c.rows().get(c.rows().size() - 1);
            assertThat(last.trade().id()).isEqualTo(exp);
            assertThat(last.contracts()).isEqualTo(1);
            assertThat(c.ending()).isEqualTo(RollChain.Ending.EXPIRED);
            assertThat(c.finalPnl()).isEqualTo(c.realizedPnl());
        });

        trades.get(dec).removeIf(l -> l.tradeId() == exp);
        t("12-10 10:00", TradeAction.BTC, 2, "2026-12-18 52C", "-5.00", x, y);
        assertThat(chains()).extracting(RollChain::id).containsExactly("R1");
        assertThat(chains().get(0).cumulativeNet()).isEqualByComparingTo("92.00");
    }

    @Test
    void openPnlNotComputable_reasonKept() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "85.35");
        t("11-18 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-120.65", a);
        t("11-18 10:05", TradeAction.STO, 1, "2026-12-18 52C", "150.35");
        valuation = ValuationStatus.EXPIRED_PENDING;
        RollChain c = chains().get(0);
        assertThat(c.ended()).isFalse();
        assertThat(c.currentPnl()).isNull();
        assertThat(c.currentStatus()).isEqualTo(ValuationStatus.EXPIRED_PENDING);
        assertThat(c.cumulativeNet()).isEqualByComparingTo("115.05");
    }

    @Test
    void anOpenAlreadyFullyLinkedIsNotSuggested_butCanStillBeLinked() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "10.00");
        long b = t("10-20 10:01", TradeAction.STO, 1, "2026-11-20 51C", "20.00");
        long c1 = t("11-16 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-1.00", a);
        long c2 = t("11-16 10:01", TradeAction.BTC, 1, "2026-11-20 51C", "-2.00", b);
        long x = t("11-17 10:05", TradeAction.STO, 1, "2026-12-18 52C", "30.00");
        assertThat(graph().suggestions()).hasSize(2);
        link(c1, x);
        assertThat(graph().suggestions()).isEmpty();
        assertThat(graph().linkableCloses()).extracting(RollTrade::id).containsExactly(c2);
        assertThat(problem(c2, x)).isNull();
    }

    @Test
    void rejectionTexts() {
        long a = t("10-20 10:00", TradeAction.STO, 1, "2026-11-20 50C", "10.00");
        long again = t("11-18 10:00", TradeAction.STO, 1, "2026-11-20 50C", "10.00");
        long c = t("11-17 10:00", TradeAction.BTC, 1, "2026-11-20 50C", "-1.00", a);
        long buy = t("11-18 10:00", TradeAction.BTO, 1, "2026-12-18 50C", "-10.00");
        long put = t("11-18 10:00", TradeAction.STO, 1, "2026-12-18 50P", "10.00");
        assertThat(problem(a, again)).isEqualTo("只能从平仓（BTC / STC）关联到开仓");
        assertThat(problem(c, c)).isEqualTo("只能关联到开仓（STO / BTO）");
        assertThat(problem(c, again)).isEqualTo("开仓须是不同的合约（ZEXA 2026-11-20 50 C）");
        assertThat(problem(c, buy)).isEqualTo("方向须一致：BTC 只能关联 STO，STC 只能关联 BTO");
        assertThat(problem(c, put)).isEqualTo("须同为 call / put：平仓是 call，开仓是 put");
    }
}
