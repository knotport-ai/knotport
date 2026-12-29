// A sample morning on one computer: a Superagent, four bots, and what they proposed overnight.
import { fixtureCos } from '@/component-fixtures/fixture-bot-panel'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../../shared/bots/chief-of-staff-policy'
import type { Bot } from '../../../../../shared/bot-types'
import type {
  GoalPlanCard,
  GoalRollupCard,
  GoalRollupRef
} from '../../../../../shared/bots/bot-goal-rollup-cards'
import type { GoalPlanLineStanding, GoalPlanView } from '../../../../../shared/bots/bot-goal-plans'
import type { BlastRadius } from '../../../../../shared/bots/bot-goals'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'
import { goalsNow, sampleProposal } from '../../bots/goals/bot-goals.test-fixture'

const bot = (id: string, name: string): Bot => ({
  ...fixtureCos,
  id,
  name,
  folder: id,
  folderWorkspaceId: `fw-${id}`,
  chatSessionId: `chat-${id}`
})

export const superagent: Bot = {
  ...bot('bot-maple', 'Maple'),
  chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG
}
export const docsBot = bot('bot-docs', 'Docs')
export const apiBot = bot('bot-api', 'API')
export const releaseBot = bot('bot-release', 'Release')
export const supportBot = bot('bot-support', 'Support')
export const rollupBots = [superagent, docsBot, apiBot, releaseBot, supportBot]

const ROLLUP = 'ru-morning'
const HERE: BlastRadius = {
  where: { kind: 'local' },
  reach: 'local_worktree',
  onAccept: 'bot_works_on_it',
  neverAutoMergesOrSends: true
}

const MADE: [Bot, string, string, string, Partial<BlastRadius>?][] = [
  [
    supportBot,
    'reply',
    'Draft a reply about the export limit',
    'A customer asked twice why exports stop at 500 rows. https://github.com/acme/api/issues/318',
    { onAccept: 'reply_ready_for_review' }
  ],
  [
    apiBot,
    'retry',
    'Fix the retry loop in the sync job',
    'It asked the same page eleven times last night. https://github.com/acme/api/actions/runs/70412',
    {
      where: { kind: 'repo', repo: 'acme/api', branch: 'fix/sync-retry' },
      reach: 'draft_external',
      onAccept: 'draft_pr_ready_for_review'
    }
  ],
  [
    releaseBot,
    'retry-release',
    'Stop the sync job from retrying forever',
    'The nightly build waited on it for forty minutes.'
  ],
  [
    releaseBot,
    'notes',
    'Gather the notes for version 2.4',
    'Nine changes merged since 2.3, and three have no note.'
  ],
  [
    docsBot,
    'guide',
    'Update the setup guide for the new sign-in',
    'The guide still shows the old screen in two places.'
  ],
  [
    apiBot,
    'slow',
    'Look into the slow orders query',
    'It went over two seconds four times this week.'
  ],
  [
    docsBot,
    'links',
    'Repair six broken links in the handbook',
    'The weekly check found them on Sunday.'
  ],
  [
    supportBot,
    'tags',
    'Merge two tags that mean the same',
    'Billing and Payments hold the same questions.'
  ],
  [releaseBot, 'rerun', 'Rerun the installer check', 'It passed when tried again.'],
  [docsBot, 'typo', 'Correct a typo on the pricing page', 'One word in the second paragraph.'],
  [apiBot, 'cache', 'Try a cache in front of the config service', 'Only one slow start so far.']
]

/** What the bot would do, where its title does not say it all. */
const ASKS: Record<string, string> = {
  retry:
    'Stop retrying a page after three tries, add a test for it, and open a draft pull request.',
  guide: 'Replace both screenshots and the two steps that name the old button.'
}

export const rollupProposals: GoalProposalView[] = MADE.map(([, id, title, why, radius]) => {
  const { item: _item, ...view } = sampleProposal({
    id,
    title,
    why,
    blastRadius: { ...HERE, ...radius },
    ...(ASKS[id] ? { ask: ASKS[id] } : {}),
    itemUid: null,
    digestId: ROLLUP,
    rollupId: ROLLUP,
    mergedInto: id === 'retry-release' ? 'retry' : null,
    snoozedUntil: null,
    evidenceCount: 2
  })
  return view
})

const refOf = (wanted: string): GoalRollupRef => {
  const [owner, id, title] = MADE.find(([, made]) => made === wanted)!
  return { botId: owner.id, botName: owner.name, id, title }
}

export const rollupCard: GoalRollupCard = {
  botId: superagent.id,
  rollupId: ROLLUP,
  briefing: 'morning',
  summary: 'Someone is waiting on the first one. The sync job came from two bots, shown once.',
  rows: [
    refOf('reply'),
    { ...refOf('retry'), also: [refOf('retry-release')] },
    refOf('notes'),
    refOf('guide'),
    refOf('slow')
  ],
  more: [refOf('links'), refOf('tags')],
  filtered: [
    { ...refOf('rerun'), reason: 'already_moving' },
    { ...refOf('typo'), reason: 'routine' },
    { ...refOf('cache'), reason: 'thin_evidence' }
  ],
  waiting: 0,
  handled: [],
  handledCount: 0
}

export const planCard: GoalPlanCard = {
  botId: superagent.id,
  planId: 'pl-1',
  actions: [
    { ...refOf('reply'), action: 'accept' },
    { ...refOf('retry'), also: [refOf('retry-release')], action: 'accept' },
    { ...refOf('guide'), action: 'accept' },
    { ...refOf('slow'), action: 'not_now' },
    { ...refOf('notes'), action: 'snooze' }
  ],
  snoozeUntil: goalsNow + 15 * 3_600_000
}

/** The same proposals with these changes, by id. */
export const standingIn = (
  changes: Record<string, Partial<GoalProposalView>>
): GoalProposalView[] =>
  rollupProposals.map((proposal) => ({ ...proposal, ...changes[proposal.id] }))

/** The sample plan as its host holds it, with these changes: to a proposal, and to how a line stands. */
export function planAs(
  standing: GoalPlanView['standing'],
  changes: Record<string, Partial<GoalProposalView>> = {},
  lines: Record<string, GoalPlanLineStanding> = {}
): GoalPlanView {
  const now = new Map(standingIn(changes).map((proposal) => [proposal.id, proposal]))
  return {
    planId: planCard.planId,
    botId: planCard.botId,
    standing,
    expiresAt: goalsNow + 86_400_000,
    snoozeUntil: planCard.snoozeUntil ?? null,
    lines: planCard.actions.map(({ id, botId, action, also = [] }) => ({
      id,
      botId,
      action,
      standing: lines[id] ?? (standing === 'confirmed' ? 'applied' : 'waiting'),
      proposal: now.get(id),
      also: also.map((mate) => ({ id: mate.id, botId: mate.botId, title: mate.title }))
    }))
  }
}
