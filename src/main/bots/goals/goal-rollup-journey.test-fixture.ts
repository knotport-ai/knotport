// Several bots under one Superagent, for journeys through its briefings.
import { vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../shared/bots/chief-of-staff-policy'
import {
  BESIDE_READ_MS,
  createBesideConfirmations,
  type BesideConfirm,
  type BesideConfirmations
} from '../../../shared/bots/bot-beside-confirm'
import { BotFailureError } from '../../../shared/bots/bot-failure-copy'
import type { GoalPlanCard, GoalRollupCard } from '../../../shared/bots/bot-goal-rollup-cards'
import type { GoalUrgency, GoalWorkKind } from '../../../shared/bots/bot-goals'
import { suggestionStartParams, type Suggestion } from '../../../shared/bots/bot-look-around'
import type { BotItemLinkInput } from '../bot-items-input'
import type { BotItemRecord } from '../bot-items-schema'
import { runtimeLookAroundRunner } from '../bot-look-around-runtime'
import { beginRun, upNextItems } from '../bot-look-around-state'
import type { SuggestionStarted } from '../../runtime/rpc/methods/bots-suggestion-start'
import type { Journey } from './goal-journey.test-fixture'
import { foundIn, madeGoal, proposalInput } from './goal-store.test-fixture'

export const SUPERAGENT = 'chief'

/** A window or phone of the owner's, as the app has it: each refusal is read before they answer again. */
export function ownersDevice(): BesideConfirmations {
  let clock = 0
  return createBesideConfirmations(
    (error) => (error instanceof BotFailureError ? error.data.botFailure : null),
    () => (clock += BESIDE_READ_MS)
  )
}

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

type Said = {
  title: string
  why?: string
  ask?: string
  link?: string
  assign?: string
  workKind?: GoalWorkKind
}

let looks = 0
/** One look of this bot, which suggests by command as its run would, as often as it is called. */
export function looksIn(
  { runtime, call, settle }: Journey,
  botId: string
): (said: Said) => Promise<string> {
  looks += 1
  const session = `look-${looks}`
  runtime.lookAround.update(botId, (state) => ({
    state: beginRun(state, session, Date.now()),
    result: null
  }))
  return async (said) => {
    const { suggestion } = await call<{ suggestion: { id: string } }>(
      'bots.suggest',
      { callerSessionId: session, why: 'It waits for someone.', ask: `Do: ${said.title}`, ...said },
      { kind: 'local-cli' }
    )
    await settle()
    return suggestion.id
  }
}

/** A look of its own for each suggestion. */
export const suggestsIn = (journey: Journey, botId: string, said: Said): Promise<string> =>
  looksIn(journey, botId)(said)

/** A whole look of this bot by the host's own runner, from Look now to its successful end, which suggests this
 *  one thing on its way. Settles as that suggestion did. */
export async function looksThrough(journey: Journey, botId: string, said: Said): Promise<string> {
  const { runtime, call } = journey
  const suggested: Promise<{ suggestion: { id: string } }>[] = []
  let suggesting = false
  let late = false
  const over = Promise.withResolvers<void>()
  journey.answerWith(async ({ sessionId, title }) => {
    // A look that starts only after its time suggests nothing: the stores may be closed by then.
    if (title === 'Look around' && !late) {
      suggesting = true
      suggested.push(
        call(
          'bots.suggest',
          { callerSessionId: sessionId, why: 'It waits.', ask: `Do: ${said.title}`, ...said },
          { kind: 'local-cli' }
        )
      )
      const settled = Promise.allSettled(suggested).then(() => void (suggesting = false))
      await Promise.race([settled, over.promise])
    }
    return 'NO_REPLY'
  })
  const outcome = runtimeLookAroundRunner(runtime).lookNow(botId)
  if ('refused' in outcome) {
    throw new Error(`The look was refused: ${outcome.refused}`)
  }
  const look = () => runtime.lookAround.get(botId).runs.at(-1)
  try {
    await journey.waitUntil(() => look()?.endedAt !== undefined)
    if (look()?.endedAt === undefined || look()?.error !== undefined) {
      throw new Error(look()?.error ?? 'The look did not end')
    }
    return (await suggested[0]!).suggestion.id
  } finally {
    late = true
    // A look held up by its suggestion is ended here, once that is through or had its time.
    await journey.waitUntil(() => !suggesting)
    over.resolve()
    await journey.quiet()
  }
}

/** What the bot's Up next shows. */
export const upNextOf = ({ runtime }: Journey, botId: string): Suggestion[] =>
  upNextItems(runtime.lookAround.get(botId), Date.now())

/** Start on a suggestion as Up next shows it, or as it showed it then. */
export async function startsIn(
  journey: Journey,
  botId: string,
  shown: Suggestion,
  confirm: BesideConfirm = {}
): Promise<SuggestionStarted> {
  try {
    return await journey.call('bots.suggestions.start', {
      ...suggestionStartParams(botId, shown),
      ...confirm
    })
  } finally {
    await journey.settle()
  }
}

/** An item this bot is on already. */
export const worksOn = (
  { items }: Journey,
  botId: string,
  title: string,
  links: BotItemLinkInput[]
): BotItemRecord => {
  const chatId = `home-${botId}`
  const { uid } = items.add(
    {
      ownerBotId: botId,
      chatId,
      source: { kind: 'home', title: null },
      title,
      status: 'working',
      links
    },
    { kind: 'bot', botId, chatId }
  )
  return items.get(uid)!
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
