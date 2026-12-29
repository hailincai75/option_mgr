package com.optionmgr.period.web;

import com.optionmgr.common.error.ApiException;
import com.optionmgr.common.error.ErrorCode;
import com.optionmgr.common.error.ErrorResponse.FieldError;
import com.optionmgr.period.domain.AnalysisRange;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Collectors;

/**
 * FEAT-069: parses and validates {@code range} / {@code startDate} / {@code endDate} the same way for every endpoint
 * (docs/api/FEAT-069.md). Unparsable values are reported first as BAD_REQUEST; otherwise rule violations as
 * VALIDATION_ERROR. Blank = not given.
 */
public record PeriodQuery(AnalysisRange.Type type, LocalDate startDate, LocalDate endDate) {

    private static final DateTimeFormatter DATE =
            DateTimeFormatter.ofPattern("uuuu-MM-dd").withResolverStyle(ResolverStyle.STRICT);
    private static final String RANGE_MESSAGE = "范围只能是 "
            + Arrays.stream(AnalysisRange.Type.values()).map(Enum::name).collect(Collectors.joining("、"));

    /**
     * @param defaultType used when {@code range} is blank
     * @throws ApiException BAD_REQUEST or VALIDATION_ERROR
     */
    public static PeriodQuery parse(String range, String startDate, String endDate, AnalysisRange.Type defaultType) {
        List<FieldError> unparsable = new ArrayList<>();
        AnalysisRange.Type type = defaultType;
        if (!blank(range)) {
            try {
                type = AnalysisRange.Type.valueOf(range.strip());
            } catch (IllegalArgumentException e) {
                unparsable.add(new FieldError("range", RANGE_MESSAGE));
            }
        }
        LocalDate start = date("startDate", startDate, unparsable);
        LocalDate end = date("endDate", endDate, unparsable);
        if (!unparsable.isEmpty()) {
            unparsable.sort(Comparator.comparing(FieldError::field));
            throw new ApiException(ErrorCode.BAD_REQUEST, "Invalid parameter value", unparsable);
        }
        FieldError invalid = null;
        if (type != AnalysisRange.Type.CUSTOM) {
            if (start != null || end != null) {
                invalid = new FieldError("range", "只有自定义范围可以指定开始 / 结束日期");
            }
        } else if (start == null && end == null) {
            invalid = new FieldError("startDate", "自定义范围至少要填开始日期或结束日期");
        } else if (start != null && end != null && start.isAfter(end)) {
            invalid = new FieldError("endDate", "开始日期不能晚于结束日期");
        }
        if (invalid != null) {
            throw new ApiException(ErrorCode.VALIDATION_ERROR, "Request validation failed", List.of(invalid));
        }
        return new PeriodQuery(type, start, end);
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
}
