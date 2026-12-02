package com.optionmgr.stock.domain;

/** FEAT-054: how a stock outflow chose its lots - FIFO when saved (default) or specified by the user. */
public enum LotMode {
    FIFO("FIFO"),
    SPECIFIED("指定");

    private final String label;

    LotMode(String label) {
        this.label = label;
    }

    /** Display label: FIFO / 指定. */
    public String label() {
        return label;
    }
}
