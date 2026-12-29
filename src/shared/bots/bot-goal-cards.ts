// The goal cards Knotport writes into a bot's Home Chat: a goal waiting for its owner's yes, one the
// bot suggests, a digest, an urgent proposal, and the Superagent's briefing and plan. Each rides on a
// plain status line, so a client that can't draw the card shows the line. A card names what it is about
// and reads how it stands live.
import * as z from 'zod'
import type {
  AgentJournalItemBody,
  AgentJournalPlainStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  GOAL_ROLLUP_PRESENTATIONS,
  GoalPlanCardSchema,
  GoalRollupCardSchema,
  type GoalPlanCard,
  type GoalRollupCard
} from './bot-goal-rollup-cards'

const id = () => z.string().min(1)

export const GoalConfirmCardSchema = lazyZodSchema(() =>
  z.object({
    botId: id(),
    suggestionId: id(),
    title: z.string(),
    /** It changes a goal that is already on, instead of starting one. */
    change: z.literal(true).optional()
  })
)
export type GoalConfirmCard = z.infer<typeof GoalConfirmCardSchema>

export const GoalSuggestedCardSchema = lazyZodSchema(() =>
  z.object({ botId: id(), suggestionId: id(), title: z.string(), preview: z.string() })
)
export type GoalSuggestedCard = z.infer<typeof GoalSuggestedCardSchema>

const ProposalRef = lazyZodSchema(() => z.object({ id: id(), title: z.string() }))

export const GoalDigestCardSchema = lazyZodSchema(() =>
  z.object({
    botId: id(),
    digestId: id(),
    proposals: z.array(ProposalRef).max(20),
    /** What was handled unasked since the last digest. */
    handled: z.array(z.string()).max(5),
    handledCount: z.number().int().nonnegative()
  })
)
export type GoalDigestCard = z.infer<typeof GoalDigestCardSchema>

export const GoalUrgentCardSchema = lazyZodSchema(() =>
  z.object({ botId: id(), proposal: ProposalRef })
)
export type GoalUrgentCard = z.infer<typeof GoalUrgentCardSchema>

/** Each card by the status-line field that carries it. */
export type GoalCardFields = {
  goalConfirm: GoalConfirmCard
  goalSuggested: GoalSuggestedCard
  goalDigest: GoalDigestCard
  goalUrgent: GoalUrgentCard
  goalRollup: GoalRollupCard
  goalPlan: GoalPlanCard
}

export const GOAL_CARD_PRESENTATIONS = {
  goalConfirm: 'goal-confirm',
  goalSuggested: 'goal-suggested',
  goalDigest: 'goal-digest',
  goalUrgent: 'goal-urgent',
  ...GOAL_ROLLUP_PRESENTATIONS
} as const satisfies Record<keyof GoalCardFields, string>

/** Display-only: exactly one goal card on a status line. */
export type AgentJournalGoalCardItem = AgentJournalPlainStatusItem & Partial<GoalCardFields>

export function goalConfirmBody(card: GoalConfirmCard): AgentJournalGoalCardItem {
  return {
    kind: 'status',
    text: card.change
      ? `Asked to change the goal “${card.title}”. It waits for your yes.`
      : `Proposed the goal “${card.title}”. It starts when you confirm it.`,
    presentation: GOAL_CARD_PRESENTATIONS.goalConfirm,
    goalConfirm: card
  }
}

export function goalSuggestedBody(card: GoalSuggestedCard): AgentJournalGoalCardItem {
  return {
    kind: 'status',
    text: `Suggested the goal “${card.title}”. ${card.preview}`,
    presentation: GOAL_CARD_PRESENTATIONS.goalSuggested,
    goalSuggested: card
  }
}

export function goalDigestText(card: Omit<GoalDigestCard, 'botId' | 'digestId'>): string {
  const lines = card.proposals.map(({ title }) => title)
  if (card.handledCount > 0) {
    lines.push(`Handled without asking (${card.handledCount}): ${card.handled.join('; ')}`)
  }
  return `From your goals: ${lines.join(' · ')}`
}

export function goalDigestBody(card: GoalDigestCard): AgentJournalGoalCardItem {
  return {
    kind: 'status',
    text: goalDigestText(card),
    presentation: GOAL_CARD_PRESENTATIONS.goalDigest,
    goalDigest: card
  }
}

export function goalUrgentBody(card: GoalUrgentCard): AgentJournalGoalCardItem {
  return {
    kind: 'status',
    text: `From your goals: ${card.proposal.title}`,
    presentation: GOAL_CARD_PRESENTATIONS.goalUrgent,
    goalUrgent: card
  }
}

/** The goal card on a journal item; empty when it has none or one this build can't read. */
export function goalCardsOf(body: AgentJournalItemBody): Partial<GoalCardFields> {
  const confirm =
    'goalConfirm' in body ? GoalConfirmCardSchema.safeParse(body.goalConfirm).data : undefined
  const suggested =
    'goalSuggested' in body ? GoalSuggestedCardSchema.safeParse(body.goalSuggested).data : undefined
  const digest =
    'goalDigest' in body ? GoalDigestCardSchema.safeParse(body.goalDigest).data : undefined
  const urgent =
    'goalUrgent' in body ? GoalUrgentCardSchema.safeParse(body.goalUrgent).data : undefined
  const rollup =
    'goalRollup' in body ? GoalRollupCardSchema.safeParse(body.goalRollup).data : undefined
  const plan = 'goalPlan' in body ? GoalPlanCardSchema.safeParse(body.goalPlan).data : undefined
  return {
    ...(confirm ? { goalConfirm: confirm } : {}),
    ...(suggested ? { goalSuggested: suggested } : {}),
    ...(digest ? { goalDigest: digest } : {}),
    ...(urgent ? { goalUrgent: urgent } : {}),
    ...(rollup ? { goalRollup: rollup } : {}),
    ...(plan ? { goalPlan: plan } : {})
  }
}
