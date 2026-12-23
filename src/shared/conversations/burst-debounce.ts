// How long a Bot waits for the rest of a request that arrives in several short messages.
import {
  burstIneligibleReason,
  burstTextLength,
  isBurstFull,
  type BurstGroup,
  type BurstMessage
} from './burst-group'

export const BURST_DEBOUNCE = Object.freeze({
  /** A short message that ends like a sentence. */
  completeShortMs: 1_500,
  /** Several words with no closing punctuation. */
  openMs: 2_000,
  /** A few characters with no closing punctuation. */
  fragmentMs: 2_500,
  /** Counted from the first held message, whatever arrives later. */
  maxHoldMs: 8_000
})

const FRAGMENT_MAX_CHARS = 12
const COMPLETE_RE = /[。.!！?？~～)）]$|(?:吧|吗|呢|谢谢|\b(?:thanks|thx|pls|please))$/i

/** Milliseconds to wait after `last` before acting on it; 0 acts at once. */
export function burstDebounceMs(
  last: BurstMessage,
  { heldMs = 0, burst }: { heldMs?: number; burst?: Pick<BurstGroup, 'parts' | 'text'> } = {}
): number {
  if (burstIneligibleReason(last) || (burst && isBurstFull(burst))) {
    return 0
  }
  const body = last.body.trim()
  const complete = COMPLETE_RE.test(body)
  const short = burstTextLength(body) <= FRAGMENT_MAX_CHARS
  if (complete && !short) {
    return 0
  }
  const wait = complete
    ? BURST_DEBOUNCE.completeShortMs
    : short
      ? BURST_DEBOUNCE.fragmentMs
      : BURST_DEBOUNCE.openMs
  return Math.min(wait, Math.max(0, BURST_DEBOUNCE.maxHoldMs - heldMs))
}
