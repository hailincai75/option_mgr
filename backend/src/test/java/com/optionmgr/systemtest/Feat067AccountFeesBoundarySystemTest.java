package com.optionmgr.systemtest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpMethod;

/**
 * QA boundary tests for FEAT-067 (requirement "规则" / "边界情况"): changes between the three types, cash replay, New York
 * day / month / weekend / holiday boundaries, a fee on a gap day, 全部账户 and invalid input. Cash-only accounts have a
 * point for every trading day without a close record. Amounts are worked out by hand; see
 * {@link Feat067AccountFeesSystemTestBase} for the checks made on every history.
 */
@DisplayName("FEAT-067 账户费用：边界情况")
class Feat067AccountFeesBoundarySystemTest extends Feat067AccountFeesSystemTestBase {

    private static final Map<String, String> LABEL = Map.of("DEPOSIT", "入金", "WITHDRAWAL", "出金", "FEE", "费用");

    /** A cash-only day: "date OK cash cash 0.00 0.00 net cum". */
    private static String cashDay(String date, String cash, String net, String cum) {
        return date + " OK " + cash + " " + cash + " 0.00 0.00 " + net + " " + cum;
    }

    private static String insufficientAfterEdit(String at, String available) {
        return "可用现金不足：修改后 " + at + " 时可用现金将变为 " + available;
    }

    // ============================================================================================== 三种类型互改

    @Test
    @DisplayName("三种类型互改（六个方向）：记录和流水 id 不变，流水符号、净投入、累计盈亏、审计文字都对")
    void everyTypeChange() {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        long id = okTransfer("DEPOSIT", "100.00", "2026-12-15T11:00", REMARK);
        long ledgerId = transferRow(JIA, id).get("id").asLong();
        String from = "DEPOSIT";
        int audits = 0;
        for (String to : List.of("FEE", "WITHDRAWAL", "FEE", "DEPOSIT", "WITHDRAWAL", "DEPOSIT")) {
            JsonNode saved = okPut(id, to, "100.00", "2026-12-15T11:00", REMARK);
            assertThat(saved.get("type").asText()).isEqualTo(to);
            assertThat(saved.get("ledgerEntryId").asLong()).isEqualTo(ledgerId);
            JsonNode row = transferRow(JIA, id);
            assertThat(row.get("id").asLong()).isEqualTo(ledgerId);
            assertThat(row.get("sourceType").asText()).isEqualTo(to);
            assertThat(row.get("amount").asText()).isEqualTo(to.equals("DEPOSIT") ? "100.00" : "-100.00");
            assertThat(row.get("remark").asText()).isEqualTo(REMARK);
            assertThat(row.get("occurredAt").asText()).isEqualTo("2026-12-15T16:00:00Z");
            assertThat(lineAt(JIA, "2026-12-16")).as("%s → %s", from, to).isEqualTo(switch (to) {
                case "DEPOSIT" -> cashDay("2026-12-16", "1100.00", "1100.00", "0.00");
                case "WITHDRAWAL" -> cashDay("2026-12-16", "900.00", "900.00", "0.00");
                default -> cashDay("2026-12-16", "900.00", "1000.00", "-100.00");
            });
            assertThat(accountFees(history(JIA, R1416))).isEqualTo(to.equals("FEE") ? "-100.00" : null);
            assertThat(pnl(JIA, "").get("accountFees").isNull()).isEqualTo(!to.equals("FEE"));
            JsonNode items = transferAudits(JIA, id);
            assertThat(items).hasSize(++audits);
            assertThat(items.get(0).get("summary").asText()).isEqualTo(LABEL.get(from) + " 100.00");
            assertThat(changeTexts(items.get(0))).containsExactly("类型：" + LABEL.get(from) + " → " + LABEL.get(to));
            from = to;
        }
    }

    @Test
    @DisplayName("类型、金额、时间、备注一起改：一条审计，四处改动")
    void typeWithOtherFields() {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        long id = okTransfer("WITHDRAWAL", "100.00", "2026-12-15T11:00", null);
        okPut(id, "FEE", "40.00", "2026-12-16T10:00", REMARK);
        JsonNode items = transferAudits(JIA, id);
        assertThat(items).hasSize(1);
        assertThat(changeTexts(items.get(0))).containsExactlyInAnyOrder("类型：出金 → 费用", "金额：100.00 → 40.00",
                "时间：2026-12-15 11:00 → 2026-12-16 10:00", "备注：— → " + REMARK);
        assertThat(lines(history(JIA))).containsExactly(cashDay("2026-12-14", "1000.00", "1000.00", "0.00"),
                cashDay("2026-12-15", "1000.00", "1000.00", "0.00"), cashDay("2026-12-16", "960.00", "1000.00", "-40.00"));
    }

    @Test
    @DisplayName("提交内容相同的费用 → 422 NO_CHANGES，不写审计")
    void sameContent() {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        long id = okTransfer("FEE", "25.00", X_AT, REMARK);
        Map<String, Object> before = snapshot();
        rejected422(putTransfer(id, "FEE", "25.0", X_AT + ":00", REMARK), before, "NO_CHANGES", TRANSFERS + "/" + id);
    }

    // ============================================================================================== 现金检查

    @Test
    @DisplayName("入金改为费用会重新检查现金：之后的出金变负、本笔就变负都被拒，记录不变")
    void depositToFeeRejected() {
        setNow("2026-12-16T16:30");
        long first = okTransfer("DEPOSIT", "100.00", "2026-12-14T10:00", null);
        long second = okTransfer("DEPOSIT", "50.00", "2026-12-15T10:00", null);
        okTransfer("WITHDRAWAL", "120.00", "2026-12-16T10:00", null);
        Map<String, Object> before = snapshot();
        // 100 − 50 = 50 at 12-15, then − 120 = −70
        assertThat(rejected422(putTransfer(second, "FEE", "50.00", "2026-12-15T10:00", null), before, "CASH_INSUFFICIENT",
                TRANSFERS + "/" + second)).isEqualTo(insufficientAfterEdit("2026-12-16 10:00", "−70.00"));
        assertThat(rejected422(putTransfer(first, "FEE", "100.00", "2026-12-14T10:00", null), before, "CASH_INSUFFICIENT",
                TRANSFERS + "/" + first)).isEqualTo(insufficientAfterEdit("2026-12-14 10:00", "−100.00"));
    }

    @Test
    @DisplayName("可用现金为 0.00 时出金改为费用仍成功（现金变动相同）")
    void withdrawalToFeeAlwaysPossible() {
        ding();
        long id = okTransfer("WITHDRAWAL", "1119.35", "2026-12-14T11:00", null);
        okPut(id, "FEE", "1119.35", "2026-12-14T11:00", null);
        assertThat(cashLine(JIA)).isEqualTo("4000.00 4000.00 0.00");
    }

    @Test
    @DisplayName("修改费用也不能动用冻结现金：100.00 → 1,119.36 被拒（−0.01），→ 1,119.35 成功；时间改到第一笔入金之前被拒")
    void editCannotUseFrozenCash() {
        ding();
        long id = fee("100.00", "2026-12-14T11:00");
        String path = TRANSFERS + "/" + id;
        Map<String, Object> before = snapshot();
        assertThat(rejected422(putTransfer(id, "FEE", "1119.36", "2026-12-14T11:00", null), before, "CASH_INSUFFICIENT",
                path)).isEqualTo(insufficientAfterEdit("2026-12-14 11:00", "−0.01"));
        assertThat(rejected422(putTransfer(id, "FEE", "100.00", "2026-12-14T09:00", null), before, "CASH_INSUFFICIENT",
                path)).isEqualTo(insufficientAfterEdit("2026-12-14 09:00", "−100.00"));
        okPut(id, "FEE", "1119.35", "2026-12-14T11:00", null);
        assertThat(cashLine(JIA)).isEqualTo("4000.00 4000.00 0.00");
    }

    @Test
    @DisplayName("补录费用使之后变负 → 拒绝并写明时点；删除入金使费用变负 → 拒绝；删除费用总能成功")
    void backdatedFeeAndDeletes() {
        setNow("2026-12-16T16:30");
        long deposit = okTransfer("DEPOSIT", "1000.00", "2026-12-14T10:00", null);
        okTransfer("WITHDRAWAL", "900.00", "2026-12-16T10:00", null);
        Map<String, Object> before = snapshot();
        assertThat(rejected422(postTransfer("FEE", "200.00", "2026-12-15T10:00", null), before, "CASH_INSUFFICIENT",
                TRANSFERS)).isEqualTo("可用现金不足：需要 200.00；2026-12-16 10:00 时可用现金将变为 −100.00");
        long id = fee("100.00", "2026-12-15T10:00");
        assertThat(cashLine(JIA)).isEqualTo("0.00 0.00 0.00");
        String path = TRANSFERS + "/" + deposit;
        before = snapshot();
        assertThat(rejected422(exchange(HttpMethod.DELETE, path, null), before,
                "CASH_INSUFFICIENT", path)).isEqualTo("可用现金不足：删除后 2026-12-15 10:00 时可用现金将变为 −100.00");
        okDelete(id);
        assertThat(cashLine(JIA)).isEqualTo("100.00 0.00 100.00");
    }

    // ============================================================================================== 日期边界

    @Test
    @DisplayName("期初日 23:59 不算、次日 00:00 算；期末日 23:59 算、次日 00:00 不算（美东日期）；盈亏汇总同样按美东日期两端含")
    void dayBoundaries() {
        setNow("2026-12-17T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        fee("1.00", "2026-12-14T23:59"); // 12-15 in UTC
        fee("2.00", "2026-12-15T00:00");
        fee("4.00", "2026-12-16T23:59"); // 12-17 in UTC
        fee("8.00", "2026-12-17T00:00");
        assertThat(lines(history(JIA))).containsExactly(cashDay("2026-12-14", "999.00", "1000.00", "-1.00"),
                cashDay("2026-12-15", "997.00", "1000.00", "-3.00"), cashDay("2026-12-16", "993.00", "1000.00", "-7.00"),
                cashDay("2026-12-17", "985.00", "1000.00", "-15.00"));
        assertFeesOnly(R1416, "-6.00");
        assertFeesOnly(custom("2026-12-14", "2026-12-15"), "-2.00");
        assertFeesOnly(R1516, "-4.00");
        assertFeesOnly(custom("2026-12-16", "2026-12-17"), "-8.00");
        assertFeesOnly("", "-14.00");

        assertThat(pnlLine(JIA, days("2026-12-14", "2026-12-14"))).isEqualTo("0 0.00 -1.00 null null");
        assertThat(pnlLine(JIA, days("2026-12-15", "2026-12-16"))).isEqualTo("0 0.00 -6.00 null null");
        assertThat(pnlLine(JIA, "?startDate=2026-12-16")).isEqualTo("0 0.00 -12.00 null null");
        assertThat(pnlLine(JIA, "?endDate=2026-12-15")).isEqualTo("0 0.00 -3.00 null null");
        assertThat(pnlLine(JIA, "")).isEqualTo("0 0.00 -15.00 0.00 -15.00");
        assertPnlPageEqualsHistory(JIA);
    }

    /** The whole range P&L of a cash-only account is its fees; null = no 费用 row. */
    private void assertFeesOnly(String range, String fees) {
        String pnl = fees == null ? "0.00" : fees;
        assertRows(history(JIA, range), pnl, ZERO_ROW, ZERO_ROW, "0.00 0.00 (0.00 -> 0.00) " + pnl, fees, null);
    }

    @Test
    @DisplayName("周六、圣诞节的费用算进下一个交易日的点；止于周日的范围期末是周五，不含周六的费用；盈亏汇总按费用自己的日期")
    void weekendAndHoliday() {
        setNow("2026-12-28T16:30");
        depositId("1000.00", "2026-12-16T10:00");
        fee("10.00", "2026-12-19T12:00"); // Saturday
        fee("7.00", "2026-12-25T12:00"); // Christmas, Friday
        assertThat(lines(history(JIA))).containsExactly(cashDay("2026-12-16", "1000.00", "1000.00", "0.00"),
                cashDay("2026-12-17", "1000.00", "1000.00", "0.00"), cashDay("2026-12-18", "1000.00", "1000.00", "0.00"),
                cashDay("2026-12-21", "990.00", "1000.00", "-10.00"), cashDay("2026-12-22", "990.00", "1000.00", "-10.00"),
                cashDay("2026-12-23", "990.00", "1000.00", "-10.00"), cashDay("2026-12-24", "990.00", "1000.00", "-10.00"),
                cashDay("2026-12-28", "983.00", "1000.00", "-17.00"));
        assertFeesOnly(R1618, null);
        assertFeesOnly(custom("2026-12-17", "2026-12-20"), null);
        assertFeesOnly(custom("2026-12-18", "2026-12-21"), "-10.00");
        assertFeesOnly(custom("2026-12-21", "2026-12-24"), null);
        assertFeesOnly(custom("2026-12-24", "2026-12-28"), "-7.00");
        assertThat(pnlLine(JIA, days("2026-12-19", "2026-12-20"))).isEqualTo("0 0.00 -10.00 null null");
        assertThat(pnlLine(JIA, days("2026-12-21", "2026-12-21"))).isEqualTo("0 0.00 null null null");
        assertThat(pnlLine(JIA, days("2026-12-25", "2026-12-25"))).isEqualTo("0 0.00 -7.00 null null");
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("费用当天是缺口：12-17 仍是缺口、净投入不变，从 12-18 体现；+90.00 = 股票 +100.00 − 费用 10.00")
    void feeOnGapDay() {
        jiaConverted();
        setNow("2026-12-17T12:05");
        fee("10.00", "2026-12-17T12:00");
        zexaClose("2026-12-18", "52.00", null);
        JsonNode h = history(JIA, R1618);
        assertThat(lines(h)).containsExactly(D16_FEE, "2026-12-17 GAP null 4033.70 null null 9000.00 null",
                "2026-12-18 OK 9233.70 4033.70 5200.00 0.00 9000.00 233.70");
        assertRows(h, "90.00", "0.00 100.00 (100.00 -> 200.00) 100.00", ZERO_ROW, "0.00 100.00 (100.00 -> 200.00) 90.00",
                "-10.00", null);
        // several fees in one range
        assertThat(accountFees(history(JIA))).isEqualTo("-35.00");
        assertPnlPageEqualsHistory(JIA);
    }

    @Test
    @DisplayName("16:20 之后录入的当天费用算进当天的点")
    void feeAfterTheClose() {
        jiaConverted();
        fee("3.70", "2026-12-16T16:45");
        assertThat(lineAt(JIA, "2026-12-16")).isEqualTo("2026-12-16 OK 9140.00 4040.00 5100.00 0.00 9000.00 140.00");
        assertThat(accountFees(history(JIA, R1516))).isEqualTo("-3.70");
    }

    @Test
    @DisplayName("首页本月按美东月份：11-30 23:59 的费用不算 12 月 → 总计 −3.00、本月 0.00；12-01 00:00 的算；跨年后本月 0.00")
    void dashboardMonth() {
        setNow("2026-12-01T10:00");
        assertThat(dashLine(JIA)).endsWith("fees: null");
        depositId("100.00", "2026-11-30T09:00");
        assertThat(dashLine(JIA)).endsWith("fees: null");
        fee("3.00", "2026-11-30T23:59");
        assertThat(dashLine(JIA)).isEqualTo("0.00 (0) 0.00 (0) fees: -3.00 0.00");
        fee("5.00", "2026-12-01T00:00");
        assertThat(dashLine(JIA)).isEqualTo("0.00 (0) 0.00 (0) fees: -8.00 -5.00");
        setNow("2026-12-31T23:59");
        assertThat(dashLine(JIA)).endsWith("fees: -8.00 -5.00");
        setNow("2027-01-01T00:00");
        assertThat(dashLine(JIA)).endsWith("fees: -8.00 0.00");
    }

    // ============================================================================================== 全部账户

    @Test
    @DisplayName("只有一个账户有费用：全部账户等于该账户的费用，另一个账户仍为 null；ALL 不能录入、修改、删除费用")
    void allAccountsOneWithFees() {
        jiaConverted();
        assertThat(createAccount(YI_NAME)).isEqualTo(YI);
        accountId = YI;
        depositId("2000.00", "2026-12-14T09:40");
        accountId = JIA;
        assertThat(pnlLine(ALL, "")).isEqualTo("1 68.70 -25.00 168.70 143.70");
        assertThat(pnlLine(YI, "")).isEqualTo("0 0.00 null 0.00 null");
        assertThat(dashLine(ALL)).endsWith("fees: -25.00 -25.00");
        assertThat(dashLine(YI)).endsWith("fees: null");
        assertThat(accountFees(history(ALL, R1416))).isEqualTo("-25.00");
        assertThat(accountFees(history(YI, R1416))).isNull();

        accountId = ALL;
        String one = TRANSFERS + "/" + x();
        assertGuardError(postTransfer("FEE", "1.00", X_AT, null), READ_ONLY_CODE, TRANSFERS);
        assertGuardError(putTransfer(x(), "FEE", "1.00", X_AT, null), READ_ONLY_CODE, one);
        assertGuardError(exchange(HttpMethod.DELETE, one, null), READ_ONLY_CODE, one);
        // another account does not see the record
        accountId = YI;
        assertErrorShape(putTransfer(x(), "FEE", "1.00", X_AT, null), 404, "NOT_FOUND", one);
        accountId = JIA;
        assertThat(transferRow(JIA, x()).get("amount").asText()).isEqualTo("-25.00");
    }

    // ============================================================================================== 非法输入

    @ParameterizedTest(name = "费用 {0} → {1} {2}")
    @CsvSource({"0, VALIDATION_ERROR, amount=金额必须大于 0", "-25.00, VALIDATION_ERROR, amount=金额必须大于 0",
        "25.001, VALIDATION_ERROR, amount=金额最多 2 位小数", "abc, BAD_REQUEST, "})
    void invalidAmount(String amount, String code, String detail) {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        long id = okTransfer("WITHDRAWAL", "25.00", X_AT, null);
        Map<String, Object> before = snapshot();
        for (Resp r : List.of(postTransfer("FEE", amount, X_AT, null), putTransfer(id, "FEE", amount, X_AT, null))) {
            assertThat(r.status()).isEqualTo(400);
            assertThat(r.body().get("code").asText()).isEqualTo(code);
            assertThat(r.body().get("details").get(0).get("field").asText()).isEqualTo("amount");
            if (detail != null) {
                assertThat(details(r)).containsExactly(detail);
            }
        }
        assertThat(snapshot()).as("nothing saved").isEqualTo(before);
    }

    @Test
    @DisplayName("费用时间晚于现在 → 400；类型缺失 → 400 VALIDATION_ERROR；类型不是五个取值之一（FEAT-068） → 400 BAD_REQUEST，字段 type")
    void invalidTimeAndType() {
        setNow("2026-12-16T16:30");
        depositId("1000.00", "2026-12-14T09:35");
        Map<String, Object> before = snapshot();
        rejected400(postTransfer("FEE", "25.00", "2026-12-16T16:31", null), before, TRANSFERS,
                "occurredAtLocal=时间不能晚于当前时间");
        ObjectNode noType = transferJson("FEE", "25.00", X_AT, null);
        noType.remove("type");
        rejected400(post(TRANSFERS, noType.toString()), before, TRANSFERS, "type=请选择类型");
        for (String type : List.of("BONUS", "费用", "FEES")) {
            Resp r = postTransfer(type, "25.00", X_AT, null);
            badRequest(r, before, TRANSFERS);
            assertThat(r.body().get("details").get(0).get("field").asText()).as(type).isEqualTo("type");
        }
    }
}
