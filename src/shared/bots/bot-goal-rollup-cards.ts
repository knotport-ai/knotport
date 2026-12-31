// The Superagent's two proposal cards: a briefing of what every bot proposed, and a plan it drew up
// from its owner's words, waiting for their confirmation. Both only name proposals. What each says and
// how it stands is read live from the bot that made it, so no model writes a word of it.
import * as z from 'zod'
import type { AgentJournalPlainStatusItem } from '../agent-session/journal/agent-session-journal-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

const id = () => z.string().min(1)
/** The most proposals one card lists, which is what a client reads and all a host may write. */
export const GOAL_CARD_ROWS = 60

/** Why a proposal was put aside: the only reasons a triage run may give. */
export const GOAL_ROLLUP_FILTER_REASONS = [
  'routine',
  'already_moving',
  'thin_evidence',
  'not_timely'
] as const
export type GoalRollupFilterReason = (typeof GOAL_ROLLUP_FILTER_REASONS)[number]

const proposalRef = () =>
  z.object({
    botId: id(),
    botName: z.string(),
    id: id(),
    title: z.string(),
    /** The bot a Superagent named to do it; absent when the bot that proposes it does it. */
    assignee: z.object({ botId: id(), botName: z.string() }).optional()
  })
const row = () =>
  proposalRef().extend({
    /** The same thing proposed by other bots: answered together with this one, so each is shown. */
    also: z.array(proposalRef()).max(GOAL_CARD_ROWS).optional()
  })

export const GOAL_BRIEFING_KINDS = ['morning', 'afternoon', 'urgent'] as const
export type GoalBriefingKind = (typeof GOAL_BRIEFING_KINDS)[number]

const rollupCard = <T extends z.ZodType>(reason: T) =>
  z.object({
    /** The Superagent whose chat holds it. */
    botId: id(),
    rollupId: id(),
    briefing: z.enum(GOAL_BRIEFING_KINDS),
    /** One line on what matters, from the triage run; plain text. */
    summary: z.string().max(240).optional(),
    rows: z.array(row()).max(GOAL_CARD_ROWS),
    more: z.array(row()).max(GOAL_CARD_ROWS),
    filtered: z.array(row().extend({ reason })).max(GOAL_CARD_ROWS),
    /** Still unanswered in earlier briefings; they are not listed again. */
    waiting: z.number().int().nonnegative(),
    /** What was handled unasked since the last briefing. */
    handled: z.array(z.string()).max(5),
    handledCount: z.number().int().nonnegative()
  })

export const GoalRollupCardSchema = lazyZodSchema(() =>
  rollupCard(z.enum(GOAL_ROLLUP_FILTER_REASONS).catch('routine'))
)
/** As a journal keeps it: whatever reason the host that wrote it gave. */
export const StoredGoalRollupCardSchema = lazyZodSchema(() => rollupCard(z.string()))
export type GoalRollupCard = z.infer<typeof GoalRollupCardSchema>
export type GoalRollupRow = GoalRollupCard['rows'][number]
export type GoalRollupRef = z.infer<ReturnType<typeof proposalRef>>

/** What a plan may do. Teaching a bot and raising its autonomy last, so only its owner's own tap does
 *  either. */
export const GOAL_PLAN_ACTIONS = ['accept', 'not_now', 'snooze'] as const
export type GoalPlanAction = (typeof GOAL_PLAN_ACTIONS)[number]

export const GoalPlanCardSchema = lazyZodSchema(() =>
  z.object({
    botId: id(),
    planId: id(),
    actions: z
      .array(row().extend({ action: z.enum(GOAL_PLAN_ACTIONS) }))
      .min(1)
      .max(GOAL_CARD_ROWS),
    /** When the snoozed ones come back. */
    snoozeUntil: z.number().optional()
  })
)
export type GoalPlanCard = z.infer<typeof GoalPlanCardSchema>

/** Who starts on a proposal once its owner says yes: the bot a Superagent named, else the one that
 *  proposed it. By its name now, or as the card was written once it is gone. */
export const goalExecutorName = (
  { botId, botName, assignee }: Pick<GoalRollupRef, 'botId' | 'botName' | 'assignee'>,
  nameOf: (botId: string) => string | undefined
): string => (assignee ? (nameOf(assignee.botId) ?? assignee.botName) : (nameOf(botId) ?? botName))

const everyRow = (card: Pick<GoalRollupCard, 'rows' | 'more' | 'filtered'>): GoalRollupRow[] => [
  ...card.rows,
  ...card.more,
  ...card.filtered
]

/** Every proposal on the card, the merged ones too. */
export const goalRollupRefs = (
  card: Pick<GoalRollupCard, 'rows' | 'more' | 'filtered'>
): GoalRollupRef[] => everyRow(card).flatMap(({ also = [], ...kept }) => [kept, ...also])

/** "11 from 4 bots". */
export function goalRollupCounts(card: Pick<GoalRollupCard, 'rows' | 'more' | 'filtered'>): {
  proposals: number
  bots: number
} {
  const refs = goalRollupRefs(card)
  return { proposals: refs.length, bots: new Set(refs.map(({ botId }) => botId)).size }
}

const BRIEFING_NAMES: Record<Exclude<GoalBriefingKind, 'urgent'>, string> = {
  morning: 'Morning briefing',
  afternoon: 'Afternoon briefing'
}

/** A proposal by whose it is, and who would do it where that is another bot. */
const refText = ({ title, botName, assignee }: Omit<GoalRollupRef, 'id' | 'botId'>): string =>
  `${title} (${botName}${assignee ? `, for ${assignee.botName}` : ''})`

/** The line a client that can't draw the card shows: every proposal, with whose it is. */
export function goalRollupText(card: Omit<GoalRollupCard, 'botId' | 'rollupId'>): string {
  const listed = [...card.rows, ...card.more].map(({ also = [], ...kept }) =>
    [kept, ...also].map(refText).join(' + ')
  )
  if (card.filtered.length > 0) {
    listed.push(`${card.filtered.length} filtered`)
  }
  if (card.handledCount > 0) {
    listed.push(`Handled without asking (${card.handledCount}): ${card.handled.join('; ')}`)
  }
  const first = card.rows[0]
  if (card.briefing === 'urgent' && first) {
    return `From ${first.botName}, sooner than the briefing: ${first.title}`
  }
  const { proposals, bots } = goalRollupCounts(card)
  const name = BRIEFING_NAMES[card.briefing === 'afternoon' ? 'afternoon' : 'morning']
  return `${name}: ${proposals} from ${bots} ${bots === 1 ? 'bot' : 'bots'}. ${listed.join(' · ')}`
}

export const GOAL_ROLLUP_PRESENTATIONS = {
  goalRollup: 'goal-rollup',
  goalPlan: 'goal-plan'
} as const

/** The id a chat keeps each card's line under. Only the host gives a status line one of these, which
 *  tells its own card from anything else that looks like one. */
export const goalRollupMessageId = (rollupId: string): string => `goal-rollup:${rollupId}`
export const goalPlanMessageId = (planId: string): string => `goal-plan:${planId}`

const PLAN_WORDS: Record<GoalPlanAction, string> = {
  accept: 'Go ahead',
  not_now: 'Not now',
  snooze: 'Snooze'
}

export function goalPlanText(card: Pick<GoalPlanCard, 'actions'>): string {
  const lines = card.actions.map(
    ({ action, also = [], ...kept }) =>
      `${PLAN_WORDS[action]}: ${[kept, ...also].map(refText).join(' + ')}`
  )
  return `Waiting for you to confirm. ${lines.join(' · ')}`
}

export function goalRollupBody(
  card: GoalRollupCard
): AgentJournalPlainStatusItem & { goalRollup: GoalRollupCard } {
  return {
    kind: 'status',
    text: goalRollupText(card),
    presentation: GOAL_ROLLUP_PRESENTATIONS.goalRollup,
    goalRollup: card
  }
}

export function goalPlanBody(
  card: GoalPlanCard
): AgentJournalPlainStatusItem & { goalPlan: GoalPlanCard } {
  return {
    kind: 'status',
    text: goalPlanText(card),
    presentation: GOAL_ROLLUP_PRESENTATIONS.goalPlan,
    goalPlan: card
  }
}
