// What "My rhythm" and the card for what waited show. The window gets this and nothing it was made from.
import type { AttentionReplay } from './attention-replay'
import type { AttentionHoldReason } from './attention-router'
import type { AttentionCategory } from './attention-settings'
import type { RhythmProfile } from './rhythm-profile'

export const ATTENTION_CHANGED_CHANNEL = 'attention:changed'
export const ATTENTION_PREVIEW_DAYS = 14

export type WaitingAlertView = {
  id: string
  category: AttentionCategory
  title: string
  detail?: string
  heldAt: number
  /** When it alerts at the latest. */
  releaseAt: number
  /** Whether there is a place to open for it. */
  opens: boolean
}

export type AttentionCardView = {
  /** The cards it gathers: closing it closes each. */
  wakes: number[]
  reason: AttentionHoldReason
  alerts: WaitingAlertView[]
}

export type AttentionView = {
  profile: RhythmProfile | null
  /** When the owner last had everything forgotten; null when they never did. */
  learnedSince: number | null
  preview: AttentionReplay
  waiting: WaitingAlertView[]
}
