package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * FEAT-064 catch-up with the default data source Yahoo (contract "补记窗口" 4: quote date = {@code regularMarketTime},
 * which stays the last trading day over the weekend). Fake Yahoo only (FEAT-052 QA base), fictional ticker QRTV.
 */
@DisplayName("FEAT-064 收盘价补记（Yahoo 数据源）")
class Feat064ValueHistoryYahooSystemTest extends Feat052YahooQuotesSystemTestBase {

    @Test
    @DisplayName("周五 12-18 没运行，周六 14:00 启动补记：报价时间仍是周五 → 12-18 正常点；当天到期的 45P 也补到；再触发无缺项")
    void weekendCatchUp() {
        setNow("2026-12-18T10:30");
        accountId = "1";
        deposit("20000.00", "2026-12-18T09:35");
        openN("STO", 1, "QRTV", FEB, "50", "PUT", "380.00", "2026-12-18T10:00");
        openN("STO", 1, "QRTV", DEC, "45", "PUT", "70.00", "2026-12-18T10:05");
        String at = "2026-12-18T16:00";
        ysources().handshake(crumbOk())
                .date("QRTV", FEB, ok(qrtvFeb("50.00", at, yc(OCC_Y_P1, "3.90", "4.10", "3.95", "0.3000"))))
                .date("QRTV", DEC, ok(qrtvDec("50.00", at, yc(OCC_Y_P2, "0.05", "0.15", "0.10", "0.3500")))).apply();

        setNow("2026-12-19T14:00");
        Resp r = noAccount(() -> post("/api/test-support/market-data/catch-up", null));
        assertThat(r.status()).as("catch-up -> %s", r.body()).isEqualTo(200);
        assertThat(r.body().get("ran").asBoolean()).isTrue();
        assertThat(r.body().get("date").asText()).isEqualTo("2026-12-18");
        assertThat(allRequests()).contains("YAHOO OPTIONS QRTV " + FEB, "YAHOO OPTIONS QRTV " + DEC);

        Resp h = get("/api/account-value-history");
        assertThat(h.status()).as("history -> %s", h.body()).isEqualTo(200);
        assertThat(h.body().get("points")).hasSize(1);
        JsonNode p = h.body().get("points").get(0);
        // 20,000.00 + 380.00 + 70.00 − 400.00 − 10.00
        assertThat(p.get("date").asText() + " " + p.get("status").asText() + " " + text(p.get("totalValue")) + " "
                + text(p.get("optionMarketValue")) + " " + text(p.get("cumulativePnl")))
                .isEqualTo("2026-12-18 OK 20040.00 -410.00 40.00");

        setNow("2026-12-20T14:00");
        Resp again = noAccount(() -> post("/api/test-support/market-data/catch-up", null));
        assertThat(again.body().get("skipReason").asText()).isEqualTo("NOTHING_MISSING");
    }
}
