package com.optionmgr.roll.domain;

/** FEAT-024: a closing trade (BTC / STC) and an opening trade (STO / BTO), by id. */
public record RollPair(long closeId, long openId) {
}
