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
import { hardensNonOwnerTurns } from '../../../security/ordinary-owner-authority'
import { ownerOrOwnPhoneOnly } from './bots-caller-gates'

const OWNER_ONLY = "Only the bot's owner sets its model policy in a conversation, in Knotport."

function ownedBot(context: RpcContext, botId: string): Bot {
  ownerOrOwnPhoneOnly(context, OWNER_ONLY)
  context.runtime.bots.assertEnabled()
  const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new InvalidArgumentError('bot_not_found')
  }
  return bot
}

/** The policy as its owner reads it, and whether people other than the owner still get replies: under
 *  hardening, their turns run only on agents that can cut tools off, which no pick widens. */
function policyView(bot: Bot, conversationId: string, policy: BotConversationModelPolicy) {
  return {
    botId: bot.id,
    conversationId,
    policy,
    answersOthers: planBotTurnModels(
      bot,
      policy,
      hardensNonOwnerTurns() ? supportsHardConfinedBotAgent : undefined
    ).ok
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
