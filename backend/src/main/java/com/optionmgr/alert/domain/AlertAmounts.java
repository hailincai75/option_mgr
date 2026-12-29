package com.optionmgr.alert.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.util.Locale;

/** FEAT-065: price text in labels: thousands separators, at least 2 decimals, never rounded. */
final class AlertAmounts {

    private AlertAmounts() {
    }

    static String text(BigDecimal v) {
        DecimalFormat f = new DecimalFormat("#,##0.00", DecimalFormatSymbols.getInstance(Locale.US));
        f.setMaximumFractionDigits(Math.max(2, v.scale()));
        f.setRoundingMode(RoundingMode.UNNECESSARY);
        return f.format(v);
    }
}
