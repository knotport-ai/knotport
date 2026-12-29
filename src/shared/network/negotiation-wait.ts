// How long one wait for a negotiation may last, and why it ended.
export const NEGOTIATION_WAIT_DEFAULT_MS = 10 * 60_000
export const NEGOTIATION_WAIT_MAX_MS = 30 * 60_000

/** `settled` is final; `changed` is a newer offer or state, which may need an answer. */
export type NegotiationWaitOutcome = 'settled' | 'changed' | 'timeout'
