import { readAppleAccess } from './apple-access'
import { isAppleSource, appleReady, type AppleSource } from '../../../../shared/bots/apple-events'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { refreshBotSlack, slackTeamState, type BotSlackView } from '@/lib/bot-slack-state'
import { refreshBotLinear, type BotLinearView } from '@/lib/bot-linear-state'
import { refreshBotGitHub, type BotGitHubView } from '@/lib/bot-github-state'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { readMcpServerList } from '@/runtime/mcp-servers/mcp-servers-client'
import { refreshGoogle, type GoogleHostView } from '../bots/google/google-connect-client'
import { botGoogleConnectState } from '../../../../shared/google/google-bot-connect-state'
import { botLinearWorkspaces, botSlackApps, type Bot } from '../../../../shared/bot-types'
import type { ConnectorGroup, ConnectorOffer } from '../../../../shared/bots/bot-connector-offer'
import type { AgentSessionMcpResult } from '../../../../shared/agent-session/options/protocol/agent-session-mcp'
import { normalizeMcpAgentId } from '../../../../shared/mcp-servers/mcp-servers'
import { botTakesMcpServer } from '../../../../shared/bots/bot-mcp-servers'

export async function mcpConnected(
  bot: Bot,
  sessionId: string,
  serverId: string
): Promise<boolean> {
  try {
    const target = botTarget(bot)
    const [list, session] = await Promise.all([
      readMcpServerList(target),
      callStructuredAgentSession<AgentSessionMcpResult>(target, 'agentSession.mcp', {
        sessionId,
        operation: { action: 'status' }
      })
    ])
    const server = list.servers.find((entry) => entry.id === serverId)
    const agent = normalizeMcpAgentId(bot.agent)
    return (
      !!server &&
      botTakesMcpServer(bot, server.name) &&
      server.workspaces.later &&
      !server.agentsOff.includes(agent) &&
      !list.agentProblems?.[agent] &&
      (!server.signIn || server.signIn.state === 'signed-in') &&
      session.status === 'ok' &&
      session.servers.some(
        (s) =>
          s.knotport?.id === serverId &&
          s.name === server.name &&
          !s.knotportChange &&
          s.status === 'connected'
      )
    )
  } catch {
    return false
  }
}

type Views = {
  cloud: string | undefined
  slack: BotSlackView | null
  linear: BotLinearView | null
  github: BotGitHubView | null
  google: GoogleHostView | null
  apple?: Partial<Record<AppleSource, boolean>>
  mcp: boolean
}
export function readyCount(
  bot: Bot,
  offer: ConnectorOffer,
  group: ConnectorGroup,
  views: Views
): number {
  if (bot.paused) {
    return 0
  }
  return group.requiredConnectorIds.filter((id) => {
    const wanted = offer.source === id ? offer.workspace?.toLowerCase() : undefined
    const matches = (name?: string | null) => !wanted || wanted === name?.toLowerCase()
    const { slack, linear, github, google } = views
    if (isAppleSource(id)) {
      return !bot.shareViewer && !bot.shares?.length && views.apple?.[id] === true
    }
    if (id === 'mcp') {
      return views.mcp
    }
    if (id === 'google') {
      return (
        google?.status === 'ready' && botGoogleConnectState(bot, google.google).host === 'connected'
      )
    }
    if (views.cloud !== 'ok') {
      return false
    }
    switch (id) {
      case 'slack':
        return (
          slack?.status === 'ready' &&
          botSlackApps(bot).some((link) => {
            const team = slackTeamState(slack.slack, link.teamId)
            return team.state === 'installed' && matches(team.teamName)
          })
        )
      case 'linear':
        return (
          linear?.status === 'ready' &&
          linear.linear.workspaces.some(
            (w) =>
              w.installed &&
              (matches(w.name) || matches(w.urlKey)) &&
              botLinearWorkspaces(bot).some((link) => link.workspaceId === w.workspaceId)
          )
        )
      case 'github':
        return (
          !!bot.github &&
          github?.status === 'ready' &&
          !!github.github.account &&
          github.github.gh !== 'signed-out' &&
          github.github.gh !== 'missing' &&
          github.github.installations.some(
            (i) =>
              !bot.github?.removedInstallationIds?.includes(i.installationId) &&
              matches(i.accountLogin)
          )
        )
    }
  }).length
}

/** Run inside the host claim. A failed read is a definite refusal before chat submission. */
export async function verifyConnectorGroup(
  bot: Bot,
  offer: ConnectorOffer,
  group: ConnectorGroup
): Promise<boolean> {
  try {
    const { bots, connectorStatus } = await callBotRpc<{ bots: Bot[]; connectorStatus?: string }>(
      bot,
      'bots.list'
    )
    const current = bots.find((entry) => entry.id === bot.id)
    if (!current) {
      return false
    }
    const fresh = { ...current, hostId: bot.hostId }
    const ids = group.requiredConnectorIds
    const [slack, linear, github, google, mcp] = await Promise.all([
      ids.includes('slack') ? refreshBotSlack(fresh) : null,
      ids.includes('linear') ? refreshBotLinear(bot.hostId) : null,
      ids.includes('github') ? refreshBotGitHub(bot.hostId) : null,
      ids.includes('google') ? refreshGoogle(botTarget(bot), { check: true }) : null,
      offer.serverId ? mcpConnected(fresh, group.sessionId, offer.serverId) : false
    ])
    const apple: Partial<Record<AppleSource, boolean>> = {}
    for (const source of ids.filter(isAppleSource)) {
      apple[source] = appleReady(await readAppleAccess(fresh, source))
    }
    return (
      readyCount(fresh, offer, group, {
        apple,
        cloud: connectorStatus,
        slack,
        linear,
        github,
        google,
        mcp
      }) === ids.length
    )
  } catch {
    return false
  }
}
