import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import type { BotNewChatAgent } from '../../../../shared/bots/bot-agent-choices'
import { chatUnavailableLabel } from '../agent/launch-menu/agent-menu-row-presentation'
import {
  BOT_CHAT_OPTION_ID_PREFIX,
  buildTabAgentLaunchOptions,
  type TabAgentLaunchOption
} from '../tab-bar/create-entry/tab-agent-launch-options'
import { botAgentLabel } from './bot-presentation'

function searchAliases(label: string): string[] {
  const normalized = label.trim().toLowerCase()
  return [normalized, normalized.replace(/[\s_-]+/g, '')]
}

/** A bot home's chats as + menu search results, so typing an agent's name finds the side chat on it. */
export function buildBotNewChatSearchOptions(
  bot: Bot,
  agents: readonly BotNewChatAgent[],
  commandOverrides: Partial<Record<TuiAgent, string>> = {},
  t: Translate = translate
): TabAgentLaunchOption[] {
  const resetLabel = t('bots.resetChat.action', 'Reset chat')
  const resetOption: TabAgentLaunchOption = {
    agent: bot.agent,
    id: `${BOT_CHAT_OPTION_ID_PREFIX}home`,
    label: resetLabel,
    aliases: [...new Set([...searchAliases(resetLabel), 'starts fresh', 'fresh chat'])],
    botChat: { bot, agent: bot.agent, home: true }
  }
  const sideChats = agents.map(({ agent, unavailable }): TabAgentLaunchOption => {
    const label =
      agent === bot.agent
        ? t('bots.newChat.action', 'New chat')
        : t('bots.newAgentChatSentence', 'New {{agent}} chat', {
            agent: botAgentLabel(agent)
          })
    const agentAliases = buildTabAgentLaunchOptions([agent], commandOverrides)[0]?.aliases ?? []
    const agentChatLabel = t('bots.newAgentChatSentence', 'New {{agent}} chat', {
      agent: botAgentLabel(agent)
    })
    return {
      agent,
      id: `${BOT_CHAT_OPTION_ID_PREFIX}${agent}`,
      label,
      aliases: [
        ...new Set([...agentAliases, ...searchAliases(label), ...searchAliases(agentChatLabel)])
      ],
      ...(unavailable ? { disabled: true, reason: chatUnavailableLabel(unavailable, t) } : {}),
      botChat: { bot, agent, home: false }
    }
  })
  return [...sideChats, resetOption]
}

/** Global Bot chat search options for the + menu on non-Bot repo/worker checkouts. */
export function buildGlobalBotChatSearchOptions(
  bots: readonly Bot[],
  targetBot: Bot | null,
  commandOverrides: Partial<Record<TuiAgent, string>> = {},
  t: Translate = translate
): TabAgentLaunchOption[] {
  const ordered = targetBot
    ? [targetBot, ...bots.filter((candidate) => botRefKey(candidate) !== botRefKey(targetBot))]
    : [...bots]
  return ordered.map((bot): TabAgentLaunchOption => {
    const label = t('bots.globalNewChatWith', 'New chat with {{name}}', { name: bot.name })
    const agentAliases = buildTabAgentLaunchOptions([bot.agent], commandOverrides)[0]?.aliases ?? []
    return {
      agent: bot.agent,
      id: `${BOT_CHAT_OPTION_ID_PREFIX}global:${botRefKey(bot)}`,
      label,
      aliases: [
        ...new Set([
          ...agentAliases,
          ...searchAliases(bot.name),
          ...searchAliases(label),
          'bot',
          'chat',
          'new chat'
        ])
      ],
      botChat: { bot, agent: bot.agent, home: false }
    }
  })
}
