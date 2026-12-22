// Knotport's entries in an agent's own MCP file, edited as text so every other byte stays as written.
// Grok's TOML holds them in one marker block per Knotport; the other agents' JSON can't carry a marker,
// so an entry there is Knotport's only while it still holds exactly what Knotport wrote (the ledger's copy).
import { isDeepStrictEqual } from 'node:util'
import {
  agentMcpConfigEntry,
  hasKnotportBridgeCommand,
  isKnotportOwnedAgentMcpServer
} from '../../../shared/mcp/agent-mcp-config-entry'
import {
  findManagedTomlBlocks,
  stripManagedTomlRegions,
  type ManagedTomlMarkers
} from '../../agent-hooks/installation/configuration/managed-toml-ownership'
import { escapeTomlBasicString } from '../../codex/configuration/toml/config-toml-syntax'
import {
  agentMcpServerBlocks,
  type AgentMcpServerBlock,
  type McpConfigAgent
} from '../agent-configs/agent-mcp-config-locations'
import { parseAgentMcpConfigText, valueAtKeyPath } from '../agent-configs/agent-mcp-config-read'
import { insertJsonProperties } from '../agent-configs/json-property-insertion'
import {
  removeEmptyJsonObjectProperty,
  removeJsonProperties
} from '../agent-configs/json-property-removal'
import {
  mcpHostServerNameOfEntry,
  type McpAgentFileEntry,
  type McpAgentFileUrlEntry
} from './mcp-agent-file-entry'

export type McpAgentFileFormat = 'toml' | 'json'

export type McpAgentFileEdit = {
  agent: McpConfigAgent
  format: McpAgentFileFormat
  markers: ManagedTomlMarkers
}

/** The servers' table in the agent's file, whose place can depend on what the file already holds. */
function serversTable(
  edit: Pick<McpAgentFileEdit, 'agent' | 'format'>,
  parsed: Record<string, unknown> | null
): AgentMcpServerBlock {
  const location = { agent: edit.agent, path: '', format: edit.format, scope: 'user' as const }
  const [table] = agentMcpServerBlocks(location, parsed ?? {}, () => true)
  if (!table) {
    throw new Error(`${edit.agent} keeps no MCP servers in a file`)
  }
  return table
}

/** The key path of the file's servers. */
export const mcpAgentFileServersPath = (edit: McpAgentFileEdit, text: string): string[] =>
  serversTable(edit, parseAgentMcpConfigText(text, edit.format)).path

/** How the entry is spelled in the agent's file. */
export function mcpAgentFileValue(
  agent: McpConfigAgent,
  entry: McpAgentFileEntry | McpAgentFileUrlEntry
): Record<string, unknown> {
  if ('url' in entry) {
    switch (agent) {
      case 'codex':
        return { url: entry.url, http_headers: entry.headers }
      case 'gemini':
        return { httpUrl: entry.url, headers: entry.headers }
      case 'opencode':
        return { type: 'remote', ...entry }
      case 'copilot':
        return { type: 'http', ...entry, tools: ['*'] }
      case 'claude':
      case 'droid':
        return { type: 'http', ...entry }
      case 'antigravity':
        return { serverUrl: entry.url, headers: entry.headers }
      case 'amp':
      case 'cursor':
      case 'grok':
      case 'pi':
        return { ...entry }
    }
  }
  switch (agent) {
    case 'opencode':
      return { type: 'local', command: [entry.command, ...entry.args], environment: entry.env }
    case 'copilot':
      return { type: 'local', ...entry, tools: ['*'] }
    case 'claude':
    case 'droid':
      return { type: 'stdio', ...entry }
    case 'amp':
    case 'antigravity':
    case 'codex':
    case 'cursor':
    case 'gemini':
    case 'grok':
    case 'pi':
      return { ...entry }
  }
}

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The file's servers as written, by name. */
export function mcpAgentFileServers(
  edit: Pick<McpAgentFileEdit, 'agent' | 'format'>,
  text: string
): Record<string, unknown> {
  const parsed = parseAgentMcpConfigText(text, edit.format)
  const servers = valueAtKeyPath(parsed, serversTable(edit, parsed).path)
  return isTable(servers) ? servers : {}
}

/** The file's server names; null when the text doesn't parse as its format. */
export function mcpAgentFileServerNames(edit: McpAgentFileEdit, text: string): Set<string> | null {
  return parseAgentMcpConfigText(text, edit.format)
    ? new Set(Object.keys(mcpAgentFileServers(edit, text)))
    : null
}

/** The file's names that hold another Knotport's bridge entry (one pinned to another data folder). */
export function otherKnotportsServerNames(
  edit: McpAgentFileEdit,
  text: string,
  userDataPath: string
): Set<string> {
  const dialect = edit.format === 'toml' ? 'grok-toml' : 'mcp-json'
  return new Set(
    Object.entries(mcpAgentFileServers(edit, text)).flatMap(([name, raw]) => {
      const entry = agentMcpConfigEntry(name, raw, dialect)
      const server = entry?.server
      return server &&
        isKnotportOwnedAgentMcpServer(server) &&
        !('url' in server) &&
        server.env?.KNOTPORT_USER_DATA_PATH !== userDataPath
        ? [name]
        : []
    })
  )
}

/** Whether a JSON entry is identifiable as one this Knotport wrote (for crash recovery without a ledger). */
function isUnrecordedOwnJsonEntry(name: string, raw: unknown, userDataPath: string): boolean {
  const entry = agentMcpConfigEntry(name, raw, 'mcp-json')
  const server = entry?.server
  return Boolean(
    server &&
    hasKnotportBridgeCommand(server) &&
    !('url' in server) &&
    mcpHostServerNameOfEntry(name, server.env, userDataPath) !== null
  )
}

/** Whether a JSON file holds any entry identifiable as this Knotport's (when no ledger record exists). */
export function hasOwnJsonEntries(
  edit: McpAgentFileEdit,
  text: string,
  userDataPath: string
): boolean {
  return (
    edit.format === 'json' &&
    Object.entries(mcpAgentFileServers(edit, text)).some(([name, value]) =>
      isUnrecordedOwnJsonEntry(name, value, userDataPath)
    )
  )
}

/**
 * `text` without this Knotport's entries: its marker block in TOML; in JSON each entry that still holds
 * what the ledger says Knotport wrote (`owned`) or what it would write now (`recognized`), or when no
 * ledger exists (`unrecordedUserDataPath`) entries identifiable as this Knotport's, then the servers'
 * table when Knotport added it (`addedTable`) and nothing else, not even a comment, is left in it.
 */
export function withoutKnotportEntries(
  edit: McpAgentFileEdit,
  text: string,
  owned: Readonly<Record<string, unknown>>,
  recognized: ReadonlyMap<string, unknown>,
  addedTable: boolean,
  unrecordedUserDataPath?: string
): string {
  if (edit.format === 'toml') {
    const blocks = findManagedTomlBlocks(text, edit.markers).filter((block) => block.terminated)
    return stripManagedTomlRegions(text, blocks).text
  }
  const { path } = serversTable(edit, parseAgentMcpConfigText(text, 'json'))
  const ours = Object.entries(mcpAgentFileServers(edit, text))
    .filter(
      ([name, value]) =>
        (Object.hasOwn(owned, name) && isDeepStrictEqual(value, owned[name])) ||
        (recognized.has(name) && isDeepStrictEqual(value, recognized.get(name))) ||
        (unrecordedUserDataPath !== undefined &&
          isUnrecordedOwnJsonEntry(name, value, unrecordedUserDataPath))
    )
    .map(([name]) => name)
  const next = removeJsonProperties(text, path, ours)
  return addedTable ? removeEmptyJsonObjectProperty(next, path) : next
}

const tomlString = (value: string): string => `"${escapeTomlBasicString(value)}"`

function tomlValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(tomlValue).join(', ')}]`
  }
  return isTable(value)
    ? `{ ${Object.entries(value)
        .map(([key, item]) => `${key} = ${tomlValue(item)}`)
        .join(', ')} }`
    : tomlString(String(value))
}

function tomlTable(name: string, value: Record<string, unknown>, eol: string): string {
  return [
    `[mcp_servers.${name}]`,
    ...Object.entries(value).map(([key, item]) => `${key} = ${tomlValue(item)}`)
  ].join(eol)
}

/**
 * `base` (null: no file) with `entries` added, by name; entry names are TOML bare keys. Null when the
 * JSON has no object to add them to.
 */
export function withKnotportEntries(
  edit: McpAgentFileEdit,
  base: string | null,
  entries: ReadonlyMap<string, McpAgentFileEntry | McpAgentFileUrlEntry>
): string | null {
  const values = [...entries].map(
    ([name, entry]) => [name, mcpAgentFileValue(edit.agent, entry)] as const
  )
  if (edit.format === 'toml') {
    const text = base ?? ''
    const eol = text.includes('\r\n') ? '\r\n' : '\n'
    const tables = values.map(([name, value]) => tomlTable(name, value, eol))
    const block = [edit.markers.startMarker, tables.join(eol + eol), edit.markers.endMarker].join(
      eol
    )
    const lead = text === '' ? '' : text.endsWith('\n') ? eol : eol + eol
    return `${text}${lead}${block}${eol}`
  }
  const { path } = serversTable(edit, base === null ? null : parseAgentMcpConfigText(base, 'json'))
  if (base !== null && hasMcpServersTable(edit, base)) {
    return insertJsonProperties(base, path, values)
  }
  // A missing table is always a top-level key: only a file that has the nested one is read there.
  const table = [[path[0] ?? '', Object.fromEntries(values)]] as const
  return base === null
    ? `${JSON.stringify(Object.fromEntries(table), null, 2)}\n`
    : insertJsonProperties(base, [], table)
}

/** Whether the file already has a servers' table (Knotport's TOML block never adds one). */
export function hasMcpServersTable(edit: McpAgentFileEdit, text: string): boolean {
  const parsed = parseAgentMcpConfigText(text, edit.format)
  return (
    edit.format === 'toml' ||
    (parsed !== null && valueAtKeyPath(parsed, serversTable(edit, parsed).path) !== undefined)
  )
}

/** Nothing of the user's is in it, not even a comment: the file Knotport made can go. */
export function isEmptyMcpAgentFile(edit: McpAgentFileEdit, text: string): boolean {
  return edit.format === 'toml' ? text.trim() === '' : /^\s*\{\s*\}\s*$/.test(text)
}
