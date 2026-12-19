import { teammateHomeTitlesBySession } from '../runtime/agent-session/records/agent-session-record-home-names'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { Bot } from '../../shared/bot-types'
import { botHomes } from '../../shared/bots/bot-home-of'
import type { ExternalConversationLink } from '../../shared/connectors/external-conversation-link'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { automationRuns, type BotActivityHost } from './bot-activity-host'

/** What, besides its records, a bot's chats come from: its links, automations and their runs. */
export type BotChatInputs = {
  bot: Bot
  workspaceId: string
  links: readonly ExternalConversationLink[]
  automationById: ReadonlyMap<string, Automation>
  runs: readonly AutomationRun[]
}

export function readBotChatInputs(
  host: Pick<BotActivityHost, 'externalConversations' | 'automations' | 'automationRuns'>,
  bot: Bot
): BotChatInputs {
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const automations = host
    .automations()
    .filter(
      (automation) => automation.workspaceId === workspaceId || automation.bot?.botId === bot.id
    )
  return {
    bot,
    workspaceId,
    links: host.externalConversations(bot.folderWorkspaceId),
    automationById: new Map(automations.map((automation) => [automation.id, automation])),
    runs: automationRuns(host, automations)
  }
}

/** Everything in the inputs a base depends on: which sessions and panes are the bot's, and how each
 *  chat's origin names it. Live run state and seen marks are read fresh on every read. */
export function botChatInputsKey(inputs: BotChatInputs): string {
  const { bot } = inputs
  // Runs without a chat session or terminal pane never enter chats, originBySessionId, or placement.
  const activeRuns = inputs.runs.filter((run) => Boolean(run.chatSessionId || run.terminalPaneKey))
  return JSON.stringify([
    bot.folderWorkspaceId,
    botHomes(bot).map((home) => home.sessionId),
    bot.formerHomes,
    // Teammate Homes are titled at read time; a title change must rebuild what was built from it.
    [...teammateHomeTitlesBySession(bot)],
    activeRuns.map((run) => [
      run.id,
      run.automationId,
      run.chatSessionId ?? null,
      run.terminalPaneKey ?? null,
      inputs.automationById.get(run.automationId)?.name ?? null
    ]),
    inputs.links.map((link) => [
      link.sessionId,
      link.source,
      link.place ?? null,
      link.title ?? null
    ])
  ])
}
