// The agent's own MCP file: which one, edited only while it holds what the edit was made from, and
// Claude's under Claude's own lock.
import { access } from 'node:fs/promises'
import { agentPermissionSettingsSourceName } from '../../shared/agent-launch/permissions/agent-permission-settings-source'
import type { HubDetachAnswer } from '../../shared/mcp-hub/hub-client-views'
import { withClaudeGlobalConfigLock } from '../claude/configuration/claude-global-config-lock'
import { readAgentConfigText } from '../mcp-servers/agent-configs/agent-config-file-write'
import { publishAgentConfig } from '../mcp-servers/agent-configs/agent-config-publish'
import {
  agentMcpConfigLocations,
  agentMcpProjectConfigLocations,
  type AgentMcpConfigContext,
  type AgentMcpConfigLocation,
  type McpConfigAgent
} from '../mcp-servers/agent-configs/agent-mcp-config-locations'
import {
  mcpAgentFileHeldPath,
  mcpAgentFileMarkers
} from '../mcp-servers/agent-files/mcp-agent-file-entry'
import type { McpAgentFileEdit } from '../mcp-servers/agent-files/mcp-agent-file-text'
import type { ExternalClient } from './external-client-store'
import { mcpConfigAgent } from './hub-collision-scan'
import { hubEntryState, withoutHubEntry, type HubEntryState } from './hub-config-entry'

/** Whose files these are: this computer's agents', and the Knotport whose entry goes in. */
export type HubFiles = { context: AgentMcpConfigContext; userDataPath: string }

/** A file that changes under every attempt is left to whoever is changing it. */
const ATTEMPTS = 3
/** Nothing was changed, said in words the owner can act on. */
export class HubAttachRefusal extends Error {}

export const hubFileEdit = (
  location: AgentMcpConfigLocation,
  userDataPath: string
): McpAgentFileEdit => ({
  agent: location.agent,
  format: location.format,
  markers: mcpAgentFileMarkers(userDataPath, 'HUB')
})

export async function hubConfigLocation(
  { agent, projectPath }: { agent: McpConfigAgent; projectPath?: string },
  context: AgentMcpConfigContext
): Promise<AgentMcpConfigLocation> {
  const all = projectPath
    ? agentMcpProjectConfigLocations(agent, projectPath)
    : await agentMcpConfigLocations(agent, context)
  for (const location of all) {
    if (
      await access(location.path).then(
        () => true,
        () => false
      )
    ) {
      return location
    }
  }
  if (!all[0]) {
    throw new HubAttachRefusal(
      `${agentPermissionSettingsSourceName(agent)} has no MCP file for one project. Attach it for all of yours instead.`
    )
  }
  return all[0]
}

/** One edit of the file, tried again when it changed meanwhile. */
export async function editHubFile(
  location: Pick<AgentMcpConfigLocation, 'agent' | 'path' | 'scope'>,
  userDataPath: string,
  edit: (current: string | null) => string | null
): Promise<void> {
  const run = async (): Promise<void> => {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const current = await readAgentConfigText(location.path)
      const next = edit(current)
      const removal = {
        held: mcpAgentFileHeldPath(location.path, userDataPath),
        emptyText: location.path.endsWith('.toml') ? '' : '{}\n'
      }
      if (next === current || (await publishAgentConfig(location.path, next, current, removal))) {
        return
      }
    }
    throw new HubAttachRefusal(`${location.path} kept changing. Nothing was changed; try again.`)
  }
  const outcome =
    location.agent === 'claude' && location.scope === 'user'
      ? await withClaudeGlobalConfigLock(location.path, run)
      : await run()
  if (outcome === 'locked') {
    throw new HubAttachRefusal(
      `Claude Code is changing ${location.path}. Nothing was changed; try again.`
    )
  }
}

/** Where the client's entry was written; null when it has none. */
async function entryLocation(
  client: ExternalClient,
  context: AgentMcpConfigContext
): Promise<(AgentMcpConfigLocation & { entryName: string }) | null> {
  const agent = mcpConfigAgent(client.agent)
  const { configPath: path, entryName } = client
  if (!agent || !path || !entryName) {
    return null
  }
  const user = await agentMcpConfigLocations(agent, context)
  return {
    agent,
    path,
    entryName,
    format: path.endsWith('.toml') ? 'toml' : 'json',
    scope: user.some((location) => location.path === path) ? 'user' : 'project'
  }
}

/** Takes the client's entry back out. With `force`, one the owner edited goes too. */
export async function removeHubEntry(
  client: ExternalClient,
  { context, userDataPath }: HubFiles,
  force: boolean
): Promise<HubDetachAnswer['entry']> {
  const location = await entryLocation(client, context)
  if (!location) {
    return 'absent'
  }
  const edit = hubFileEdit(location, userDataPath)
  const { entryName } = location
  const outcome: { entry: HubDetachAnswer['entry'] } = { entry: 'absent' }
  await editHubFile(location, userDataPath, (text) => {
    const state = hubEntryState(edit, text, entryName, client.entryProof)
    if (text === null || state === 'absent') {
      outcome.entry = 'absent'
      return text
    }
    if (state === 'unreadable' || (state === 'edited' && !force)) {
      outcome.entry = state
      return text
    }
    const next = withoutHubEntry(edit, text, entryName, client.entryProof)
    outcome.entry = next === undefined ? 'edited' : 'removed'
    return next === undefined ? text : next
  })
  return outcome.entry
}

export async function currentHubEntryState(
  client: ExternalClient,
  { context, userDataPath }: HubFiles
): Promise<HubEntryState> {
  const location = await entryLocation(client, context)
  if (!location) {
    return 'absent'
  }
  const text = await readAgentConfigText(location.path, { recoverHeld: false })
  return hubEntryState(
    hubFileEdit(location, userDataPath),
    text,
    location.entryName,
    client.entryProof
  )
}
