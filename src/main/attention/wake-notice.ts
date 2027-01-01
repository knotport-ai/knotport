// The banner and the phone push for everything that waited. Each names only what would have gone there by
// itself: a phone never learns of a chat that is shown on this computer alone, and one that wants to
// hear only from agents that need an answer is told of no other.
import { allowsMobilePushAlertKind } from '../../shared/notifications/mobile-push-alert'
import { botOwnerNoticeText } from '../bots/bot-owner-notice-copy'
import type { OwnerNotice } from '../runtime/push/notifications/owner-notice'
import {
  LONGEST_HOLD_MS,
  type AlertChannel,
  type AttentionWake,
  type HeldAlert,
  type PhoneKind
} from './attention-alert'
import { reworded } from './open-alerts'

/** What a phone may keep from its owner by their own choice there. */
const ANY_PHONE = { onlyWhenAgentNeedsInput: true, onlyWhenDesktopAway: false }

const isForAnyPhone = ({ target: { phoneKind } }: HeldAlert): boolean =>
  !phoneKind || allowsMobilePushAlertKind(ANY_PHONE, phoneKind.source, phoneKind.agentState)

/** What a card's banner says, and of which alerts. */
export type WakeNotice = { notice: OwnerNotice; told: readonly HeldAlert[] }

/** What says this by one way out. The phones each show the first of these their owner lets them: all of it
 *  as finished work, or what is left without that. */
export function wakeNotices(wake: AttentionWake, by: AlertChannel): WakeNotice[] {
  const told = wake.alerts.filter(({ to }) => to[by])
  if (by === 'desktop') {
    return noticeOf(wake, told)
  }
  const rest = told.filter(isForAnyPhone)
  const own = rest.length === 1 ? rest[0]?.target.phoneKind : undefined
  return [
    ...(rest.length < told.length ? noticeOf(wake, told, { source: 'agent-task-complete' }) : []),
    ...noticeOf(wake, rest, own)
  ]
}

/** This card without what somebody has and the rest need not be told any more: what ran out by now, down to
 *  a single proposal of a briefing, and what they have had for as long as anything waits. What nobody has
 *  stays, whoever has what is beside it. */
export function withoutPast(wake: AttentionWake, now: number): AttentionWake {
  const isAhead = ({ deadlineAt = Infinity }: { deadlineAt?: number }): boolean => now < deadlineAt
  const alerts = wake.alerts.flatMap((alert) => {
    if (alert.announcedAt === undefined) {
      return alert
    }
    if (now >= alert.announcedAt + LONGEST_HOLD_MS) {
      return []
    }
    const { briefing } = alert.target
    if (!briefing) {
      return isAhead(alert) ? alert : []
    }
    const proposals = briefing.proposals.filter(isAhead)
    return proposals.every(({ aside }) => aside)
      ? []
      : reworded({ ...alert, target: { ...alert.target, briefing: { ...briefing, proposals } } })
  })
  return { ...wake, alerts }
}

function noticeOf(
  { id, createdAt, reason }: AttentionWake,
  told: readonly HeldAlert[],
  phoneKind?: PhoneKind
): WakeNotice[] {
  const [first] = told
  if (!first) {
    return []
  }
  const title = reason === 'do_not_disturb' ? 'waitedForQuiet' : 'waitedWhileAway'
  const notice: OwnerNotice = {
    // The card's own number, so one sent again after a restart takes the place of the first.
    id: `attention-wake:${id}`,
    tryOf: `attention-wake:${id}:${createdAt}`,
    title: botOwnerNoticeText(title, {}),
    body:
      told.length === 1 ? first.title : botOwnerNoticeText('waitedCount', { count: told.length }),
    ...(phoneKind ? { phoneKind } : {})
  }
  return [{ notice, told }]
}
