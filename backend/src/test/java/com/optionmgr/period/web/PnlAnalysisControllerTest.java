package com.optionmgr.period.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.optionmgr.common.time.MarketTime;
import com.optionmgr.period.service.FirstRecordService;
import com.optionmgr.quote.service.InMemoryQuoteTransport;
import com.optionmgr.quote.service.InMemoryQuoteTransport.Reply;
import com.optionmgr.quote.service.QuoteFetchService;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * FEAT-069 (backend): the shared time range of the P&L summary, the account value history and the statistics, and the
 * new P&L summary fields; scenario G. Fictional tickers and accounts, in-memory quotes.
 */
@SpringBootTest(properties = "optionmgr.quotes.transport=in-memory")
@AutoConfigureMockMvc
class PnlAnalysisControllerTest {

    static final String PNL = "/api/pnl-summary";
    static final String HISTORY = "/api/account-value-history";
    static final String STATS = "/api/statistics";
    static final String RANGE_MESSAGE =
            "range: 范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、LAST_12_MONTHS、ALL、CUSTOM";

    static final class MovableClock extends Clock {
        volatile Instant now = Instant.parse("2026-12-29T15:05:00Z");

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return now;
        }
    }

    @TestConfiguration
    static class ClockConfig {
        @Bean
        @Primary
        MovableClock analysisTestClock() {
            return new MovableClock();
        }
    }

    @Autowired
    MockMvc mvc;
    @Autowired
    ObjectMapper json;
    @Autowired
    JdbcTemplate jdbc;
    @Autowired
    MovableClock clock;
    @Autowired
    InMemoryQuoteTransport fake;
    @Autowired
    QuoteFetchService fetches;
    @Autowired
    FirstRecordService firstRecords;

    /** Account 测试乙. */
    long b;

    @BeforeEach
    void setUp() {
        clean();
        clock.now = MarketTime.toInstant(LocalDateTime.parse("2026-12-29T10:05:00"));
    }

    @AfterEach
    void clean() {
        for (String sql : List.of("audit_record", "stock_sell_lot", "option_contract_adjustment", "option_close_lot",
                "stock_trade WHERE split_trade_id IS NOT NULL", "stock_trade", "option_trade", "cash_ledger_entry",
                "cash_transfer", "cash_account WHERE id <> 1", "account WHERE id <> 1", "underlying_quote",
                "option_quote", "underlying_quote_close", "option_quote_close")) {
            jdbc.update("DELETE FROM " + sql);
        }
        jdbc.update("UPDATE market_data_status SET last_attempt_at = NULL, last_success_at = NULL, "
                + "last_refresh_at = NULL");
        fake.reset();
        fetches.resetCatchUp();
    }

    // ---------------------------------------------------------------- scenario G

    void scenarioG() throws Exception {
        transfer(1, "DEPOSIT", "20000.00", "2026-10-05T09:00");
        send(1, post("/api/stock-trades"), body("type", "BUY", "symbol", "ZEXA", "shares", 100, "amount", "5000.00",
                "tradedAtLocal", "2026-10-06T10:00"), 201);
        option(1, "STO", "ZEXA", "2026-11-20", "55", "CALL", "149.35", "2026-10-07T10:00");
        option(1, "BTC", "ZEXA", "2026-11-20", "55", "CALL", "50.65", "2026-10-20T10:00");
        option(1, "BTO", "QRTV", "2027-01-15", "40", "CALL", "200.65", "2026-12-02T10:00");
        option(1, "STC", "QRTV", "2027-01-15", "40", "CALL", "120.35", "2026-12-10T10:00");
        transfer(1, "FEE", "25.00", "2026-12-15T12:00");
        option(1, "STO", "ZEXA", "2027-01-15", "55", "CALL", "149.35", "2026-12-16T10:00");

        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "DEPOSIT", "3000.00", "2026-12-01T09:00");
        option(b, "STO", "QRTV", "2026-12-18", "20", "PUT", "60.00", "2026-12-03T10:00");
        send(b, post("/api/option-trades/expirations"), body("symbol", "QRTV", "expirationDate", "2026-12-18",
                "strike", "20", "optionType", "PUT", "contracts", 1), 201);

        for (LocalDate d = LocalDate.parse("2026-10-05"); !d.isAfter(LocalDate.parse("2026-12-28"));
                d = d.plusDays(1)) {
            if (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
                continue;
            }
            String t = "TIMESTAMP WITH TIME ZONE '" + d + " 21:15:00+00'";
            jdbc.update("INSERT INTO underlying_quote_close (snapshot_date, symbol, price, price_source, quote_time, "
                    + "captured_at) VALUES (DATE '" + d + "', 'ZEXA', "
                    + (d.equals(LocalDate.parse("2026-12-28")) ? "50.50" : "50.00") + ", 'CBOE', " + t + ", " + t + ")");
            for (String c : List.of("'ZEXA', DATE '2026-11-20', 55, 'CALL'", "'ZEXA', DATE '2027-01-15', 55, 'CALL'",
                    "'QRTV', DATE '2027-01-15', 40, 'CALL'", "'QRTV', DATE '2026-12-18', 20, 'PUT'")) {
                jdbc.update("INSERT INTO option_quote_close (snapshot_date, symbol, expiration_date, strike, "
                        + "option_type, bid, ask, quote_time, captured_at, quote_source) VALUES (DATE '" + d + "', " + c
                        + ", 1.50, 1.50, " + t + ", " + t + ", 'CBOE')");
            }
        }
        fake.configure(new InMemoryQuoteTransport.Sources(true, Map.of("ZEXA", Reply.of(200,
                "{\"timestamp\":\"2026-12-29 10:05:00\",\"data\":{\"symbol\":\"ZEXA\",\"current_price\":51.00,"
                        + "\"bid\":0,\"ask\":0,\"prev_day_close\":50.50,\"options\":[{\"option\":"
                        + "\"ZEXA270115C00055000\",\"bid\":1.60,\"ask\":1.60}]}}")), Map.of()));
        send(1, post("/api/market-data/refresh"), null, 200);
    }

    // ---------------------------------------------------------------- acceptance criteria

    @Test
    void ac1_ac2_allTime_monthSeries_symbolRanking() throws Exception {
        scenarioG();
        JsonNode p = read(1, PNL + "?range=ALL");
        assertThat(p).hasSize(19);
        assertThat(p.get("startDate").isNull()).isTrue();
        assertThat(p.get("endDate").isNull()).isTrue();
        assertThat(p.get("closedCount").asInt()).isEqualTo(2);
        assertThat(p.get("realizedPnlTotal").asText()).isEqualTo("18.40");
        assertThat(p.at("/unrealized/quotesLastSuccessAtLocal").asText()).isEqualTo("2026-12-29T10:05:00");
        assertThat(p.get("period")).isEqualTo(json.readTree("""
                { "asOfDate": "2026-12-29", "range": "ALL", "startDate": "2026-10-05", "endDate": "2026-12-29" }"""));
        assertThat(p.get("allTime")).isEqualTo(json.readTree("""
                {
                  "option": { "realizedPnl": "18.40", "unrealizedPnl": "-10.65", "pnl": "7.75" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnl": "100.00", "pnl": "100.00" },
                  "dividends": null, "interest": null,
                  "beforeFees": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "107.75" },
                  "accountFees": "-25.00",
                  "total": { "realizedPnl": "18.40", "unrealizedPnl": "89.35", "pnl": "82.75" }
                }"""));
        assertThat(p.get("realizedPlusUnrealizedAfterFees").asText()).isEqualTo("82.75");
        assertThat(p.get("monthSeries")).isEqualTo(json.readTree("""
                [
                  { "month": "2026-10", "closedCount": 1, "realizedPnl": "98.70",
                    "option": { "closedCount": 1, "realizedPnl": "98.70" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                  { "month": "2026-11", "closedCount": 0, "realizedPnl": "0.00",
                    "option": { "closedCount": 0, "realizedPnl": "0.00" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } },
                  { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
                    "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } }
                ]"""));
        assertThat(rows(p.get("byMonth"), "month")).containsExactly("2026-12 1 -80.30", "2026-10 1 98.70");
        assertThat(rows(p.get("bySymbol"), "symbol")).containsExactly("QRTV 1 -80.30", "ZEXA 1 98.70");
        assertThat(rows(p.get("symbolRanking"), "symbol")).containsExactly("ZEXA 1 98.70", "QRTV 1 -80.30");

        JsonNode h = read(1, HISTORY + "?range=ALL").get("summary");
        assertThat(h.at("/latest/totalValue").asText()).isEqualTo("20042.75");
        assertThat(h.at("/latest/netInvested").asText()).isEqualTo("20000.00");
        assertThat(h.get("rangePnl").asText()).isEqualTo("42.75");
        assertThat(h.get("gapCount").asInt()).isZero();
    }

    @Test
    void ac3_statisticsAll_keepsItsOwnStartDate() throws Exception {
        scenarioG();
        JsonNode s = read(1, STATS + "?range=ALL");
        assertThat(s.get("startDate").asText()).isEqualTo("2026-10-01");
        assertThat(s.at("/period/startDate").asText()).isEqualTo("2026-10-05");
        assertThat(s.at("/monthlyPremium/net").asText()).isEqualTo("167.75");
        assertThat(s.at("/winLoss/winRatePercent").asText()).isEqualTo("50.0");
        assertThat(s.at("/endings/byType/0/percent").asText()).isEqualTo("100.0");
        // no range = LAST_12_MONTHS, as before
        assertThat(read(1, STATS)).isEqualTo(read(1, STATS + "?range=LAST_12_MONTHS"));
    }

    @Test
    void ac4_ac5_customRange_allTimeStays_feesOfTheRange() throws Exception {
        scenarioG();
        JsonNode p = read(1, PNL + "?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28");
        assertThat(p.get("startDate").asText()).isEqualTo("2026-12-10");
        assertThat(p.get("endDate").asText()).isEqualTo("2026-12-28");
        assertThat(p.get("closedCount").asInt()).isEqualTo(1);
        assertThat(p.get("realizedPnlTotal").asText()).isEqualTo("-80.30");
        assertThat(p.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(p.get("realizedPlusUnrealized").isNull()).isTrue();
        assertThat(p.get("realizedPlusUnrealizedAfterFees").isNull()).isTrue();
        assertThat(rows(p.get("monthSeries"), "month")).containsExactly("2026-12 1 -80.30");

        JsonNode h = read(1, HISTORY + "?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28");
        assertThat(h.at("/summary/rangePnl").asText()).isEqualTo("24.35");
        assertThat(h.at("/summary/breakdown/stock/pnl").asText()).isEqualTo("50.00");
        assertThat(h.at("/summary/breakdown/option/pnl").asText()).isEqualTo("-0.65");
        assertThat(h.at("/summary/breakdown/accountFees").asText()).isEqualTo("-25.00");
        assertThat(h.get("points")).hasSize(12);

        JsonNode fee = read(1, PNL + "?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-28");
        assertThat(fee.get("closedCount").asInt()).isZero();
        assertThat(fee.get("accountFees").asText()).isEqualTo("-25.00");
        assertThat(rows(fee.get("monthSeries"), "month")).containsExactly("2026-12 0 0.00");
        assertThat(fee.get("symbolRanking")).isEmpty();
        JsonNode feeHistory = read(1, HISTORY + "?range=CUSTOM&startDate=2026-12-15&endDate=2026-12-28");
        assertThat(feeHistory.at("/summary/rangePnl").asText()).isEqualTo("49.35");
        assertThat(feeHistory.at("/summary/breakdown/accountFees").isNull()).isTrue();

        // a range without the fee: only the top-level amount disappears
        JsonNode before = read(1, PNL + "?range=CUSTOM&endDate=2026-12-14");
        assertThat(before.get("accountFees").isNull()).isTrue();
        assertThat(before.at("/allTime/accountFees").asText()).isEqualTo("-25.00");
    }

    @Test
    void ac6_twelveMonths_andOnlyOneDate() throws Exception {
        scenarioG();
        JsonNode y = read(1, PNL + "?range=LAST_12_MONTHS");
        assertThat(y.get("startDate").asText()).isEqualTo("2026-01-01");
        assertThat(y.get("endDate").asText()).isEqualTo("2026-12-29");
        List<String> months = rows(y.get("monthSeries"), "month");
        assertThat(months).hasSize(12).startsWith("2026-01 0 0.00").endsWith("2026-10 1 98.70", "2026-11 0 0.00",
                "2026-12 1 -80.30");
        assertThat(months.subList(0, 9)).allMatch(m -> m.endsWith(" 0 0.00"));

        JsonNode from = read(1, PNL + "?range=CUSTOM&startDate=2026-12-01");
        assertThat(from.get("startDate").asText()).isEqualTo("2026-12-01");
        assertThat(from.get("endDate").isNull()).isTrue();
        assertThat(from.at("/period/endDate").asText()).isEqualTo("2026-12-29");
        assertThat(rows(from.get("monthSeries"), "month")).containsExactly("2026-12 1 -80.30");
        assertThat(read(1, PNL + "?startDate=2026-12-01")).as("the old request").isEqualTo(from);
        assertThat(read(1, STATS + "?range=CUSTOM&startDate=2026-12-01").at("/winLoss/includedCount").asInt())
                .isEqualTo(1);
        assertThat(read(1, HISTORY + "?range=CUSTOM&startDate=2026-12-01").at("/points/0/date").asText())
                .isEqualTo("2026-12-01");

        JsonNode until = read(1, PNL + "?range=CUSTOM&endDate=2026-11-30");
        assertThat(until.get("startDate").isNull()).isTrue();
        assertThat(rows(until.get("monthSeries"), "month")).containsExactly("2026-10 1 98.70", "2026-11 0 0.00");
        JsonNode s = read(1, STATS + "?range=CUSTOM&endDate=2026-11-30");
        assertThat(s.get("startDate").asText()).isEqualTo("2026-10-05");
        assertThat(s.at("/monthlyPremium/months")).hasSize(2);
        assertThat(read(1, PNL + "?endDate=2026-11-30")).isEqualTo(until);
    }

    @Test
    void ac8_allAccounts() throws Exception {
        scenarioG();
        JsonNode p = read("ALL", PNL + "?range=ALL");
        assertThat(p.at("/period/startDate").asText()).isEqualTo("2026-10-05");
        assertThat(p.at("/allTime/option/pnl").asText()).isEqualTo("67.75");
        assertThat(p.at("/allTime/beforeFees/pnl").asText()).isEqualTo("167.75");
        assertThat(p.at("/allTime/total/pnl").asText()).isEqualTo("142.75");
        assertThat(p.get("closedCount").asInt()).isEqualTo(3);
        assertThat(rows(p.get("monthSeries"), "month"))
                .containsExactly("2026-10 1 98.70", "2026-11 0 0.00", "2026-12 2 -20.30");
        assertThat(rows(p.get("symbolRanking"), "symbol")).containsExactly("ZEXA 1 98.70", "QRTV 2 -20.30");
        JsonNode h = read("ALL", HISTORY + "?range=ALL");
        assertThat(h.at("/summary/latest/totalValue").asText()).isEqualTo("23102.75");
        assertThat(h.at("/summary/rangePnl").asText()).isEqualTo("102.75");
        assertThat(h.get("period")).isEqualTo(p.get("period"));
        assertThat(read(b, PNL + "?range=ALL").at("/period/startDate").asText()).isEqualTo("2026-12-01");
        assertThat(send("ALL", get(STATS + "?range=ALL"), null, 400).get("code").asText())
                .isEqualTo("ALL_ACCOUNTS_NOT_SUPPORTED");
    }

    // ---------------------------------------------------------------- the three endpoints agree

    static final List<String> RANGES = List.of("range=LAST_1_MONTH", "range=LAST_3_MONTHS", "range=THIS_YEAR",
            "range=LAST_12_MONTHS", "range=ALL", "range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28",
            "range=CUSTOM&startDate=2026-12-01", "range=CUSTOM&endDate=2026-11-30",
            "range=CUSTOM&endDate=2026-10-06", // records, but none relevant
            "range=CUSTOM&endDate=2026-10-04", // before the first record
            "range=CUSTOM&startDate=2027-02-10", // after today
            "range=CUSTOM&startDate=2026-12-20&endDate=2027-02-10");

    @Test
    void samePeriod_sameMonths_sameRanking_sameAllTime() throws Exception {
        scenarioG();
        for (Object account : List.of(1, b)) {
            JsonNode allTime = read(account, PNL).get("allTime");
            for (String q : RANGES) {
                JsonNode p = read(account, PNL + "?" + q);
                JsonNode s = read(account, STATS + "?" + q);
                assertThat(read(account, HISTORY + "?" + q).get("period")).as(q).isEqualTo(p.get("period"));
                assertThat(s.get("period")).as(q).isEqualTo(p.get("period"));
                assertThat(p.get("allTime")).as(q).isEqualTo(allTime);
                assertThat(p.get("symbolRanking")).as(q).isEqualTo(s.get("bySymbol"));
                // no dividends (FEAT-070): the table is the ranking
                assertThat(p.get("symbolTable")).as(q).hasSameSizeAs(p.get("symbolRanking"));
                for (int i = 0; i < p.get("symbolTable").size(); i++) {
                    ObjectNode row = p.at("/symbolTable/" + i).deepCopy();
                    assertThat(row.remove("dividends").isNull()).as(q).isTrue();
                    assertThat(row).as(q).isEqualTo(p.at("/symbolRanking/" + i));
                }
                assertThat(rows(p.get("monthSeries"), "month")).as(q)
                        .isEqualTo(rows(s.at("/monthlyRealized/months"), "month"));
            }
        }
        JsonNode future = read(1, PNL + "?range=CUSTOM&startDate=2027-02-10");
        assertThat(future.at("/period/endDate").asText()).isEqualTo("2027-02-10");
        assertThat(rows(future.get("monthSeries"), "month")).containsExactly("2027-02 0 0.00");
        assertThat(read(1, PNL + "?range=CUSTOM&endDate=2026-10-04").at("/period/startDate").isNull()).isTrue();
        assertThat(read(1, PNL + "?range=CUSTOM&endDate=2026-10-06").get("monthSeries")).isEmpty();
        JsonNode none = read(1, HISTORY + "?range=CUSTOM&endDate=2026-10-04");
        assertThat(none.get("points")).isEmpty();
        assertThat(none.at("/summary/latest").isNull()).isTrue();
    }

    @Test
    void oldRequests_haveTheOldFieldsUnchanged() throws Exception {
        scenarioG();
        JsonNode old = read(1, PNL);
        assertThat(old).isEqualTo(read(1, PNL + "?range=ALL"));
        assertThat(old).isEqualTo(read(1, PNL + "?range=&startDate=&endDate="));
        JsonNode dates = read(1, PNL + "?startDate=2026-12-10&endDate=2026-12-28");
        assertThat(dates).isEqualTo(read(1, PNL + "?range=CUSTOM&startDate=2026-12-10&endDate=2026-12-28"));
        ObjectNode fields = dates.deepCopy();
        fields.remove(List.of("period", "allTime", "monthSeries", "symbolRanking", "symbolTable",
                "unrealized"));
        assertThat(fields).isEqualTo(json.readTree("""
                {
                  "startDate": "2026-12-10", "endDate": "2026-12-28", "closedCount": 1, "realizedPnlTotal": "-80.30",
                  "option": { "closedCount": 1, "realizedPnl": "-80.30" },
                  "stock": { "closedCount": 0, "realizedPnl": "0.00" },
                  "bySymbol": [ { "symbol": "QRTV", "closedCount": 1, "realizedPnl": "-80.30",
                    "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "byMonth": [ { "month": "2026-12", "closedCount": 1, "realizedPnl": "-80.30",
                    "option": { "closedCount": 1, "realizedPnl": "-80.30" }, "stock": { "closedCount": 0, "realizedPnl": "0.00" } } ],
                  "realizedPlusUnrealized": null, "dividends": null, "interest": null, "accountFees": "-25.00", "realizedPlusUnrealizedAfterFees": null
                }"""));
        assertThat(read(1, HISTORY)).isEqualTo(read(1, HISTORY + "?range=ALL"));
    }

    // ---------------------------------------------------------------- the first record

    /** The light query equals AccountHistory.firstRecordDate, which the value history's ALL period is made of. */
    @Test
    void firstRecord_isTheReplayedOne_ofAnyKind() throws Exception {
        assertFirstRecord(null);
        transfer(1, "DEPOSIT", "500.00", "2026-12-02T09:00");
        option(1, "BTO", "QRTV", "2027-01-15", "40", "CALL", "200.65", "2026-12-02T10:00");
        assertFirstRecord("2026-12-02");
        send(1, post("/api/stock-trades"), body("type", "TRANSFER_IN", "symbol", "ZEXA", "shares", 100, "amount",
                "4800.00", "tradeDate", "2026-11-13"), 201);
        assertFirstRecord("2026-11-13");
        // 23:30 New York is the next day in UTC
        transfer(1, "DEPOSIT", "2.00", "2026-10-30T23:30");
        assertFirstRecord("2026-10-30");
        b = send(1, post("/api/accounts"), body("name", "测试乙"), 201).get("id").asLong();
        transfer(b, "DEPOSIT", "3000.00", "2026-10-01T09:00");
        assertFirstRecord("2026-10-30");
        assertThat(firstRecords.firstRecordDate(List.of(1L, b))).isEqualTo("2026-10-01");
        assertThat(read("ALL", HISTORY).at("/period/startDate").asText()).isEqualTo("2026-10-01");
        assertThat(read("ALL", PNL).at("/period/startDate").asText()).isEqualTo("2026-10-01");
    }

    void assertFirstRecord(String expected) throws Exception {
        LocalDate date = expected == null ? null : LocalDate.parse(expected);
        assertThat(firstRecords.firstRecordDate(List.of(1L))).isEqualTo(date);
        for (String url : List.of(HISTORY, PNL, STATS + "?range=ALL")) {
            assertThat(read(1, url).at("/period/startDate").asText()).as(url).isEqualTo(String.valueOf(expected));
        }
    }

    @Test
    void noRecords_andOnlyADeposit() throws Exception {
        JsonNode p = read(1, PNL + "?range=ALL");
        assertThat(p.get("period")).isEqualTo(json.readTree("""
                { "asOfDate": "2026-12-29", "range": "ALL", "startDate": null, "endDate": "2026-12-29" }"""));
        assertThat(p.get("allTime")).isEqualTo(json.readTree("""
                {
                  "option": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
                  "stock": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" },
                  "dividends": null, "interest": null, "beforeFees": null, "accountFees": null,
                  "total": { "realizedPnl": "0.00", "unrealizedPnl": "0.00", "pnl": "0.00" }
                }"""));
        assertThat(p.get("monthSeries")).isEmpty();
        assertThat(p.get("symbolRanking")).isEmpty();
        // the preset ranges have their months anyway
        assertThat(read(1, PNL + "?range=THIS_YEAR").get("monthSeries")).hasSize(12);

        transfer(1, "DEPOSIT", "100.00", "2026-01-05T09:00");
        JsonNode cashOnly = read(1, PNL + "?range=ALL");
        assertThat(cashOnly.at("/period/startDate").asText()).isEqualTo("2026-01-05");
        assertThat(cashOnly.get("monthSeries")).as("cash is no relevant record").isEmpty();
    }

    // ---------------------------------------------------------------- errors

    @Test
    void sameErrors() throws Exception {
        for (String url : List.of(PNL, HISTORY, STATS)) {
            assertThat(error(url + "?range=WEEK")).isEqualTo("BAD_REQUEST [" + RANGE_MESSAGE + "]");
            assertThat(error(url + "?range=all&startDate=x&endDate=2026-02-30")).isEqualTo("BAD_REQUEST "
                    + "[endDate: 日期格式不正确（YYYY-MM-DD）, " + RANGE_MESSAGE + ", startDate: 日期格式不正确（YYYY-MM-DD）]");
            assertThat(error(url + "?range=CUSTOM"))
                    .isEqualTo("VALIDATION_ERROR [startDate: 自定义范围至少要填开始日期或结束日期]");
            assertThat(error(url + "?range=CUSTOM&startDate=2026-12-28&endDate=2026-12-10"))
                    .isEqualTo("VALIDATION_ERROR [endDate: 开始日期不能晚于结束日期]");
            assertThat(error(url + "?range=ALL&startDate=2026-12-28"))
                    .isEqualTo("VALIDATION_ERROR [range: 只有自定义范围可以指定开始 / 结束日期]");
        }
        // the old request keeps its own errors
        assertThat(error(PNL + "?startDate=2026-12-28&endDate=2026-12-10"))
                .isEqualTo("VALIDATION_ERROR [endDate: 开始日期不能晚于结束日期]");
        assertThat(error(PNL + "?startDate=x")).isEqualTo("BAD_REQUEST [startDate: 日期格式不正确（YYYY-MM-DD）]");
        // the account header first
        assertThat(send("999", get(PNL + "?range=WEEK"), null, 404).get("code").asText())
                .isEqualTo("ACCOUNT_NOT_FOUND");
    }

    // ---------------------------------------------------------------- helpers

    String error(String url) throws Exception {
        JsonNode e = send(1, get(url), null, 400);
        List<String> details = new ArrayList<>();
        e.get("details").forEach(d -> details.add(d.get("field").asText() + ": " + d.get("message").asText()));
        return e.get("code").asText() + " " + details;
    }

    /** "key count pnl" of month / symbol rows. */
    static List<String> rows(JsonNode rows, String key) {
        assertThat(rows).isInstanceOf(ArrayNode.class);
        List<String> out = new ArrayList<>();
        rows.forEach(r -> out.add(r.get(key).asText() + " " + r.get("closedCount").asText() + " "
                + r.get("realizedPnl").asText()));
        return out;
    }

    void transfer(long account, String type, String amount, String time) throws Exception {
        send(account, post("/api/cash/transfers"), body("type", type, "amount", amount, "occurredAtLocal", time), 201);
    }

    void option(long account, String action, String symbol, String exp, String strike, String type, String net,
                String time) throws Exception {
        send(account, post(action.endsWith("C") ? "/api/option-trades/closes" : "/api/option-trades"),
                body("symbol", symbol, "expirationDate", exp, "strike", strike, "optionType", type, "action", action,
                        "contracts", 1, "netAmount", net, "tradedAtLocal", time), 201);
    }

    static Map<String, Object> body(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            m.put((String) kv[i], kv[i + 1]);
        }
        return m;
    }

    JsonNode read(Object account, String url) throws Exception {
        return send(account, get(url), null, 200);
    }

    JsonNode send(Object account, MockHttpServletRequestBuilder req, Map<String, Object> body, int expected)
            throws Exception {
        req.header("X-Account-Id", account.toString());
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        MvcResult r = mvc.perform(req).andReturn();
        String raw = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(raw).isEqualTo(expected);
        return raw.isEmpty() ? null : json.readTree(raw);
    }
}
