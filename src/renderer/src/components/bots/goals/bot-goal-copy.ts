// How goals and proposals read. Times follow the reader's clock.
import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type {
  BlastRadius,
  GoalAllowedAction,
  GoalAutonomy
} from '../../../../../shared/bots/bot-goals'
import { GOAL_TIMES } from '../../../../../shared/bots/bot-goals'
import type { GoalProbe } from '../../../../../shared/bots/bot-goal-probes'
import type { GoalListEntry, GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { lookedDay, suggestionLinkLabel } from '../../../../../shared/bots/bot-look-around'

const TIME = { hour: 'numeric', minute: '2-digit' } as const
const DATE = { month: 'short', day: 'numeric' } as const

export function autonomyName(autonomy: GoalAutonomy, t: Translate): string {
  switch (autonomy) {
    case 'observe':
      return t('bots.goals.autonomy.observe', 'Observe')
    case 'prep':
      return t('bots.goals.autonomy.prep', 'Prep & draft')
    case 'auto_safe':
      return t('bots.goals.autonomy.autoSafe', 'Auto-handle low risk')
  }
}

export function autonomyLine(autonomy: GoalAutonomy, t: Translate): string {
  switch (autonomy) {
    case 'observe':
      return t('bots.goals.autonomy.observeLine', 'Watches and proposes. Changes nothing.')
    case 'prep':
      return t('bots.goals.autonomy.prepLine', 'Also prepares drafts, in a separate worktree.')
    case 'auto_safe':
      return t(
        'bots.goals.autonomy.autoSafeLine',
        'Also takes the reversible steps you pick, without asking.'
      )
  }
}

export function allowedActionName(action: GoalAllowedAction, t: Translate): string {
  switch (action) {
    case 'local_worktree_edit':
      return t('bots.goals.action.localEdit', 'Edit files in its own worktree')
    case 'draft_pr_open':
      return t('bots.goals.action.draftPr', 'Open draft pull requests')
    case 'item_manage':
      return t('bots.goals.action.items', 'Add planned items')
    case 'memory_write':
      return t('bots.goals.action.memory', 'Write to its memory')
    case 'rerun_ci':
      return t('bots.goals.action.rerunCi', 'Rerun failed checks')
  }
}

type ReachingProposal = Pick<GoalProposalView, 'blastRadius' | 'assigneeBotId' | 'state'>

function placeOf(where: BlastRadius['where'], t: Translate): string {
  switch (where.kind) {
    case 'repo':
      return where.branch ? `${where.repo} · ${where.branch}` : where.repo
    case 'channel':
      return where.name
    case 'local':
      return t('bots.goals.radius.here', 'This computer only')
  }
}

/** What a yes comes to; null when that is only a bot starting on it. */
function acceptText(onAccept: BlastRadius['onAccept'], t: Translate): string | null {
  switch (onAccept) {
    case 'bot_works_on_it':
      return null
    case 'draft_pr_ready_for_review':
      return t('bots.goals.radius.draftPr', 'a draft pull request for you to review')
    case 'patch_ready_for_review':
      return t('bots.goals.radius.patch', 'a change for you to review')
    case 'reply_ready_for_review':
      return t('bots.goals.radius.reply', 'a reply for you to send')
    case 'local_change':
      return t('bots.goals.radius.local', 'a local change')
  }
}

/** Where a proposal's work lands, what it comes to and who starts on it: "acme/api · a draft pull request
 *  for you to review", "acme/api · Ada starts on it". That bot is named whenever it is not the one that
 *  proposed it. One that ended starts nobody. */
export function proposalReachText(
  { blastRadius: { where, onAccept }, assigneeBotId, state }: ReachingProposal,
  /** The bot that starts on it; undefined once it is gone. */
  executor: string | undefined,
  t: Translate
): string {
  const comes = acceptText(onAccept, t)
  const ended = state === 'declined' || state === 'expired' || state === 'withdrawn'
  const starts =
    executor !== undefined && !ended && (comes === null || assigneeBotId)
      ? t('bots.goals.radius.starts', '{{bot}} starts on it', { bot: executor })
      : null
  return [placeOf(where, t), comes, starts].filter((part) => part !== null).join(' · ')
}

const NUMBERED_GITHUB_LINK =
  /^https?:\/\/(?:www\.)?github\.com\/[\w.-]+\/([\w.-]+)\/(pull|actions\/runs)\/(\d+)(?![^/?#])/i

/** A link inside a proposal's reason, short enough to read in a sentence. A pull request and a run say
 *  what they are; every other link reads as it does on a suggestion. */
export function proposalLinkLabel(link: string, t: Translate): string {
  const [, repo, kind, number] = NUMBERED_GITHUB_LINK.exec(link) ?? []
  if (!repo || !number) {
    return suggestionLinkLabel(link)
  }
  return kind?.toLowerCase() === 'pull'
    ? t('bots.goals.link.pull', '{{repo}} PR #{{number}}', { repo, number })
    : t('bots.goals.link.run', '{{repo}} · run #{{number}}', { repo, number })
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')

/** What one source is, by the place it reads, as it stands inside a sentence. */
export function goalSourceText(probe: Pick<GoalProbe, 'adapter' | 'target'>, t: Translate): string {
  const { target } = probe
  switch (probe.adapter) {
    case 'connector_event': {
      const places = Array.isArray(target.in) ? target.in.map(textOf).filter(Boolean) : []
      const names: Record<string, string> = { github: 'GitHub', slack: 'Slack', linear: 'Linear' }
      return [names[textOf(target.source)] ?? textOf(target.source), ...places].join(' ')
    }
    case 'github_poll':
      return textOf(target.repo)
    case 'linear_cursor':
      return 'Linear'
    case 'slack_cursor':
      return 'Slack'
    case 'group_chat':
      return t('bots.goals.source.group', 'a group chat')
    case 'local_git':
      return textOf(target.path).split(/[\\/]/).findLast(Boolean) ?? ''
    case 'items':
      return t('bots.goals.source.items', 'its items')
  }
}

/** "10:42" today, else "Oct 29". */
export function goalTime(at: number, now: number): string {
  return uiDateTimeFormat(lookedDay(at, now) === 'today' ? TIME : DATE).format(at)
}

export const goalDate = (at: number): string => uiDateTimeFormat(DATE).format(at)
export const goalClock = (at: number): string => uiDateTimeFormat(TIME).format(at)

const DAY_MS = 24 * 60 * 60 * 1000

/** Days left of a goal's first week, today included. `now` may trail the clock by a minute, which
 *  must never make a new goal's week eight days long. */
export function firstWeekDaysLeft(observeUntil: number, now: number): number {
  const days = Math.ceil((observeUntil - now) / DAY_MS)
  return Math.min(GOAL_TIMES.calibration / DAY_MS, Math.max(1, days))
}

/** The quiet line under a goal's title. */
export function goalStateLine(goal: GoalListEntry, now: number, t: Translate): string {
  if (goal.status === 'paused') {
    return t('bots.goals.paused', 'Paused')
  }
  const parts = [
    goal.presentedProposals > 0
      ? t('bots.goals.proposalCount', '{{count}} proposals', {
          count: goal.presentedProposals,
          defaultValue_one: '{{count}} proposal'
        })
      : null,
    goal.now.calibrating && goal.observeUntil !== null
      ? t('bots.goals.calibrating', 'First week, only watching · {{count}} days left', {
          count: firstWeekDaysLeft(goal.observeUntil, now),
          defaultValue_one: 'First week, only watching · {{count}} day left'
        })
      : goal.checkedAt !== null
        ? t('bots.goals.checked', 'Checked {{time}}', { time: goalTime(goal.checkedAt, now) })
        : t('bots.goals.notChecked', 'Not checked yet')
  ]
  return parts.filter(Boolean).join(' · ')
}

/** Its work began, on a yes or by itself, and has its item. One passed on, expired or withdrawn never
 *  did; one said yes to whose item is still being made has not yet. */
export function proposalStarted({
  state,
  start
}: Pick<GoalProposalView, 'state' | 'start'>): boolean {
  return (state === 'accepted' || state === 'done') && start === undefined
}

/** How an answered proposal ended; null while it still waits. */
export function proposalOutcome(
  proposal: Pick<GoalProposalView, 'state' | 'handledAlone' | 'start' | 'coveredBy'>,
  t: Translate
): string | null {
  if (proposal.start) {
    return proposal.start === 'starting'
      ? t('bots.goals.outcome.starting', 'Starting…')
      : t('bots.goals.outcome.retrying', 'Could not start yet, trying again')
  }
  switch (proposal.state) {
    case 'accepted':
      return t('bots.goals.outcome.started', 'Started')
    case 'done':
      return proposal.handledAlone
        ? t('bots.goals.outcome.handled', 'Handled without asking')
        : t('bots.goals.outcome.done', 'Done')
    case 'declined':
      return t('bots.goals.outcome.passed', 'Passed')
    case 'expired':
      return t('bots.goals.outcome.expired', 'Expired')
    case 'withdrawn':
      return proposal.coveredBy
        ? t('bots.goals.outcome.alreadyOpen', 'Already open')
        : t('bots.goals.outcome.withdrawn', 'No longer applies')
    case 'candidate':
    case 'queued':
      return t('bots.goals.outcome.waiting', 'In the next digest')
    case 'presented':
      return null
  }
}
