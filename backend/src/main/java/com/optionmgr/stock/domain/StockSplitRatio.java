package com.optionmgr.stock.domain;

/**
 * FEAT-028 rule 1: every {@code ratioOld} shares become {@code ratioNew} shares (8 : 1 = reverse split "8 并 1",
 * 1 : 2 = split "1 拆 2"). Both sides are whole numbers 1-1000 and differ.
 */
public record StockSplitRatio(int ratioOld, int ratioNew) {

    public static final int MAX = 1000;

    public StockSplitRatio {
        if (!valid(ratioOld, ratioNew)) {
            throw new IllegalArgumentException("invalid split ratio " + ratioOld + " : " + ratioNew);
        }
    }

    public static boolean valid(int ratioOld, int ratioNew) {
        return ratioOld >= 1 && ratioOld <= MAX && ratioNew >= 1 && ratioNew <= MAX && ratioOld != ratioNew;
    }

    /** New shares fewer than old: a reverse split (合股). */
    public boolean reverse() {
        return ratioNew < ratioOld;
    }

    /** {@code REVERSE_SPLIT} / {@code SPLIT}. */
    public String kind() {
        return reverse() ? "REVERSE_SPLIT" : "SPLIT";
    }

    /** "合股" / "拆股". */
    public String kindLabel() {
        return reverse() ? "合股" : "拆股";
    }

    /** "8 : 1". */
    public String ratioText() {
        return ratioOld + " : " + ratioNew;
    }

    /** "合股 8 : 1" / "拆股 1 : 2". */
    public String label() {
        return kindLabel() + " " + ratioText();
    }
}
