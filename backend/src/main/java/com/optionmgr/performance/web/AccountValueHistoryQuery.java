package com.optionmgr.performance.web;

import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse.FieldError;
import com.optionmgr.performance.domain.PerformanceRange;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * FEAT-064: parses and validates {@code range} / {@code startDate} / {@code endDate} (docs/api/FEAT-064.md): unparsable
 * values first as BAD_REQUEST, otherwise rule violations as VALIDATION_ERROR (as FEAT-031). Blank = not given.
 */
record AccountValueHistoryQuery(PerformanceRange.Type type, LocalDate startDate, LocalDate endDate) {

    private static final DateTimeFormatter DATE =
            DateTimeFormatter.ofPattern("uuuu-MM-dd").withResolverStyle(ResolverStyle.STRICT);

    /** @throws ApiException BAD_REQUEST or VALIDATION_ERROR */
    static AccountValueHistoryQuery parse(String range, String startDate, String endDate) {
        List<FieldError> unparsable = new ArrayList<>();
        PerformanceRange.Type type = PerformanceRange.DEFAULT;
        if (!blank(range)) {
            try {
                type = PerformanceRange.Type.valueOf(range.strip());
            } catch (IllegalArgumentException e) {
                unparsable.add(new FieldError("range",
                        "范围只能是 LAST_1_MONTH、LAST_3_MONTHS、THIS_YEAR、ALL、CUSTOM"));
            }
        }
        LocalDate start = date("startDate", startDate, unparsable);
        LocalDate end = date("endDate", endDate, unparsable);
        if (!unparsable.isEmpty()) {
            throw new ApiException(ErrorCode.BAD_REQUEST, "Invalid parameter value", sorted(unparsable));
        }
        List<FieldError> invalid = new ArrayList<>();
        if (type == PerformanceRange.Type.CUSTOM) {
            if (start == null) {
                invalid.add(new FieldError("startDate", "自定义范围需要开始日期"));
            }
            if (end == null) {
                invalid.add(new FieldError("endDate", "自定义范围需要结束日期"));
            }
            if (start != null && end != null && start.isAfter(end)) {
                invalid.add(new FieldError("endDate", "开始日期不能晚于结束日期"));
            }
        } else if (start != null || end != null) {
            invalid.add(new FieldError("range", "只有自定义范围可以指定开始 / 结束日期"));
        }
        if (!invalid.isEmpty()) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed", sorted(invalid));
        }
        return new AccountValueHistoryQuery(type, start, end);
    }

    private static LocalDate date(String field, String raw, List<FieldError> unparsable) {
        if (blank(raw)) {
            return null;
        }
        try {
            return LocalDate.parse(raw.strip(), DATE);
        } catch (DateTimeParseException e) {
            unparsable.add(new FieldError(field, "日期格式不正确（YYYY-MM-DD）"));
            return null;
        }
    }

    private static boolean blank(String s) {
        return s == null || s.isBlank();
    }

    private static List<FieldError> sorted(List<FieldError> errors) {
        return errors.stream().sorted(Comparator.comparing(FieldError::field).thenComparing(FieldError::message))
                .toList();
    }
}
