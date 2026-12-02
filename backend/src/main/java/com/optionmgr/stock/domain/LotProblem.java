package com.optionmgr.stock.domain;

/**
 * FEAT-054 rule 3: why an outflow's selected lots cannot be applied at its point of the replay.
 *
 * @param kind      what is wrong
 * @param lotId     the lot concerned (0 for {@link Kind#SUM_MISMATCH})
 * @param remaining shares the lot has left at the outflow ({@link Kind#INSUFFICIENT})
 * @param requested shares asked from the lot ({@link Kind#INSUFFICIENT}) or in total ({@link Kind#SUM_MISMATCH})
 * @param needed    the outflow's shares ({@link Kind#SUM_MISMATCH})
 */
public record LotProblem(Kind kind, long lotId, int remaining, long requested, int needed) {

    public enum Kind {
        /** No record with that id in the account's symbol history (other account / symbol, unknown, or deleted). */
        MISSING,
        /** The record is an outflow, not a lot. */
        NOT_A_LOT,
        /** Selected twice. */
        DUPLICATE,
        /** The lot comes after the outflow in replay order. */
        NOT_YET,
        /** More shares than the lot has left at the outflow. */
        INSUFFICIENT,
        /** Selected shares do not add up to the outflow's shares. */
        SUM_MISMATCH
    }
}
