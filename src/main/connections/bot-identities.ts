// The sign-ins that belong to one bot: its own apps in Slack, Linear and GitHub, and the servers it
// signed in to itself. Read from what this host already holds, so the page waits on no service.
import { botLinearWorkspaces, botSlackApps, type Bot } from '../../shared/bot-types'
import type { BotOwnTool } from '../../shared/bot-tools'
import { isBotAppTool } from '../../shared/bots/bot-connector-entries'
import { BOT_MCP_APPS } from '../../shared/bots/bot-mcp-apps'
import { botToolTitle } from '../../shared/bots/bot-tool-labels'
import type { BotIdentity } from '../../shared/connections/connection-views'
import { COMPOSIO_SESSION_MCP_URL } from '../../shared/composio/composio-apps'

type IdentityBot = Pick<Bot, 'slack' | 'slackApps' | 'linear' | 'linearWorkspaces' | 'github'>

const toolStatus = (tool: BotOwnTool): BotIdentity['status'] =>
  tool.keyMissing || (tool.signIn && tool.signIn.state !== 'signed-in')
    ? 'needs_sign_in'
    : 'connected'

export function botIdentities(bot: IdentityBot, tools: readonly BotOwnTool[]): BotIdentity[] {
  const identities: BotIdentity[] = [
    ...botSlackApps(bot).map(({ teamId }): BotIdentity => ({
      key: `slack:${teamId}`,
      kind: 'slack',
      app: 'Slack',
      status: 'connected'
    })),
    ...botLinearWorkspaces(bot).map(({ workspaceId, workspaceName }): BotIdentity => ({
      key: `linear:${workspaceId}`,
      kind: 'linear',
      app: 'Linear',
      ...(workspaceName ? { label: workspaceName } : {}),
      status: 'connected'
    }))
  ]
  if (bot.github) {
    identities.push({ key: 'github', kind: 'github', app: 'GitHub', status: 'connected' })
  }
  for (const tool of tools) {
    if (COMPOSIO_SESSION_MCP_URL.test(tool.detail)) {
      identities.push({ key: 'composio', kind: 'composio', app: 'Composio', status: 'connected' })
    } else if (isBotAppTool(tool) && !tool.remote) {
      // Knotport holds a key or a sign-in for it; a server without either is nobody's identity.
      identities.push({
        key: `app:${tool.name}`,
        kind: 'app',
        app: BOT_MCP_APPS.find((app) => app.id === tool.name)?.name ?? botToolTitle(tool.name),
        status: toolStatus(tool)
      })
    }
  }
  return identities
}
