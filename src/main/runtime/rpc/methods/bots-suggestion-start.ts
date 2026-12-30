// The owner's Start on a suggestion in Up next, held to what they were shown of it.
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import type { Suggestion } from '../../../../shared/bots/bot-look-around'
import type { Bot } from '../../../../shared/bot-types'
import type { BotSuggestionStartParams } from '../../../../shared/rpc-contract/bots-look-around-params'
import type { StoredSuggestion } from '../../../bots/bot-look-around-state'
import { resolve } from '../../../bots/bot-look-around-suggest'
import { suggestionRevision } from '../../../bots/bot-suggestion-identity'
import { cannotStart, executorIdOf } from '../../../bots/goals/goal-executor'
import { carriedSuggestion } from '../../../bots/goals/goal-look-around-migration'
import { suggestionMirrored } from '../../../bots/goals/goal-suggestion-mirror'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { InvalidArgumentError, type RpcContext } from '../core'
import { answerProposal } from './bots-goals-answer'
import { goalOwner } from './bots-goals-caller'

export const closeSuggestion = (
  { runtime }: RpcContext,
  botId: string,
  suggestionId: string,
  to: 'started' | 'dismissed'
): Suggestion => {
  const outcome = runtime.lookAround.update(botId, (state) => {
    const next = resolve(state, suggestionId, to, Date.now())
    return { state: next.state, result: next.outcome }
  })
  if (!outcome.ok) {
    throw new InvalidArgumentError(outcome.refusal)
  }
  return outcome.suggestion
}

/** What Start did: `started` names the bot that has it now, and the item it is in. `covered`: that work was
 *  open already, so nothing new was started. Otherwise `ask` is for the message box of `botId`, unsent, and
 *  nothing counts as started before its owner sends it. */
export type SuggestionStarted = {
  ask: string
  botId: string
  started?: { itemUid: string | null; covered?: true }
}

/** Whether what its owner was shown is what it says now: the same words about the same thing, the same kind
 *  of work, and the bot they were told would start on it. */
function isAsShown(
  bot: Bot,
  listed: StoredSuggestion,
  { revision, proposalId, executorBotId = bot.id, workKind }: BotSuggestionStartParams
): boolean {
  return (
    executorBotId === (listed.assigneeBotId ?? bot.id) &&
    (revision === undefined || revision === suggestionRevision(listed)) &&
    (workKind === undefined || workKind === (listed.workKind ?? null)) &&
    (proposalId === undefined || proposalId === listed.proposalId)
  )
}

/** The bot and item that have it once its owner said yes. Where something open did it already, those are that
 *  item's, whichever bot the suggestion named. */
async function startedAs(
  { goals, botItems }: RpcContext['runtime'],
  proposalId: string
): Promise<Omit<SuggestionStarted, 'ask'>> {
  const now = await goals.proposal(proposalId)
  if (now?.state === 'accepted' || now?.state === 'done') {
    return { botId: executorIdOf(now), started: { itemUid: now.itemUid } }
  }
  const covering = now?.coveredItemUid ? await botItems.store().get(now.coveredItemUid) : null
  if (covering) {
    return { botId: covering.ownerBotId, started: { itemUid: covering.uid, covered: true } }
  }
  // Said yes to elsewhere a moment ago, so its item is still to be made.
  const other = now?.mergedInto ? await goals.proposal(now.mergedInto) : null
  if (other?.state !== 'accepted' && other?.state !== 'done') {
    // Nobody said yes to it: it only ended, as when it was listed anew in the same moment.
    throw new BotFailureError('suggestionChanged')
  }
  return { botId: executorIdOf(other), started: { itemUid: null, covered: true } }
}

/** The owner's yes to a suggestion. A proposal stands for it wherever the bot has its default goal, so Start
 *  is the same yes as Go ahead on that proposal: held to the same checks, under an item of the bot it names,
 *  and refused with the proposal still waiting. */
export async function startSuggestion(
  params: BotSuggestionStartParams,
  context: RpcContext
): Promise<SuggestionStarted> {
  const { bot } = goalOwner(context, params.botId)
  try {
    return await start(bot, params, context)
  } catch (error) {
    if (error instanceof BotFailureError && error.data.botFailure.code === 'suggestionChanged') {
      // Every client reads the list again.
      runtimeGoals(context.runtime).changed(bot.id)
    }
    throw error
  }
}

async function start(
  bot: Bot,
  params: BotSuggestionStartParams,
  context: RpcContext
): Promise<SuggestionStarted> {
  const { runtime } = context
  const { suggestionId } = params
  // Listed a moment before its proposal is there.
  await suggestionMirrored(suggestionId)
  const listed = runtime.lookAround.get(bot.id).suggestions.find(({ id }) => id === suggestionId)
  if (
    // Another took its place, or the bot does not suggest it any more.
    listed?.status === 'replaced' ||
    (listed?.status === 'open' && !isAsShown(bot, listed, params))
  ) {
    throw new BotFailureError('suggestionChanged')
  }
  const proposal =
    listed?.status === 'open'
      ? await runtime.goals.proposalOfSuggestion(bot.id, suggestionId)
      : null
  if (listed && proposal) {
    // Read a moment ago, so whether it still is what is listed is asked in the write that starts it.
    await answerProposal(
      {
        botId: bot.id,
        proposalId: proposal.id,
        response: 'accept',
        listed: { ...carriedSuggestion(listed), proposalId: listed.proposalId ?? null },
        confirmBeside: params.confirmBeside
      },
      context
    )
    return { ask: '', ...(await startedAs(runtime, proposal.id)) }
  }
  const executed = { botId: bot.id, assigneeBotId: listed?.assigneeBotId ?? null }
  const refusal = listed?.status === 'open' ? cannotStart(executed, runtime.bots.list()) : null
  if (refusal) {
    throw refusal
  }
  return {
    ask: closeSuggestion(context, bot.id, suggestionId, 'started').ask,
    botId: executorIdOf(executed)
  }
}
