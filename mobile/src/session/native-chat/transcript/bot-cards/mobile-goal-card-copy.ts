// The phone's words for how far a proposal reaches, how it ended, and why one was put aside.
import type {
  GoalBriefingKind,
  GoalRollupCard,
  GoalRollupFilterReason
} from '../../../../../../src/shared/bots/bot-goal-rollup-cards'
import { goalPlanLineEnd } from '../../../../../../src/shared/bots/bot-goal-plans'
import type { Translate } from '../../../../i18n/mobile-i18n'
import type { MobileGoalPlan, MobileProposal } from './mobile-goal-card-operations'

export function mobileBriefingName(
  { briefing, rows }: Pick<GoalRollupCard, 'briefing' | 'rows'>,
  t: Translate
): string {
  const names: Record<GoalBriefingKind, () => string> = {
    morning: () => t('chat.botCards.goals.morning', 'Morning briefing'),
    afternoon: () => t('chat.botCards.goals.afternoon', 'Afternoon briefing'),
    urgent: () =>
      t('chat.botCards.goals.urgent', 'From {{bot}}, sooner than the briefing', {
        bot: rows[0]?.botName ?? ''
      })
  }
  return names[briefing]()
}

function placeOf(where: NonNullable<MobileProposal['blastRadius']>['where'], t: Translate): string {
  if (where.kind === 'repo' && where.repo) {
    return [where.repo, where.branch].filter(Boolean).join(' · ')
  }
  return where.kind === 'channel' && where.name
    ? where.name
    : t('chat.botCards.goals.here', 'This computer only')
}

function comesOf(onAccept: string, t: Translate): string | null {
  switch (onAccept) {
    case 'bot_works_on_it':
      return t('chat.botCards.goals.accept.work', 'the bot starts on it')
    case 'draft_pr_ready_for_review':
      return t('chat.botCards.goals.accept.pull', 'a draft pull request for you to review')
    case 'patch_ready_for_review':
      return t('chat.botCards.goals.accept.patch', 'a change for you to review')
    case 'reply_ready_for_review':
      return t('chat.botCards.goals.accept.reply', 'a reply for you to send')
    case 'local_change':
      return t('chat.botCards.goals.accept.local', 'a local change')
    default:
      return null
  }
}

/** "This computer only · a reply for you to send". */
export function mobileProposalReach({ blastRadius }: MobileProposal, t: Translate): string | null {
  return blastRadius
    ? [placeOf(blastRadius.where, t), comesOf(blastRadius.onAccept, t)].filter(Boolean).join(' · ')
    : null
}

/** Its work began and has its item; one whose item is still being made has not started yet. */
export const mobileProposalStarted = (proposal: MobileProposal | undefined): boolean =>
  (proposal?.state === 'accepted' || proposal?.state === 'done') && proposal.start === undefined

/** How an answered proposal ended; null while it still waits. */
export function mobileProposalOutcome(
  { state, handledAlone, start }: MobileProposal,
  t: Translate
): string | null {
  if (start) {
    return start === 'starting'
      ? t('chat.botCards.goals.starting', 'Starting…')
      : t('chat.botCards.goals.retrying', 'Could not start yet, trying again')
  }
  switch (state) {
    case 'accepted':
      return t('chat.botCards.goals.started', 'Started')
    case 'done':
      return handledAlone
        ? t('chat.botCards.goals.handledAlone', 'Handled without asking')
        : t('chat.botCards.goals.done', 'Done')
    case 'declined':
      return t('chat.botCards.goals.passed', 'Passed')
    case 'expired':
      return t('chat.botCards.goals.expired', 'Expired')
    case 'withdrawn':
      return t('chat.botCards.goals.withdrawn', 'No longer applies')
    case 'candidate':
    case 'queued':
      return t('chat.botCards.goals.next', 'In the next digest')
    case 'presented':
      return null
  }
}

/** Where one waits that nothing on this card answers: its own bot's chat, or a briefing after it. */
export const mobileWaitsElsewhere = (
  { rollupId }: Pick<MobileProposal, 'rollupId'>,
  bot: string,
  t: Translate
): string =>
  rollupId
    ? t('chat.botCards.goals.later', 'In a later briefing')
    : t('chat.botCards.goals.inChat', 'Waiting in {{bot}}’s chat', { bot })

export function mobileFilteredBecause(reason: GoalRollupFilterReason, t: Translate): string {
  switch (reason) {
    case 'routine':
      return t('chat.botCards.goals.reason.routine', 'Routine')
    case 'already_moving':
      return t('chat.botCards.goals.reason.moving', 'Already under way')
    case 'thin_evidence':
      return t('chat.botCards.goals.reason.thin', 'Little to go on')
    case 'not_timely':
      return t('chat.botCards.goals.reason.later', 'Can wait')
  }
}

/** How a plan's line stands once there is nothing to confirm in it; null while it waits. */
export function mobilePlanLineStanding(
  line: MobileGoalPlan['lines'][number] | undefined,
  now: number,
  t: Translate
): string | null {
  switch (line ? goalPlanLineEnd(line, now) : null) {
    case 'outcome':
      return line?.proposal ? mobileProposalOutcome(line.proposal, t) : null
    case 'snoozed':
      return t('chat.botCards.goals.snoozed', 'Snoozed')
    case 'answered':
      return t('chat.botCards.goals.planAlready', 'Answered')
    case 'archived':
      return t('chat.botCards.goals.planGoalEnded', 'Its goal ended')
    case 'paused':
      return t('chat.botCards.goals.planGoalPaused', 'Its goal is paused')
    case 'changed':
      return t('chat.botCards.goals.planMoved', 'Changed since')
    case 'gone':
      return t('chat.botCards.goals.withdrawn', 'No longer applies')
    case null:
      return null
  }
}

/** Why a plan can't be confirmed any more; null while it can, and once it was. */
export function mobilePlanOver(
  plan: MobileGoalPlan | null | undefined,
  bot: string,
  t: Translate
): string | null {
  if (plan === null) {
    return t(
      'chat.botCards.goals.planUnkept',
      'This plan is no longer kept. Ask {{bot}} for a new one.',
      { bot }
    )
  }
  if (plan?.standing === 'expired') {
    return t(
      'chat.botCards.goals.planExpired',
      'This plan ran out, so nothing was answered. Ask {{bot}} for a new one.',
      { bot }
    )
  }
  return plan?.standing === 'changed'
    ? t(
        'chat.botCards.goals.planChanged',
        'Some of these changed, so nothing was answered. Ask {{bot}} for a new plan.',
        { bot }
      )
    : null
}
