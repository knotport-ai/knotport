import type { BotConnectorPermissionMode } from '../../shared/context-adapters/types'
import type { HubClientGroupView, HubClientView } from '../../shared/mcp-hub/hub-client-views'
import { EXTERNAL_CLIENT_DEFAULT_MODES } from '../../shared/mcp-hub/hub-defaults'
import {
  hubToolGroupName,
  widensHubAccess,
  type HubToolGroup
} from '../../shared/mcp-hub/hub-tool-groups'
import { getRepeatedStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { hubGroupFlag } from './mcp-hub-groups'
import { ownerConfirmsWidening } from './mcp-owner-confirm'

/** The words a person types for each mode. */
const MODES: Readonly<Record<string, BotConnectorPermissionMode>> = {
  off: 'off',
  read: 'read',
  ask: 'ask_on_write',
  auto: 'auto_write'
}

const MODE_WORDS: Readonly<Record<BotConnectorPermissionMode, string>> = {
  off: 'off',
  read: 'read',
  ask_on_write: 'ask',
  auto_write: 'auto'
}

function groupLine({
  group,
  mode,
  isDefault,
  own,
  allowedRepos,
  accounts
}: HubClientGroupView): string {
  const limits = [...(allowedRepos ?? []), ...(accounts ?? [])]
  const state =
    own && !own.managed
      ? `left to its own "${own.to.name}"`
      : `${MODE_WORDS[mode]}${isDefault ? ' (default)' : ''}${limits.length > 0 ? `: ${limits.join(', ')}` : ''}`
  return `  ${group}\t${state}`
}

function clientText(client: HubClientView): string {
  const seen = client.lastSeenAt === null ? 'never' : new Date(client.lastSeenAt).toISOString()
  return [
    `${client.label}\t${client.id}\t${client.transport}\tlast used ${seen}`,
    ...client.groups.map(groupLine)
  ].join('\n')
}

function modeFlag(value: string): BotConnectorPermissionMode {
  const mode = Object.hasOwn(MODES, value) ? MODES[value] : undefined
  if (!mode) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Unknown access "${value}". Choose from: ${Object.keys(MODES).join(', ')}.`
    )
  }
  return mode
}

const appleQuestion = (named: string, group: HubToolGroup): string =>
  `Let ${named} use ${hubToolGroupName(group)} on this Mac?`

const setManaged =
  (managed: boolean): CommandHandler =>
  async ({ client, flags, json }) => {
    const group = hubGroupFlag(getRequiredStringFlag(flags, 'group'))
    const named = getRequiredStringFlag(flags, 'client')
    // Serving a group gives it its starting access, which for Apple's is more than off.
    if (
      managed &&
      widensHubAccess(group, EXTERNAL_CLIENT_DEFAULT_MODES[group]) &&
      !(await ownerConfirmsWidening(flags, json, appleQuestion(named, group)))
    ) {
      return
    }
    const response = await client.call<HubClientView>('mcpHub.clients.setManaged', {
      client: named,
      group,
      managed
    })
    printResult(response, json, (view) => {
      const own = view.groups.find((entry) => entry.group === group)?.own?.to.name
      return managed
        ? `Knotport now serves ${hubToolGroupName(group)} to ${view.label}. It will see two sets of tools for it unless you turn its own "${own}" off yourself.`
        : `${hubToolGroupName(group)} is left to ${view.label}'s own "${own}".`
    })
  }

export const MCP_CLIENTS_HANDLERS: Record<string, CommandHandler> = {
  'mcp clients': async ({ client, json }) => {
    const response = await client.call<{ clients: HubClientView[] }>('mcpHub.clients.list', {})
    printResult(response, json, ({ clients }) =>
      clients.length > 0
        ? clients.map(clientText).join('\n\n')
        : 'No agent is attached. Run knotport mcp attach <agent>.'
    )
  },
  'mcp grant': async ({ client, flags, json }) => {
    const group = hubGroupFlag(getRequiredStringFlag(flags, 'group'))
    const mode = modeFlag(getRequiredStringFlag(flags, 'access'))
    const named = getRequiredStringFlag(flags, 'client')
    const allowedRepos = getRepeatedStringFlag(flags, 'repo')
    const accounts = getRepeatedStringFlag(flags, 'account')
    const widens = widensHubAccess(group, mode)
    const question =
      mode === 'auto_write'
        ? `Let ${named} change ${hubToolGroupName(group)} without asking you each time?`
        : appleQuestion(named, group)
    if (widens && !(await ownerConfirmsWidening(flags, json, question))) {
      return
    }
    const response = await client.call<HubClientView>('mcpHub.clients.setGrant', {
      client: named,
      group,
      mode,
      ...(allowedRepos.length > 0 ? { allowedRepos } : {}),
      ...(accounts.length > 0 ? { accounts } : {}),
      ...(widens ? { confirmed: true } : {})
    })
    printResult(response, json, clientText)
  },
  'mcp manage': setManaged(true),
  'mcp yield': setManaged(false)
}
