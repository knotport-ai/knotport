import type { AttentionCardView, AttentionView } from '../../shared/attention/attention-view'

/** This computer's owner: what it learned of their day, and the alerts it kept for them. */
export type AttentionApi = {
  view: () => Promise<AttentionView>
  /** What waited while they were away; null when nothing did, or they closed it. */
  card: () => Promise<AttentionCardView | null>
  /** Puts everything that waits on the card now. */
  deliverNow: () => Promise<void>
  /** Opens what a kept alert is about, as its banner would have. */
  open: (alert: string) => Promise<void>
  closeCard: (wakes: readonly number[]) => Promise<void>
  /** Deletes everything learned. What waits stays. */
  forget: () => Promise<void>
  onChanged: (callback: () => void) => () => void
}
