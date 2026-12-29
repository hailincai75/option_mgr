package com.optionmgr.alert.domain;

import com.optionmgr.alert.domain.AlertAssessment.Outcome;
import java.util.Collection;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** FEAT-065 rule 1: far shorts whose moneyness cannot be judged, each counted once. */
public record Unjudged(int noQuoteCount, int quoteStaleCount, int cashPendingCount) {

    public static Unjudged of(Collection<Outcome> outcomes) {
        return new Unjudged(count(outcomes, Outcome.UNJUDGED_NO_QUOTE), count(outcomes, Outcome.UNJUDGED_QUOTE_STALE),
                count(outcomes, Outcome.UNJUDGED_CASH_PENDING));
    }

    private static int count(Collection<Outcome> outcomes, Outcome o) {
        return (int) outcomes.stream().filter(x -> x == o).count();
    }

    public int total() {
        return noQuoteCount + quoteStaleCount + cashPendingCount;
    }

    /** The whole line; null when nothing is unjudged. */
    public String label() {
        if (total() == 0) {
            return null;
        }
        return "另有 " + total() + " 个较远到期的空头未判断价内 / 价外：" + Stream.of(part("没有报价", noQuoteCount),
                        part("报价已过期", quoteStaleCount), part("交割现金未定", cashPendingCount))
                .filter(s -> !s.isEmpty()).collect(Collectors.joining("、"));
    }

    private static String part(String name, int n) {
        return n == 0 ? "" : name + " " + n + " 个";
    }
}
