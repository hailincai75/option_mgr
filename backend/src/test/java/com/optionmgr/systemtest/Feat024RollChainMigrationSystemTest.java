package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.optionmgr.OptionMgrApplication;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

/**
 * QA system test for the FEAT-024 upgrade (V26, new table only) on a temporary H2 file — never backend/data: trades
 * recorded before the upgrade keep every number, and their automatic chain is there at once (rule 3: "历史记录也适用").
 * Data = Z1, Z2, Z3 of scenario R in account 1.
 */
@DisplayName("FEAT-024 升级（V26）：已有记录和数字不变，历史自动成链")
class Feat024RollChainMigrationSystemTest {

    static final MutableClock CLOCK = new MutableClock(Feat016QuoteSystemTestBase.ny("2026-12-28T10:00"));

    static final List<String> READS = List.of("/api/option-trades?size=100", "/api/option-positions",
            "/api/stock-positions", "/api/closed-trades?size=100", "/api/pnl-summary", "/api/cash/summary",
            "/api/cash/ledger?size=100", "/api/audit-log?size=100", "/api/positions/underlying-summary");

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @TestConfiguration
    static class TestClock {
        @Bean
        @Primary
        Clock feat024TestClock() {
            return CLOCK;
        }
    }

    private static ConfigurableApplicationContext start(String url) {
        return new SpringApplicationBuilder(OptionMgrApplication.class, TestClock.class)
                .initializers(ctx -> ctx.getBeanFactory().registerSingleton("qaExcludeTestConfigurations",
                        new Feat061PremiumMigrationSystemTest.ExcludeTestConfigurations()))
                .run("--spring.datasource.url=" + url, "--server.port=0", "--spring.profiles.active=test");
    }

    private JsonNode call(MockMvc m, MockHttpServletRequestBuilder req, int status) throws Exception {
        MvcResult r = m.perform(req.header("X-Account-Id", "1")).andReturn();
        String body = r.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(r.getResponse().getStatus()).as(body).isEqualTo(status);
        return json.readTree(body);
    }

    private void create(MockMvc m, String path, String body) throws Exception {
        call(m, post(path).contentType(MediaType.APPLICATION_JSON).content(body), 201);
    }

    private static String trade(String action, String exp, String strike, String net, String at) {
        return "{\"symbol\":\"ZEXA\",\"expirationDate\":\"" + exp + "\",\"strike\":\"" + strike
                + "\",\"optionType\":\"CALL\",\"action\":\"" + action + "\",\"contracts\":1,\"netAmount\":\"" + net
                + "\",\"tradedAtLocal\":\"" + at + "\",\"note\":null}";
    }

    private Map<String, JsonNode> reads(MockMvc m) throws Exception {
        Map<String, JsonNode> out = new LinkedHashMap<>();
        for (String p : READS) {
            out.put(p, call(m, get(p), 200));
        }
        return out;
    }

    private long backups() throws Exception {
        try (Stream<Path> files = Files.list(dir)) {
            return files.filter(p -> p.getFileName().toString().contains("-backup-before-V")).count();
        }
    }

    private static MockMvc mvc(ConfigurableApplicationContext c) {
        return MockMvcBuilders.webAppContextSetup((WebApplicationContext) c).build();
    }

    @Test
    @DisplayName("V25 数据库升级：先备份；各接口响应逐字不变；没有写入任何关联；Z2 → Z3 自动成链 +115.05")
    void upgrade() throws Exception {
        String url = "jdbc:h2:file:" + dir.resolve("feat024db").toString().replace('\\', '/')
                + ";MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH";
        Map<String, JsonNode> before;
        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            create(m, "/api/stock-trades", "{\"type\":\"TRANSFER_IN\",\"symbol\":\"ZEXA\",\"shares\":300,"
                    + "\"amount\":\"15000.00\",\"tradeDate\":\"2026-10-01\",\"note\":null}");
            create(m, "/api/cash/transfers", "{\"type\":\"DEPOSIT\",\"amount\":\"50000.00\","
                    + "\"occurredAtLocal\":\"2026-10-01T09:00\",\"remark\":null}");
            create(m, "/api/option-trades", trade("STO", "2026-11-20", "50", "85.35", "2026-10-20T10:00"));
            create(m, "/api/option-trades/closes", trade("BTC", "2026-11-20", "50", "120.65", "2026-11-18T10:00"));
            create(m, "/api/option-trades", trade("STO", "2027-01-15", "52", "150.35", "2026-11-18T10:05"));
            before = reads(m);
        }
        JdbcTemplate db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
        V28DividendsInterestUndo.SQL.forEach(db::execute); // FEAT-068, applied after V27
        V27AccountFeeUndo.SQL.forEach(db::execute); // FEAT-067, applied after V26
        V26OptionRollLinkUndo.SQL.forEach(db::execute);
        long backupsBefore = backups();

        try (ConfigurableApplicationContext c = start(url)) {
            MockMvc m = mvc(c);
            Map<String, JsonNode> after = reads(m);
            before.forEach((p, body) -> assertThat(after.get(p)).as("unchanged by V26 (and V27, V28): %s", p).isEqualTo(body));
            assertThat(c.getBean(JdbcTemplate.class).queryForObject("SELECT COUNT(*) FROM option_roll_link", Long.class))
                    .isZero();
            JsonNode chains = call(m, get("/api/option-rolls/chains"), 200).get("chains");
            assertThat(chains).hasSize(1);
            assertThat(Feat024RollChainSystemTestBase.chainLine(chains.get(0))).as("85.35 - 120.65 + 150.35")
                    .isEqualTo("ZEXA 进行中 1 115.05 -35.30 null null [ZEXA 2027-01-15 52 C SHORT 1]");
        }
        assertThat(backups()).as("Q60 backup before V26").isEqualTo(backupsBefore + 1);
    }
}
