// One alert as the attention rules see it, and as the store keeps it while it waits.
import type {
  AttentionBlocking,
  AttentionHoldReason
} from '../../shared/attention/attention-router'
import type { AttentionCategory } from '../../shared/attention/attention-settings'
import type { StructuredAttentionOrigin } from '../../shared/agent-session/view/agent-session-attention'
import type { GoalBriefingKind } from '../../shared/bots/bot-goal-rollup-cards'
import type { TaskNotice } from '../../shared/bots/shared-task-approval'
import type { ExecutionHostId } from '../../shared/execution-host/execution-host'
import type { ConversationNoticeTarget } from '../../shared/notifications/notification-settings-types'
import type { MobileNotificationDispatchEvent } from '../runtime/push/notifications/mobile-notification-event'

/** Where an alert opens, and what tells that the owner dealt with it somewhere. */
export type AttentionTarget = {
  notificationId?: string
  worktreeId?: string
  paneKey?: string
  /** The pane is a chat's, not a terminal's. */
  chat?: boolean
  executionHost?: `runtime:${string}`
  workspaceExecutionHostId?: ExecutionHostId | null
  origin?: StructuredAttentionOrigin
  task?: TaskNotice
  /** The item it asks about, which any of its surfaces may answer, and the event that put it there. */
  question?: { uid: string; event: number }
  /** Who asks, for the quiet hours the owner set for them. */
  botId?: string
  conversation?: ConversationNoticeTarget
  briefing?: BriefingNews
  /** What it is to a phone, whose owner may want only some of them there. Without it, news like any
   *  other. */
  phoneKind?: PhoneKind
}

export type PhoneKind = Pick<MobileNotificationDispatchEvent, 'source' | 'agentState'>

/** What a briefing's alert is for. Each proposal is answered by itself, so what is left is told anew. */
export type BriefingNews = {
  rollupId: string
  briefing: GoalBriefingKind
  /** Best first, those put aside last. */
  proposals: BriefedProposal[]
}
export type BriefedProposal = {
  id: string
  title: string
  botName: string
  /** When it stops being news. */
  deadlineAt?: number
  /** By when to tell the owner of it. */
  tellBy?: number
  /** Counted, but nothing to alert for by itself. */
  aside?: true
}

/** When the first of these runs out, and by when to tell of the first that has to be. */
export function soonestOf(
  proposals: readonly BriefedProposal[]
): Pick<BriefedProposal, 'deadlineAt' | 'tellBy'> {
  const first = (times: readonly (number | undefined)[]): number | undefined => {
    const known = times.filter((time) => time !== undefined)
    return known.length > 0 ? Math.min(...known) : undefined
  }
  return {
    deadlineAt: first(proposals.map(({ deadlineAt }) => deadlineAt)),
    tellBy: first(proposals.map(({ tellBy }) => tellBy))
  }
}

/** Where an alert would have shown, and has still to. One that waited shows nowhere else. */
export type AlertChannels = { desktop: boolean; phone: boolean }
export const ALERT_CHANNELS = ['desktop', 'phone'] as const
export type AlertChannel = (typeof ALERT_CHANNELS)[number]

export const inAny = (...ways: readonly AlertChannels[]): AlertChannels => ({
  desktop: ways.some(({ desktop }) => desktop),
  phone: ways.some(({ phone }) => phone)
})
export const inBoth = (ways: AlertChannels, others: AlertChannels): AlertChannels => ({
  desktop: ways.desktop && others.desktop,
  phone: ways.phone && others.phone
})
export const without = (ways: AlertChannels, gone: AlertChannels): AlertChannels => ({
  desktop: ways.desktop && !gone.desktop,
  phone: ways.phone && !gone.phone
})

/** What became of an alert on one way out: the system or the phones took it, they could not be reached
 *  now, or there is no such way: nothing here shows one, no phone wants it, or alerts are off. */
export type AlertOutcome = 'sent' | 'failed' | 'none'

/** What became of an alert: it waits on disk, or what its ways out say. */
export type AlertFate = 'held' | AlertOutcome

/** Of the ways out of one alert: one that took it is enough. */
export function outcomeOfAny(outcomes: readonly AlertOutcome[]): AlertOutcome {
  return (['sent', 'failed'] as const).find((outcome) => outcomes.includes(outcome)) ?? 'none'
}

/** Of the owner's phones, which each are to have it: one that does not leaves it to be tried again. */
export function outcomeOfEach(outcomes: readonly AlertOutcome[]): AlertOutcome {
  return (['failed', 'sent'] as const).find((outcome) => outcomes.includes(outcome)) ?? 'none'
}

export type AttentionAlert = {
  id: string
  category: AttentionCategory
  blocking: AttentionBlocking
  to: AlertChannels
  /** What its banner would have been headed with. */
  title: string
  /** Its second line, for a bot's or this computer's own news. What an agent replied or a person wrote
   *  in a chat is never kept here. */
  detail?: string
  target: AttentionTarget
  deadlineAt?: number
  /** By when to tell the owner, if that is not the usual hour before. */
  tellBy?: number
  ownerAsked?: boolean
  /** What its sender calls this very news when it tries it again (`OwnerNotice.tryOf`). Known only while the
   *  app runs, as is which phones have it. */
  tryOf?: string
}

/** Whatever else is known, nothing waits longer than this, and what was shown somewhere is not tried
 *  elsewhere for longer. */
export const LONGEST_HOLD_MS = 14 * 60 * 60_000

export type HeldAlert = Omit<AttentionAlert, 'ownerAsked'> & {
  /** Greater each time the same alert comes anew, so what is said of an earlier one leaves it alone. */
  version: number
  reason: AttentionHoldReason
  heldAt: number
  releaseAt: number
  /** Since when one way out or one phone has it, while another is still to. */
  announcedAt?: number
}

/** One alert as it was then, or an earlier one under its id. */
export type AlertRef = Pick<HeldAlert, 'id' | 'version'>

/** Names one alert as it was then. */
export const nameOf = ({ id, version }: AlertRef): string => `${id}:${version}`

/** Whether `ref` speaks of this alert, which has not come anew since. */
export const isMeant = (alert: AlertRef, ref: AlertRef): boolean =>
  alert.id === ref.id && alert.version <= ref.version

export type AttentionWake = {
  id: number
  createdAt: number
  reason: AttentionHoldReason
  /** The ways its banner has still to go out by. */
  due: AlertChannels
  alerts: HeldAlert[]
}

/** What is to be written of an alert or a card's banner that went out: that it needs to go by this way no
 *  more, or since when somebody has an alert, by itself or named by such a banner. */
export type WentOut =
  | { by: AlertChannel; alert: AlertRef }
  | { by: AlertChannel; wake: number }
  | { announcedAt: number; alert: AlertRef }

/** What every way out of this computer asks before it alerts, and tells once it did. */
export type AttentionGate = {
  /** True: send it. Otherwise it is being put away, and the answer comes once it is safe on disk:
   *  false, or true when it could not be and goes out after all. */
  admits(alert: AttentionAlert): true | Promise<boolean>
  /** It went out: as a banner here, or to the owner's phones. `pushed`: what becomes of its push. */
  went(alert: AttentionAlert, by: 'banner' | 'phone', pushed?: Promise<AlertFate>): void
  /** The owner dealt with what these say, so none of them wait or stay on a card. */
  settle(dealtWith: (alert: Pick<HeldAlert, 'id' | 'target'>) => boolean): void
}

/** Sends an alert the way its exit does, unless the rules put it away: then `held` is the answer. */
export function sendUnlessHeld<T>(
  gate: Pick<AttentionGate, 'admits'> | null | undefined,
  alert: AttentionAlert | null,
  send: () => T | Promise<T>,
  held: T
): T | Promise<T> {
  const answer = alert && gate ? gate.admits(alert) : true
  return answer === true ? send() : answer.then((goes) => (goes ? send() : held))
}
