// Look around over RPC: a look's `knotport bot suggest`, the owner's Start and Dismiss, and the bot
// changing its own Look around when its owner asks in chat.
import {
  BotLookAroundSet,
  BotLookNow,
  BotSuggest,
  BotSuggestionAct,
  BotSuggestionStart,
  BotUpNextSeen,
  type BotLookAroundSetParams
} from '../../../../shared/rpc-contract/bots-look-around-params'
import {
  botLookAround,
  lookAroundSupported,
  LOOK_AROUND_EVERY_LABELS,
  type BotLookAround
} from '../../../../shared/bots/bot-look-around'
import type { Bot } from '../../../../shared/bot-types'
import { suggest } from '../../../bots/bot-look-around-suggest'
import { suggestionSighting } from '../../../bots/bot-suggestion-identity'
import { markUpNextSeen } from '../../../bots/bot-look-around-seen'
import { upNextCounts } from '../../../bots/goals/goal-briefed-counts'
import { assignmentOf } from '../../../bots/goals/goal-executor'
import { isUnseen } from '../../../bots/goals/goal-proposal-targets'
import { suggestionFacts } from '../../../bots/goals/goal-draft-facts'
import { ciTargetsOf } from '../../../bots/goals/goal-open-work'
import {
  declineProposalOfSuggestion,
  mirrorSuggestion
} from '../../../bots/goals/goal-suggestion-mirror'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { runtimeLookAroundRunner } from '../../../bots/bot-look-around-runtime'
import { noteInChat } from '../../../bots/bot-chat-status-line'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { goalOwner } from './bots-goals-caller'
import { closeSuggestion, startSuggestion } from './bots-suggestion-start'
import { verifiedCaller } from './bots-verified-caller'

const LOOK_ONLY_SUGGESTS = 'Only a look-around run can suggest next steps.'
const OWNERS_CHATS_ONLY = 'Look around is your owner’s. Change it from a chat with your owner only.'

function botById(context: RpcContext, botId: string): Bot {
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** What changed, in the words the chat line shows. */
export function lookAroundChangeText(before: BotLookAround, after: BotLookAround): string {
  if (before.on !== after.on) {
    return after.on ? 'Look around turned on' : 'Look around turned off'
  }
  const parts: string[] = []
  if (before.focus !== after.focus) {
    parts.push(after.focus ? `looks for: ${after.focus}` : 'looks for anything waiting on you')
  }
  if (before.every !== after.every || before.weekdaysOnly !== after.weekdaysOnly) {
    parts.push(
      `${LOOK_AROUND_EVERY_LABELS[after.every]}${after.weekdaysOnly ? ', weekdays' : ', every day'}`
    )
  }
  return parts.length > 0 ? `Look around updated: ${parts.join('; ')}` : 'Look around unchanged'
}

async function setLookAround(params: BotLookAroundSetParams, context: RpcContext) {
  const { runtime } = context
  runtime.bots.assertEnabled()
  const { sessionId: caller, trusted } = verifiedCaller(context, params.callerSessionId)
  if (!trusted) {
    throw new InvalidArgumentError(OWNERS_CHATS_ONLY)
  }
  // A look itself only reads, so it can't widen or turn off what it is.
  if (caller && runtime.lookAround.botOfLook(caller)) {
    throw new InvalidArgumentError('Looking around can only read.')
  }
  const bot = params.botId
    ? botById(context, params.botId)
    : caller
      ? botOfSession(runtime.bots, caller)
      : null
  if (!bot) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  if (!lookAroundSupported(bot.agent)) {
    throw new InvalidArgumentError('Look around needs a Claude Code or Codex bot.')
  }
  const { on, every, weekdaysOnly, focus } = params
  // Read as saved, inside the update queue, so an owner's edit in Settings is not undone.
  let before = botLookAround(bot)
  const saved = await runtime.bots.update(bot.id, (current) => {
    before = botLookAround(current)
    return { lookAround: { on, every, weekdaysOnly, focus } }
  })
  const change = lookAroundChangeText(before, botLookAround(saved))
  noteInChat(caller, change)
  return { bot: saved, change }
}

export const BOT_LOOK_AROUND_METHODS = [
  defineMethod({
    name: 'bots.suggest',
    permission: 'workspace',
    share: 'not-shared',
    params: BotSuggest,
    handler: async (params, context) => {
      const { runtime } = context
      const { sessionId: caller, trusted } = verifiedCaller(context, params.callerSessionId)
      const botId = caller && trusted ? runtime.lookAround.botOfLook(caller) : null
      if (!caller || !botId) {
        throw new InvalidArgumentError(LOOK_ONLY_SUGGESTS)
      }
      const { callerSessionId: _caller, assign, ...text } = params
      const bot = botById(context, botId)
      const assigned = assignmentOf(bot, assign, runtime.bots.list())
      if (!assigned.ok) {
        throw new InvalidArgumentError(assigned.refusal)
      }
      const { assigneeBotId } = assigned
      // The address of a run may show another failure than when it was suggested before.
      const targets = await ciTargetsOf(runtime, text.link ? [text.link] : [])
      const said = {
        ...text,
        ...(assigneeBotId ? { assigneeBotId } : {}),
        sighting: suggestionSighting(text.link, targets, Date.now())
      }
      // All of what the suggestion itself may not be comes first: what is found out about it after may
      // reach another bot's proposal.
      const { outcome: allowed } = suggest(runtime.lookAround.get(botId), caller, said, Date.now())
      if (!allowed.ok) {
        throw new InvalidArgumentError(allowed.refusal)
      }
      const input = { ...text, ...(assign ? { assign } : {}), targets }
      const checked = await suggestionFacts(runtime, bot, input, caller)
      if (!checked.ok) {
        throw new InvalidArgumentError(checked.refusal)
      }
      const before = allowed.replaces
        ? await runtime.goals.proposalOfSuggestion(botId, allowed.replaces)
        : null
      const shown = before !== null && !isUnseen(before)
      const outcome = runtime.lookAround.update(botId, (state) => {
        const next = suggest(state, caller, said, Date.now(), shown)
        return { state: next.state, result: next.outcome }
      })
      if (!outcome.ok) {
        throw new InvalidArgumentError(outcome.refusal)
      }
      const { suggestion, replaces } = outcome
      if (!shown || !outcome.kept) {
        await mirrorSuggestion(runtime, botId, suggestion, checked.facts, replaces)
      }
      return { suggestion: { id: outcome.suggestion.id, title: outcome.suggestion.title } }
    }
  }),
  defineMethod({
    name: 'bots.suggestions.start',
    permission: 'workspace',
    share: 'not-shared',
    params: BotSuggestionStart,
    handler: startSuggestion
  }),
  defineMethod({
    name: 'bots.suggestions.dismiss',
    permission: 'workspace',
    share: 'not-shared',
    params: BotSuggestionAct,
    handler: ({ botId, suggestionId }, context) => {
      const { bot } = goalOwner(context, botId)
      closeSuggestion(context, bot.id, suggestionId, 'dismissed')
      declineProposalOfSuggestion(context.runtime, bot.id, suggestionId)
      return { dismissed: true }
    }
  }),
  defineMethod({
    name: 'bots.lookAround.lookNow',
    permission: 'workspace',
    share: 'not-shared',
    params: BotLookNow,
    handler: (params, context) => {
      context.runtime.bots.assertEnabled()
      const outcome = runtimeLookAroundRunner(context.runtime).lookNow(params.botId)
      if ('refused' in outcome) {
        throw new InvalidArgumentError(`look_now_${outcome.refused}`)
      }
      return outcome
    }
  }),
  defineMethod({
    name: 'bots.upNext.unseen',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    // Each bot's new Up next count, for its sidebar dot and Activity tab.
    handler: (_params, { runtime }) => upNextCounts(runtime)
  }),
  defineMethod({
    name: 'bots.upNext.seen',
    permission: 'workspace',
    share: 'not-shared',
    params: BotUpNextSeen,
    handler: (params, context) => {
      botById(context, params.botId)
      context.runtime.lookAround.update(params.botId, (state) => ({
        state: markUpNextSeen(state, Date.now()),
        result: null
      }))
      return { seen: true }
    }
  }),
  defineMethod({
    name: 'bots.lookAround.set',
    permission: 'workspace',
    share: 'not-shared',
    params: BotLookAroundSet,
    handler: setLookAround
  })
]
