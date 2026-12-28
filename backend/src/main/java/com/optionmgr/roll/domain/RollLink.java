package com.optionmgr.roll.domain;

/** FEAT-024: a link in force: derived from the current records (AUTO) or saved by the user (MANUAL). */
public record RollLink(RollPair pair, Source source) {

    public enum Source { AUTO, MANUAL }
}
