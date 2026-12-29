package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * FEAT-065 with the default data source Yahoo (contract example {@code "source": "YAHOO"}): the quote time is
 * {@code regularMarketTime}, not the pull time. Fake Yahoo only (FEAT-052 QA base), fictional ticker QRTV with N3, N4,
 * N8 of scenario D. No Finnhub calendar here: the dates used need only the NYSE rules.
 */
@DisplayName("FEAT-065 到期 / 指派提醒（Yahoo 数据源）")
class Feat065ExpirationAlertsYahooSystemTest extends Feat052YahooQuotesSystemTestBase {

    static final List<String> EXPIRATIONS = List.of("2026-12-31", "2027-01-04", "2027-01-15");

    /** Fake Yahoo: QRTV {@code price}, regularMarketTime {@code at}, one chain per held expiration. */
    void qrtv(String price, String at) {
        List<ObjectNode> contracts = List.of(yc("QRTV261231C00032000", "1.10", "1.30", "1.20", "0.3000"),
                yc("QRTV270104P00030000", "0.20", "0.30", "0.25", "0.3000"),
                yc("QRTV270115P00035000", "2.40", "2.60", "2.50", "0.3000"));
        YSources y = ysources().handshake(crumbOk());
        for (int i = 0; i < EXPIRATIONS.size(); i++) {
            String e = EXPIRATIONS.get(i);
            y.date("QRTV", e, ok(yBody("QRTV", price, at, EXPIRATIONS, e, List.of(contracts.get(i)))));
        }
        y.apply();
    }

    void pullAt(String now) {
        setNow(now);
        assertThat(refresh().get("performed").asBoolean()).isTrue();
    }

    JsonNode alerts() {
        Resp r = get("/api/expiration-alerts");
        assertThat(r.status()).as("alerts -> %s", r.body()).isEqualTo(200);
        return r.body();
    }

    static String rows(JsonNode rows) {
        StringBuilder out = new StringBuilder();
        for (JsonNode r : rows) {
            out.append(r.get("contractLabel").asText()).append(' ').append(r.get("moneynessLabel").asText()).append(' ')
                    .append(r.get("quote").get("label").asText()).append(' ')
                    .append(r.get("quote").get("stale").asBoolean()).append('\n');
        }
        return out.toString();
    }

    @Test
    @DisplayName("来源 YAHOO：报价时间取成交时间 10:45，价内 / 价外、过期判断和拉取失败后沿用旧价都与 CBOE 一致")
    void yahooQuotes() {
        setNow("2026-12-28T11:05");
        accountId = "1";
        deposit("30000.00", "2026-12-01T10:00");
        openN("STO", 2, "QRTV", "2027-01-04", "30", "PUT", "100.00", "2026-12-21T10:00");
        openN("BTO", 1, "QRTV", "2026-12-31", "32", "CALL", "100.00", "2026-12-21T10:00");
        openN("STO", 1, "QRTV", "2027-01-15", "35", "PUT", "100.00", "2026-12-21T10:00");
        qrtv("33.00", "2026-12-28T10:45");
        pullAt("2026-12-28T11:05");

        JsonNode a = alerts();
        assertThat(rows(a.get("attention"))).isEqualTo("QRTV 2027-01-15 35 P 价内 2.00（5.71%） QRTV 33.00（12-28 10:45） false\n");
        assertThat(rows(a.get("upcoming"))).isEqualTo("QRTV 2026-12-31 32 C 价内 1.00（3.13%） QRTV 33.00（12-28 10:45） false\n"
                + "QRTV 2027-01-04 30 P 价外 3.00（10.00%） QRTV 33.00（12-28 10:45） false\n");
        JsonNode q = a.get("attention").get(0).get("quote");
        assertThat(q).isEqualTo(json.createObjectNode().put("symbol", "QRTV").put("price", "33.00")
                .put("source", "YAHOO").put("quoteTime", "2026-12-28T15:45:00Z")
                .put("quoteTimeLocal", "2026-12-28T10:45:00").put("stale", false)
                .put("label", "QRTV 33.00（12-28 10:45）"));

        // a later pull that fails keeps the old price and time; 90 minutes count from the trade time
        ysources().handshake(crumbOk()).apply();
        pullAt("2026-12-28T12:00");
        setNow("2026-12-28T12:15:00");
        assertThat(alerts().get("attentionCount").asInt()).isEqualTo(1);
        setNow("2026-12-28T12:15:01");
        a = alerts();
        assertThat(a.get("attentionCount").asInt()).as("N3 joins as 报价已过期").isEqualTo(2);
        assertThat(rows(a.get("attention"))).contains("QRTV 33.00（12-28 10:45） true");

        // after the close Yahoo keeps returning the 16:00 trade time
        qrtv("33.00", "2026-12-28T16:00");
        pullAt("2026-12-28T20:00");
        a = alerts();
        assertThat(rows(a.get("attention"))).isEqualTo("QRTV 2027-01-15 35 P 价内 2.00（5.71%） QRTV 33.00（12-28 16:00） false\n");
        assertThat(a.get("upcomingCount").asInt()).isEqualTo(2);
    }
}
