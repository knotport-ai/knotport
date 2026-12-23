import { useMemo } from 'react'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { useBots } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

/** `botId: null` is whichever agent this computer uses when no bot is named. */
export type SuggestionBot = { botId: string | null; name: string; bot: Bot | null }

const STORAGE_KEY = 'knotport:document-suggestion-bot:v1'
const DEFAULT_AGENT = ''

function readChoices(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(STORAGE_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? { ...parsed } : {}
  } catch {
    return {}
  }
}

export function rememberSuggestionBot(conversationId: string, botId: string | null): void {
  try {
    globalThis.localStorage?.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...readChoices(), [conversationId]: botId ?? DEFAULT_AGENT })
    )
  } catch {
    // Storage may be full or unavailable; the choice then lasts for this doc only.
  }
}

/** The bot this person last asked in the group, else the first of theirs in it. */
export function preferredSuggestionBot(
  conversationId: string,
  choices: readonly SuggestionBot[]
): SuggestionBot | undefined {
  const saved = readChoices()[conversationId]
  return choices.find((choice) => (choice.botId ?? DEFAULT_AGENT) === saved) ?? choices[0]
}

/** The group's bots this person owns and can run here, then their default agent. */
export function useSuggestionBots(
  conversationId: string,
  viewerAccountId: string,
  defaultAgentName: string
): readonly SuggestionBot[] {
  const { groups } = useUnifiedGroups()
  const bots = useBots()
  const members = groups.find((group) => group.id === conversationId)?.botMembers
  return useMemo(() => {
    const own = (members ?? []).flatMap((member): SuggestionBot[] => {
      const bot = bots.find(
        (entry) =>
          entry.id === member.botId && entry.hostId === LOCAL_EXECUTION_HOST_ID && !entry.paused
      )
      return bot && member.ownerAccountId === viewerAccountId && member.membershipState === 'active'
        ? [{ botId: bot.id, name: member.displayName, bot }]
        : []
    })
    return [...own, { botId: null, name: defaultAgentName, bot: null }]
  }, [bots, defaultAgentName, members, viewerAccountId])
}
