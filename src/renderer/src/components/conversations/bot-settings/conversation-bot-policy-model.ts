// How one of the owner's bots picks its model in one chat: the summary its row shows, and the policy a
// change of mode starts from.
import type { Translate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { botChainSummary } from '../../bots/bot-setup-summary'
import { listedSetup } from '../../bots/bot-setup-list'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotAgentSetup } from '../../../../../shared/bots/bot-agent-setup'
import {
  botFallbacks,
  INHERIT_BOT_MODEL_POLICY,
  type BotConversationModelPolicy
} from '../../../../../shared/bots/bot-model-chain'

export type ConversationBotPolicyMode = BotConversationModelPolicy['mode']

export const CONVERSATION_BOT_POLICY_MODES: readonly ConversationBotPolicyMode[] = [
  'inherit',
  'pin',
  'allow'
]

/** The bot's own primary: its agent with its model and effort. */
export function botPrimarySetup(bot: Pick<Bot, 'agent' | 'launch'>): BotAgentSetup {
  return listedSetup({ agent: bot.agent, launch: bot.launch })
}

/**
 * The policy a mode starts from: the chat's own while it already is that mode; otherwise a pin on
 * the setup in use (waiting for it, as a pin does until fallbacks are allowed), or an allowed list
 * of that one setup.
 */
export function policyForMode(
  mode: ConversationBotPolicyMode,
  current: BotConversationModelPolicy,
  bot: Pick<Bot, 'agent' | 'launch'>
): BotConversationModelPolicy {
  if (mode === current.mode) {
    return current
  }
  const inUse =
    current.mode === 'pin'
      ? current.setup
      : current.mode === 'allow'
        ? current.setups[0]
        : botPrimarySetup(bot)
  if (mode === 'pin') {
    return { mode: 'pin', setup: listedSetup(inUse), allowFallback: false }
  }
  if (mode === 'allow') {
    return { mode: 'allow', setups: [listedSetup(inUse)] }
  }
  return INHERIT_BOT_MODEL_POLICY
}

/** "Pinned · Codex", "Allowed · 2" or "Bot default", as the row's trigger shows it. */
export function policySummary(policy: BotConversationModelPolicy, t: Translate): string {
  if (policy.mode === 'pin') {
    return t('conversations.botSettings.summaryPinned', 'Pinned · {{agent}}', {
      agent: getAgentLabel(policy.setup.agent)
    })
  }
  if (policy.mode === 'allow') {
    return t('conversations.botSettings.summaryAllowed', 'Allowed · {{number}}', {
      number: policy.setups.length
    })
  }
  return t('conversations.botSettings.modeInherit', 'Bot default')
}

/** The bot's own chain, "Claude → Codex → Gemini", or Automatic without fallbacks. */
export function fallbackChainSummary(bot: Pick<Bot, 'agent' | 'fallbacks'>, t: Translate): string {
  const fallbacks = botFallbacks(bot)
  return fallbacks.length > 0
    ? botChainSummary([{ agent: bot.agent }, ...fallbacks])
    : t('conversations.botSettings.fallbacksAutomatic', 'Automatic')
}
