// Which bot does what a proposal asks for: the one that proposed it, or the one a Superagent handed it to.
// Who that is was checked when it was named, and is checked again before anything starts.
import type { Bot } from '../../../shared/bot-types'
import { botOfAddress, parseBotAddress } from '../../../shared/bot-roster'
import { BotFailureError } from '../../../shared/bots/bot-failure-copy'
import { superagentMay } from '../../../shared/bots/chief-of-staff-policy'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { botHomeMailSessionNow } from '../bot-mail-chat'
import { botNotFound } from '../bot-request-policy'
import type { StoredGoalProposal } from './goal-proposal-row'

type Executed = Pick<StoredGoalProposal, 'botId' | 'assigneeBotId'>

export const executorIdOf = ({ botId, assigneeBotId }: Executed): string => assigneeBotId ?? botId

/** The bot that starts on it, among the ones here. */
export const executorOf = (proposal: Executed, bots: readonly Bot[]): Bot | undefined =>
  bots.find(({ id }) => id === executorIdOf(proposal))

/** Coordinating other bots is the Superagent's, for as long as its owner lets it delegate. */
export const mayAssign = (bot: Pick<Bot, 'chiefOfStaff'>): boolean => superagentMay(bot, 'delegate')

export const GOAL_ASSIGN_REFUSALS = {
  notYours:
    'Only the Superagent can propose work for another bot. Propose what you would do yourself, or leave it out.',
  noHome: (name: string) => `${name} has no Home Chat to start in yet, so name another bot.`,
  paused: (name: string) => `${name} is paused, so it can’t start on this. Name another bot.`
} as const

export type GoalAssignment = { ok: true; assigneeBotId?: string } | { ok: false; refusal: string }

/** The bot a draft names to start on it, checked against the bots here. Unnamed, it is its own. */
export function assignmentOf(
  bot: Bot,
  named: string | undefined,
  bots: readonly Bot[]
): GoalAssignment {
  if (named === undefined) {
    return { ok: true }
  }
  const name = parseBotAddress(named) ?? named
  const other = name.toLowerCase() === 'me' ? bot : botOfAddress(bots, name)
  if (other?.id === bot.id) {
    return { ok: true }
  }
  if (!mayAssign(bot)) {
    return { ok: false, refusal: GOAL_ASSIGN_REFUSALS.notYours }
  }
  if (!other) {
    return { ok: false, refusal: botNotFound(name, bots).message }
  }
  if (other.paused) {
    return { ok: false, refusal: GOAL_ASSIGN_REFUSALS.paused(other.name) }
  }
  return other.chatSessionId === null
    ? { ok: false, refusal: GOAL_ASSIGN_REFUSALS.noHome(other.name) }
    : { ok: true, assigneeBotId: other.id }
}

/** Why the bot that would start on it can't now, as its owner reads it; null when it can. Nobody stands in
 *  for it: its owner's yes is to that bot. */
export function cannotStart(proposal: Executed, bots: readonly Bot[]): BotFailureError | null {
  const executor = executorOf(proposal, bots)
  if (!executor) {
    return new BotFailureError('proposalBotGone')
  }
  if (executor.paused) {
    return new BotFailureError('proposalBotPaused', { bot: executor.name })
  }
  if (executor.id === proposal.botId) {
    return null
  }
  const proposer = bots.find(({ id }) => id === proposal.botId)
  if (!proposer || !mayAssign(proposer)) {
    return new BotFailureError('proposalMayNotAssign', { bot: executor.name })
  }
  return executor.chatSessionId === null
    ? new BotFailureError('proposalBotNoHome', { bot: executor.name })
    : null
}

/** The same, in the turn that starts it, where no bot can change any more. Its Home Chat is there by then,
 *  its own as much as another's, and a new item starts in the one it has now: not in one replaced since. */
export function cannotStartNow(
  runtime: KnotportRuntimeService,
  proposal: Executed,
  /** The chat a new item is for; null for one that is there and has its own. */
  chatId: string | null
): BotFailureError | null {
  const bots = runtime.bots.list()
  const refusal = cannotStart(proposal, bots)
  const bot = executorOf(proposal, bots)
  if (refusal || !bot) {
    return refusal
  }
  const home = botHomeMailSessionNow(runtime, bot)
  if (home === null) {
    return new BotFailureError('proposalBotNoHome', { bot: bot.name })
  }
  return chatId === null || runtime.botItems.chatRootOf(home) === chatId
    ? null
    : new BotFailureError('proposalHomeMoved', { bot: bot.name })
}
