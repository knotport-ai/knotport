// Several bots under one Superagent, for journeys through its briefings.
import { vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import type { GoalPlanCard, GoalRollupCard } from '../../../shared/bots/bot-goal-rollup-cards'
import type { GoalUrgency } from '../../../shared/bots/bot-goals'
import type { BotItemRecord } from '../bot-items-schema'
import type { Journey } from './goal-journey.test-fixture'
import { foundIn, madeGoal, proposalInput } from './goal-store.test-fixture'

export const SUPERAGENT = 'chief'

export const bot = (id: string, over: Partial<Bot> = {}): Bot =>
  makeTestBot({
    id,
    name: id[0]!.toUpperCase() + id.slice(1),
    agent: 'claude',
    folder: id,
    chatSessionId: `home-${id}`,
    ...over
  })
export const superagent = (over: Partial<Bot> = {}): Bot =>
  bot(SUPERAGENT, { chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG, ...over })

/** Something one bot wants to bring, as its triage run would have left it. `watches` is the goal it
 *  comes from. */
export function proposesIn(
  { goals }: Journey,
  botId: string,
  title: string,
  urgency: GoalUrgency = 'digest',
  watches = `${botId} watches`
): string {
  // Each a moment after the last, so equal ones keep the order they came in.
  vi.setSystemTime(Date.now() + 1)
  const goal =
    goals.goals(botId).find((made) => made.title === watches) ??
    madeGoal(goals, { botId, title: watches }, Date.now())
  const finding = foundIn(
    goals,
    goal,
    { key: `${botId}:${title}`, ...(urgency === 'urgent' ? { urgentCandidate: true } : {}) },
    Date.now()
  )
  const outcome = goals.draftProposal(
    botId,
    proposalInput(goal.id, [finding], { title, ask: `Do: ${title}`, urgency }),
    {},
    Date.now()
  )
  if (!outcome.ok) {
    throw new Error(outcome.refusal)
  }
  goals.markTriaged([finding], Date.now())
  return outcome.proposal.id
}

export const briefingsIn = (journey: Journey, chief = SUPERAGENT): GoalRollupCard[] =>
  journey.cards().flatMap(({ sessionId, body }) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only Knotport writes this field, in this shape.
    body.goalRollup && sessionId === `home-${chief}` ? [body.goalRollup as GoalRollupCard] : []
  )

export const plansIn = (journey: Journey): GoalPlanCard[] =>
  journey.cards().flatMap(({ body }) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only Knotport writes this field, in this shape.
    body.goalPlan ? [body.goalPlan as GoalPlanCard] : []
  )

export const itemsIn = (journey: Journey, botId: string): BotItemRecord[] =>
  journey.items.list({
    botId,
    statuses: ['planned', 'working', 'waiting', 'needs_you', 'done', 'canceled'],
    actsForAccounts: null,
    limit: 50
  }).items

/** A briefing run's answer, naming proposals by their titles. */
export const arranges =
  (answer: (ref: (title: string) => string) => Record<string, unknown>) =>
  ({ title, text }: { title: string; text: string }): string => {
    const lines = text.split('\n').filter((line) => line.startsWith('{"id":"R'))
    const rows = lines.map((line): { id: string; title: string } => JSON.parse(line))
    return title === 'Briefing'
      ? JSON.stringify(answer((wanted) => rows.find((row) => row.title === wanted)!.id))
      : 'NO_REPLY'
  }
