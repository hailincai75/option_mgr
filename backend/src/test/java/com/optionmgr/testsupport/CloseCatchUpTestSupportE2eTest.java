package com.optionmgr.testsupport;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/** FEAT-064 test support (e2e profile): POST market-data/catch-up, the manual columns of /stored, reset. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles({"test", "e2e"})
class CloseCatchUpTestSupportE2eTest {

    @Autowired
    MockMvc mvc;
    @Autowired
    ObjectMapper json;

    @BeforeEach
    @AfterEach
    void reset() throws Exception {
        call(post("/api/test-support/reset"), null);
    }

    JsonNode call(MockHttpServletRequestBuilder req, String body) throws Exception {
        if (body != null) {
            req.contentType(MediaType.APPLICATION_JSON).content(body);
        }
        var r = mvc.perform(req.header("X-Account-Id", "1")).andReturn().getResponse();
        String raw = r.getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getStatus()).as(raw).isBetween(200, 299);
        return raw.isEmpty() ? null : json.readTree(raw);
    }

    void clock(String utc) throws Exception {
        call(put("/api/test-support/clock"), "{\"now\":\"" + utc + "\"}");
    }

    JsonNode catchUp() throws Exception {
        return call(post("/api/test-support/market-data/catch-up"), null);
    }

    void scenario() throws Exception {
        clock("2026-12-17T20:00:00Z");
        call(post("/api/stock-trades"), "{\"type\":\"TRANSFER_IN\",\"symbol\":\"ZEXA\",\"shares\":100,"
                + "\"amount\":\"4800.00\",\"tradeDate\":\"2026-12-14\"}");
        call(put("/api/test-support/market-data/sources"), "{\"cboe\":{\"ZEXA\":{\"httpStatus\":200,\"body\":"
                + "{\"timestamp\":\"2026-12-16 16:15:00\",\"data\":{\"symbol\":\"ZEXA\",\"current_price\":49,"
                + "\"options\":[]}}}}}");
    }

    @Test
    void catchUp_outcomes_storedManualValues_andResetForgetsTriedPositions() throws Exception {
        scenario();
        JsonNode out = catchUp();
        assertThat(out.get("ran").asBoolean()).isFalse();
        assertThat(out.get("date").isNull()).isTrue();
        assertThat(out.get("skipReason").asText()).isEqualTo("OUTSIDE_WINDOW");
        assertThat(out.get("results")).isEmpty();
        assertThat(out.get("status").has("lastSuccessAt")).isTrue();

        clock("2026-12-18T01:00:00Z");
        out = catchUp();
        assertThat(out.get("ran").asBoolean()).isTrue();
        assertThat(out.get("date").asText()).isEqualTo("2026-12-17");
        assertThat(out.get("skipReason").isNull()).isTrue();
        assertThat(out.at("/results/0/symbol").asText()).isEqualTo("ZEXA");
        out = catchUp();
        assertThat(out.get("skipReason").asText()).as("only an older quote: tried once").isEqualTo("NOTHING_MISSING");
        assertThat(out.get("date").asText()).isEqualTo("2026-12-17");

        call(put("/api/market-data/overrides/underlyings/ZEXA"), "{\"price\":\"50.5\"}");
        JsonNode u = call(get("/api/test-support/market-data/stored"), null).at("/closeSnapshots/0/underlyings/0");
        assertThat(u.get("price").asText()).isEqualTo("49");
        assertThat(u.get("manualPrice").asText()).isEqualTo("50.5");
        assertThat(u.get("manualEnteredAt").asText()).isEqualTo("2026-12-18T01:00:00Z");

        reset();
        scenario();
        clock("2026-12-18T01:00:00Z");
        assertThat(catchUp().get("ran").asBoolean()).isTrue();
    }
}
