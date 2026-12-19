// A bot's model policy per conversation over RPC: its owner's window and phone read and set it, on
// the computer that runs the bot. An agent's CLI, a teammate's share and the conversation's other
// members never reach it, and nothing about it is sent to the conversation's server.
import {
  planBotTurnModels,
  type BotConversationModelPolicy
} from '../../../../shared/bots/bot-model-chain'
import type { Bot } from '../../../../shared/bot-types'
import {
  BotGroupModelPolicyGet,
  BotGroupModelPolicySet
} from '../../../../shared/rpc-contract/bots-model-policy-params'
import { supportsHardConfinedBotAgent } from '../../../bots/shared-groups/non-owner-confinement-enforcement'
import { defineMethod, InvalidArgumentError, notShared, type RpcContext } from '../core'
import { ownerOnly } from './bots-caller-gates'

const OWNER_ONLY = "Only the bot's owner sets its model policy in a conversation, in Knotport."

/** The owner's window, and the owner's paired phone (directly or through the paired desktop). */
function isOwnerScope(scope: RpcContext['callerScope']): boolean {
  return !scope || scope.kind === 'owner' || scope.kind === 'mobile'
}

function ownedBot(context: RpcContext, botId: string): Bot {
  ownerOnly(context, OWNER_ONLY)
  if (!isOwnerScope(context.callerScope)) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
  context.runtime.bots.assertEnabled()
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** The policy as its owner reads it, and whether people other than the owner still get replies:
 *  their turns run only on agents that enforce confinement, which no pick widens. */
function policyView(bot: Bot, conversationId: string, policy: BotConversationModelPolicy) {
  return {
    botId: bot.id,
    conversationId,
    policy,
    answersOthers: planBotTurnModels(bot, policy, supportsHardConfinedBotAgent).ok
  }
}

export const BOT_MODEL_POLICY_METHODS = [
  defineMethod({
    name: 'bots.groupModelPolicy.get',
    ...notShared('workspace'),
    params: BotGroupModelPolicyGet,
    handler: (params, context) => {
      const bot = ownedBot(context, params.botId)
      return policyView(
        bot,
        params.conversationId,
        context.runtime.botModelPolicies.get(bot.id, params.conversationId)
      )
    }
  }),
  defineMethod({
    name: 'bots.groupModelPolicy.set',
    ...notShared('workspace'),
    params: BotGroupModelPolicySet,
    handler: (params, context) => {
      const bot = ownedBot(context, params.botId)
      context.runtime.botModelPolicies.set(bot.id, params.conversationId, params.policy)
      return policyView(
        bot,
        params.conversationId,
        context.runtime.botModelPolicies.get(bot.id, params.conversationId)
      )
    }
  })
] as const
