// The Superagent's briefing and plan as a phone reads them in its chat. Each is taken only from the line
// the host wrote for it, never from what anyone said, and only its known fields leave this computer.
import * as z from 'zod'
import { agentJournalItemKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  GOAL_ROLLUP_PRESENTATIONS,
  GoalPlanCardSchema,
  goalPlanMessageId,
  goalPlanText,
  GoalRollupCardSchema,
  goalRollupMessageId,
  goalRollupText,
  type GoalPlanCard,
  type GoalRollupCard
} from '../../../shared/bots/bot-goal-rollup-cards'
import { visibleBotText } from '../../../shared/bots/bot-visible-text'
import {
  GATEWAY_GOAL_CARD_LIMIT,
  GATEWAY_THREAD_TEXT_LIMIT
} from '../../../shared/gateway/gateway-network-v1'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

/** What a goal card's row holds beside the fields every row has. One without its card only says what
 *  the card is about, so nothing on it can be answered from a phone. */
export type GatewayGoalCard = {
  kind: 'goal_rollup' | 'goal_plan'
  text: string
  /** This is not all the card says: its text was cut, or the card itself is not sent. */
  cut?: true
  goalRollup?: GoalRollupCard
  goalPlan?: GoalPlanCard
}

/** Whose goal cards a chat may show. A card in a row the chat was copied with is the original chat's to
 *  answer, so it is not shown here a second time. */
export type GatewayGoalCardScope = { botId: string; inherited: ReadonlySet<string> }

/** The host's line has exactly these fields: one that also names a sender, a failure or a second card
 *  is not its. The card is read loosely here, so one from a newer host still tells whose it is. */
const HostLine = lazyZodSchema(() => {
  const line = { kind: z.literal('status'), text: z.string() }
  return z.discriminatedUnion('presentation', [
    z
      .object({
        ...line,
        presentation: z.literal(GOAL_ROLLUP_PRESENTATIONS.goalRollup),
        goalRollup: z.object({ botId: z.string(), rollupId: z.string() }).loose()
      })
      .strict(),
    z
      .object({
        ...line,
        presentation: z.literal(GOAL_ROLLUP_PRESENTATIONS.goalPlan),
        goalPlan: z.object({ botId: z.string(), planId: z.string() }).loose()
      })
      .strict()
  ])
})

type Card = Pick<GatewayGoalCard, 'goalRollup' | 'goalPlan'>

function cardRow(kind: GatewayGoalCard['kind'], text: string, card: Card): GatewayGoalCard {
  const whole = JSON.stringify(card).length <= GATEWAY_GOAL_CARD_LIMIT
  return {
    kind,
    text: sliceAtCodeUnitLimit(text, GATEWAY_THREAD_TEXT_LIMIT),
    ...(text.length > GATEWAY_THREAD_TEXT_LIMIT || !whole ? { cut: true } : {}),
    ...(whole ? card : {})
  }
}

const ON_THE_COMPUTER: Record<GatewayGoalCard['kind'], string> = {
  goal_rollup: 'Open this briefing in Knotport on your computer.',
  goal_plan: 'Open this plan in Knotport on your computer.'
}

/** A card with nothing of it that can be sent: only that it is there, and where to read it. */
const onTheComputer = (kind: GatewayGoalCard['kind']): GatewayGoalCard => ({
  kind,
  text: ON_THE_COMPUTER[kind],
  cut: true
})

/** Whether some text on a card is mail between agents or such, which a phone is never sent. Each text is
 *  looked at whole and by itself, before any of it is cut or joined to the next. */
function hasInternalWords(value: unknown): boolean {
  if (typeof value === 'string') {
    return visibleBotText(value) !== value
  }
  return typeof value === 'object' && value !== null && Object.values(value).some(hasInternalWords)
}

/** A card of the host's as a phone gets it. One this build can't read, so without `read`, is told by the
 *  words its host gave it. */
function shownRow(
  kind: GatewayGoalCard['kind'],
  stored: { text: string; shortened?: boolean },
  read?: { text: string; card: Card }
): GatewayGoalCard {
  // A line the history cut to fit still reads as a card, but not for what it lost.
  if (stored.shortened || hasInternalWords(read?.card)) {
    return onTheComputer(kind)
  }
  if (read) {
    return cardRow(kind, read.text, read.card)
  }
  const words = visibleBotText(stored.text).trim()
  return words ? cardRow(kind, words, {}) : onTheComputer(kind)
}

/** The goal card on a line of this bot's own chat; null when the host wrote none there for that bot. */
export function gatewayGoalCard(
  entry: { itemId?: string; agentId?: string; shortened?: boolean; body?: unknown },
  { botId, inherited }: GatewayGoalCardScope
): GatewayGoalCard | null {
  const line = HostLine.safeParse(entry.body).data
  if (!line || !entry.itemId || entry.agentId !== undefined || inherited.has(entry.itemId)) {
    return null
  }
  const isHosts = (owner: string, clientMessageId: string): boolean =>
    owner === botId &&
    entry.itemId === agentJournalItemKey({ provider: 'knotport', clientMessageId })
  const stored = { text: line.text, shortened: entry.shortened }
  if (line.presentation === GOAL_ROLLUP_PRESENTATIONS.goalRollup) {
    if (!isHosts(line.goalRollup.botId, goalRollupMessageId(line.goalRollup.rollupId))) {
      return null
    }
    const goalRollup = GoalRollupCardSchema.safeParse(line.goalRollup).data
    return shownRow(
      'goal_rollup',
      stored,
      goalRollup && { text: goalRollupText(goalRollup), card: { goalRollup } }
    )
  }
  if (!isHosts(line.goalPlan.botId, goalPlanMessageId(line.goalPlan.planId))) {
    return null
  }
  const goalPlan = GoalPlanCardSchema.safeParse(line.goalPlan).data
  return shownRow(
    'goal_plan',
    stored,
    goalPlan && { text: goalPlanText(goalPlan), card: { goalPlan } }
  )
}
