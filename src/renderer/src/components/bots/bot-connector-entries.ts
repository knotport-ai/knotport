// The desktop's reads of a bot's connectors, as the shared list (src/shared/bots/bot-connector-entries). Settings
// and the bot page's Connectors tab list these rows; Needs you and the tab count the ones that need the owner.
import { botGoogleConnectState } from '../../../../shared/google/google-bot-connect-state'
import { useMemo } from 'react'
import { botTarget, ownBotHost } from '@/lib/bot-hosts'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useBotGitHub } from '@/lib/bot-github-state'
import { useBotLinear } from '@/lib/bot-linear-state'
import { useBotSlack } from '@/lib/bot-slack-state'
import type { Bot } from '../../../../shared/bot-types'
import {
  botConnectorEntries as sharedBotConnectorEntries,
  type BotConnectorEntry
} from '../../../../shared/bots/bot-connector-entries'
import type { BotGitHubView } from '@/lib/bot-github-state'
import type { BotLinearView } from '@/lib/bot-linear-state'
import type { BotSlackView } from '@/lib/bot-slack-state'
import type { GoogleHostView } from './google/google-connect-client'
import type { ComposioBotView } from './composio/composio-client'
import { useComposioBot } from './composio/composio-client'
import { useBotTools, type BotToolsCheck, type BotToolsView } from './bot-tool-checks'
import { gitHubCardFace } from './github/bot-github-card-face'
import { useGoogleHost } from './google/google-connect-client'
import { linearCardFace } from './linear/bot-linear-card-face'
import { slackCardFace } from './slack/bot-slack-card-face'
import { botConnectorTitleSeparator } from './bot-connector-titles'
import { translate } from '@/i18n/i18n'

export type {
  BotConnectorEntry,
  ComposioProblem
} from '../../../../shared/bots/bot-connector-entries'

/** What the list is built from: the stores each connector's row reads. */
export type BotConnectorSources = {
  slack: BotSlackView
  linear: BotLinearView
  github: BotGitHubView
  google: GoogleHostView
  composio: ComposioBotView
  tools: BotToolsView
}

type BotConnectorInventory = {
  entries: BotConnectorEntry[]
  tools?: BotToolsView
  composioLimited?: boolean
  /** Absent rows from these services may still be configured on the host. */
  unresolved: string[]
}

const EMPTY_INVENTORY: BotConnectorInventory = { entries: [], unresolved: [] }

/**
 * The bot's connector rows in list order; null (no bot shown) reads nothing. Only a shown list
 * checks its apps' sign-ins (`apps`); counts and badges take a check it already ran (`finished`).
 */
export function useBotConnectorEntries(
  bot: Bot | null,
  appsCheck: Extract<BotToolsCheck, 'apps' | 'finished'> = 'finished'
): BotConnectorEntry[] {
  return useBotConnectorInventory(bot, appsCheck).entries
}

export function useBotConnectorInventory(
  bot: Bot | null,
  appsCheck: Extract<BotToolsCheck, 'apps' | 'finished'>
): BotConnectorInventory {
  const shown = bot !== null
  const slack = useBotSlack(bot)
  const hostId = bot?.hostId ?? ownBotHost().hostId
  const linear = useBotLinear(hostId, shown)
  const github = useBotGitHub(hostId, shown)
  // No bot shown (or one without Google) reads nothing, so the host it would read is only a placeholder.
  const google = useGoogleHost(bot ? botTarget(bot) : ownBotHost().target, bot?.google === true)
  const composio = useComposioBot(bot)
  const { view: tools } = useBotTools(bot, appsCheck)
  // Changes with the UI language, so the translated titles follow a switch.
  const t = useTranslate()
  // The panel header, tab and toggle all read it, so one list per change of its sources.
  return useMemo(() => {
    if (!bot) {
      return EMPTY_INVENTORY
    }
    const unresolved: string[] = []
    if (bot.google && google.status !== 'ready') {
      unresolved.push('google')
    }
    if (bot.github && github.status !== 'ready' && github.status !== 'off') {
      unresolved.push('github')
    }
    if (!composio.status || (composio.status.key !== 'none' && !composio.connections)) {
      unresolved.push('composio')
    }
    if (tools.status !== 'ready') {
      unresolved.push('app')
    }
    return {
      entries: botConnectorEntries(bot, { slack, linear, github, google, composio, tools }, t),
      tools,
      composioLimited: Boolean(composio.status?.limit),
      unresolved
    }
  }, [bot, slack, linear, github, google, composio, tools, t])
}

/** The list itself, from the bot and its sources. */
export function botConnectorEntries(
  bot: Bot,
  { slack, linear, github, google, composio, tools }: BotConnectorSources,
  t: Translate = translate
): BotConnectorEntry[] {
  const accounts =
    google.status === 'ready' ? botGoogleConnectState(bot, google.google).accounts : []
  const entries = sharedBotConnectorEntries(bot, {
    slack: (teamId) => {
      const face = slackCardFace(slack, teamId, null)
      return {
        workspace: face.workspace,
        needsOwner: face.next !== null || face.status?.tone === 'attention',
        updateNeeded: face.next === 'update'
      }
    },
    linearNeedsOwner: (workspace) =>
      linearCardFace(workspace, linear, null).status?.tone === 'attention',
    github: {
      installations:
        github.status === 'ready' && github.github.account ? github.github.installations : [],
      needsOwner: gitHubCardFace(github, null).status?.tone === 'attention'
    },
    // Google is on for every bot from the start, so with nobody signed in there is nothing to list.
    google:
      google.status === 'loading' ||
      (google.status === 'ready' && google.google.accounts.length === 0)
        ? null
        : { emails: accounts.map((account) => account.email) },
    composio: {
      key: composio.status?.key,
      added: composio.status?.added === true,
      unread: Boolean(composio.error),
      connections: composio.connections?.connections ?? []
    },
    tools:
      tools.status === 'ready' && 'own' in tools.tools
        ? { own: tools.tools.own, problems: tools.problems }
        : null,
    words: {
      webhooks: t('bots.webhooks.name', 'Webhooks'),
      viaComposio: t('bots.composio.viaComposio', 'via Composio'),
      composioApps: t('bots.composio.toolName', 'Composio apps'),
      titleSeparator: botConnectorTitleSeparator()
    }
  })
  for (const entry of entries) {
    if (entry.kind === 'slack' && !entry.teamId) {
      entry.needsOwner = slackCardFace(slack, undefined, null).next !== null
    }
    if (entry.kind === 'google' && google.status === 'ready') {
      entry.needsOwner =
        accounts.length === 0 ||
        accounts.some(
          (account) =>
            account.status !== 'connected' ||
            account.services.some((service) => service.state !== 'ready')
        )
    }
    if (
      entry.kind === 'google' &&
      (google.status === 'failed' || google.status === 'update-server')
    ) {
      entry.needsOwner = true
    }
    if (entry.kind === 'app' && entry.problem?.kind === 'unconfirmed' && entry.problem.detail) {
      entry.needsOwner = true
    }
    if (entry.kind === 'composio' && composio.status?.limit) {
      entry.needsOwner = true
    }
  }
  return github.status === 'off' ? entries.filter((entry) => entry.kind !== 'github') : entries
}
