// What a Superagent does with the proposals its briefings hold: read them, and draw up a plan from its
// owner's words. The plan is a card the host writes. Only its owner's Confirm answers anything.
import type { Bot } from '../../../shared/bot-types'
import {
  GOAL_CARD_ROWS,
  GOAL_PLAN_ACTIONS,
  goalPlanBody,
  goalPlanMessageId,
  goalPlanText,
  type GoalPlanAction,
  type GoalPlanCard,
  type GoalRollupRef
} from '../../../shared/bots/bot-goal-rollup-cards'
import { GOAL_LIMITS } from '../../../shared/bots/bot-goals'
import { BOT_ITEM_SNOOZE_MAX_MS, botItemSnoozePresets } from '../../../shared/bots/bot-item-snooze'
import { isInternalBotSessionId } from '../../../shared/bots/bot-internal-session'
import {
  boundedRedactedPreview,
  evaluateChiefOfStaffAuthorization,
  type ChiefOfStaffTrustContext
} from '../../../shared/bots/chief-of-staff-policy'
import type {
  ChiefOfStaffProposalDigest,
  ChiefOfStaffProposalPlan
} from '../../../shared/bots/chief-of-staff-types'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { writeOnceInChat } from '../bot-chat-status-line'
import { botOfSession } from '../bot-session-tabs'
import type { StoredGoalProposal } from '../goals/goal-proposal-row'
import { runtimeGoals } from '../goals/goals-runtime'
import { briefedPlace } from './goal-briefing-triage'
import {
  ChiefOfStaffAuthorizationError,
  ChiefOfStaffValidationError
} from './chief-of-staff-service-types'

const READ_ONLY_RUN = 'This run only reads. Draw up a plan in a chat with your owner.'

export type CosProposalsCaller = {
  botId: string
  trustContext: ChiefOfStaffTrustContext
  callerSessionId?: string
}

function superagentOf(runtime: KnotportRuntimeService, caller: CosProposalsCaller): Bot {
  const bot = runtime.bots.list().find(({ id }) => id === caller.botId) ?? null
  const { trustContext } = caller
  const decision = evaluateChiefOfStaffAuthorization({ bot, trustContext, scope: 'bots' })
  if (!decision.allowed || !bot) {
    throw new ChiefOfStaffAuthorizationError(
      decision.allowed ? 'missing_bot' : decision.reason,
      'bots'
    )
  }
  return bot
}

const namesOf = (runtime: KnotportRuntimeService): ReadonlyMap<string, string> =>
  new Map(runtime.bots.list().map(({ id, name }) => [id, name]))

/** Every briefed proposal its owner has not answered. */
export async function listCosProposals(
  runtime: KnotportRuntimeService,
  caller: CosProposalsCaller
): Promise<{ proposals: ChiefOfStaffProposalDigest[]; total: number }> {
  const superagent = superagentOf(runtime, caller)
  const open = await runtime.goals.briefedProposals(superagent.id)
  const ids = new Set(open.map(({ id }) => id))
  const names = namesOf(runtime)
  const proposals = open.map((proposal) => ({
    id: proposal.id,
    botId: proposal.botId,
    botName: names.get(proposal.botId) ?? proposal.botId,
    ...(proposal.assigneeBotId
      ? { assignee: names.get(proposal.assigneeBotId) ?? proposal.assigneeBotId }
      : {}),
    title: boundedRedactedPreview(proposal.title, GOAL_LIMITS.title) ?? '',
    why: boundedRedactedPreview(proposal.why, GOAL_LIMITS.why) ?? '',
    where: briefedPlace(proposal),
    urgent: proposal.urgency === 'urgent',
    briefedAt: proposal.presentedAt,
    snoozedUntil: proposal.snoozedUntil,
    sameAs: proposal.mergedInto && ids.has(proposal.mergedInto) ? proposal.mergedInto : null
  }))
  return { proposals, total: proposals.length }
}

export type CosProposalsPlanInput = CosProposalsCaller & {
  ids: Readonly<Record<GoalPlanAction, readonly string[]>>
  snoozeUntil?: number
}

/** Writes the plan's card in the chat it was asked for in, and answers nothing itself. */
export async function planCosProposals(
  runtime: KnotportRuntimeService,
  input: CosProposalsPlanInput
): Promise<ChiefOfStaffProposalPlan> {
  const superagent = superagentOf(runtime, input)
  const sessionId = planChat(runtime, superagent, input.callerSessionId)
  const now = Date.now()
  const open = new Map(
    (await runtime.goals.briefedProposals(superagent.id)).map((proposal) => [proposal.id, proposal])
  )
  const planned = GOAL_PLAN_ACTIONS.flatMap((action) =>
    input.ids[action].map((id) => ({ action, id }))
  )
  if (planned.length === 0) {
    throw new ChiefOfStaffValidationError('Name proposals with --accept, --not-now or --snooze.')
  }
  if (planned.length > GOAL_CARD_ROWS) {
    throw new ChiefOfStaffValidationError(
      `A plan takes at most ${GOAL_CARD_ROWS} proposals. Draw up a second one for the rest.`
    )
  }
  if (new Set(planned.map(({ id }) => id)).size < planned.length) {
    throw new ChiefOfStaffValidationError('Name each proposal once.')
  }
  const missing = planned.filter(({ id }) => !open.has(id)).map(({ id }) => id)
  if (missing.length > 0) {
    throw new ChiefOfStaffValidationError(
      `Not waiting for an answer: ${missing.join(', ')}. Read "cos proposals" again.`
    )
  }
  // Answering one of them answers the others, so a second answer would have nothing left to act on.
  const groups = planned.map(({ id }) => open.get(id)?.mergedInto ?? id)
  const twice = groups.find((group, index) => groups.indexOf(group) !== index)
  if (twice) {
    const same = planned.filter((_, index) => groups[index] === twice).map(({ id }) => id)
    throw new ChiefOfStaffValidationError(
      `One proposal from several bots: ${same.join(', ')}. Name one of them.`
    )
  }
  const until = input.ids.snooze.length > 0 ? snoozeUntil(input.snoozeUntil, now) : null
  // Kept before its card is written, and the card says what was kept: Confirm holds the plan to it.
  const drawn = await runtime.goals.drawPlan(superagent.id, sessionId, planned, until, now)
  if (!drawn.ok) {
    throw new ChiefOfStaffValidationError(drawn.refusal)
  }
  const names = namesOf(runtime)
  const refOf = ({ id, botId, title, assigneeBotId: to }: StoredGoalProposal): GoalRollupRef => ({
    botId,
    botName: names.get(botId) ?? botId,
    id,
    title,
    ...(to ? { assignee: { botId: to, botName: names.get(to) ?? to } } : {})
  })
  const card: GoalPlanCard = {
    botId: superagent.id,
    planId: drawn.reading.plan.id,
    actions: drawn.reading.lines.map(({ action, proposal, others }) => ({
      ...refOf(proposal!),
      action,
      ...(others.length > 0 ? { also: others.map(refOf) } : {})
    })),
    ...(until === null ? {} : { snoozeUntil: until })
  }
  if (!(await writeOnceInChat(sessionId, goalPlanBody(card), goalPlanMessageId(card.planId)))) {
    await runtime.goals.dropPlan(card.planId)
    throw new ChiefOfStaffValidationError('The chat could not take the card. Try again.')
  }
  await runtime.goals.planDelivered(card.planId, goalPlanText(card))
  runtimeGoals(runtime).changed(superagent.id)
  return { planId: card.planId, actions: card.actions, snoozeUntil: until }
}

/** The chat its owner asked in; run from anywhere else, the Superagent's Home Chat. */
function planChat(
  runtime: KnotportRuntimeService,
  superagent: Bot,
  callerSessionId: string | undefined
): string {
  if (
    callerSessionId &&
    (isInternalBotSessionId(callerSessionId) || runtime.lookAround.botOfLook(callerSessionId))
  ) {
    throw new ChiefOfStaffValidationError(READ_ONLY_RUN)
  }
  if (callerSessionId && botOfSession(runtime.bots, callerSessionId)?.id === superagent.id) {
    return callerSessionId
  }
  if (!superagent.chatSessionId) {
    throw new ChiefOfStaffValidationError('The Superagent has no Home Chat to ask in yet.')
  }
  return superagent.chatSessionId
}

function snoozeUntil(asked: number | undefined, now: number): number {
  if (asked === undefined) {
    return botItemSnoozePresets(now).find(({ id }) => id === 'tomorrow')!.at
  }
  if (asked <= now || asked > now + BOT_ITEM_SNOOZE_MAX_MS) {
    throw new ChiefOfStaffValidationError('--until takes a time in the next year.')
  }
  return asked
}
