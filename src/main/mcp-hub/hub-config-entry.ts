// The hub's one entry in an agent's own MCP file, as text in and text out. It comes back out only
// while it still holds exactly what Knotport wrote, and every other byte stays as it was.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  findManagedTomlBlocks,
  stripManagedTomlRegions
} from '../agent-hooks/installation/configuration/managed-toml-ownership'
import { parseAgentMcpConfigText } from '../mcp-servers/agent-configs/agent-mcp-config-read'
import {
  removeEmptyJsonObjectProperty,
  removeJsonProperties
} from '../mcp-servers/agent-configs/json-property-removal'
import { removeTomlMcpServers } from '../mcp-servers/agent-configs/toml-mcp-server-removal'
import type {
  McpAgentFileEntry,
  McpAgentFileUrlEntry
} from '../mcp-servers/agent-files/mcp-agent-file-entry'
import {
  hasMcpServersTable,
  isEmptyMcpAgentFile,
  mcpAgentFileServers,
  mcpAgentFileServersPath,
  withKnotportEntries,
  type McpAgentFileEdit
} from '../mcp-servers/agent-files/mcp-agent-file-text'
import { canonicalizeJson } from '../security/mcp-schema-pin-store'

/** What takes the entry back out exactly. It holds a hash of the entry and nothing of the file: the
 *  entry carries the client's token, and the file can carry the user's own. */
export const HubEntryProofSchema = lazyZodSchema(() =>
  z.object({
    hash: z.string(),
    /** The file had no servers' table before the entry. */
    addedTable: z.boolean(),
    /** What stood in the file's place when it held nothing: null for no file, else its blank text. */
    empty: z.string().nullable().optional(),
    /** The blank end of a TOML file, which its marker block replaces. */
    tail: z.string().optional()
  })
)
export type HubEntryProof = z.infer<typeof HubEntryProofSchema>

export type HubConfigEntry = McpAgentFileEntry | McpAgentFileUrlEntry

const hashOf = (value: unknown): string =>
  createHash('sha256')
    .update(JSON.stringify(canonicalizeJson(value)))
    .digest('hex')

const splitBom = (text: string): [bom: string, body: string] =>
  text.startsWith('\uFEFF') ? ['\uFEFF', text.slice(1)] : ['', text]

const blankEnd = (text: string): string => text.slice(text.trimEnd().length)

/** Whether the file still reads the same but for the entry `name`. */
function differsOnlyBy(
  edit: McpAgentFileEdit,
  withEntry: string,
  without: string,
  name: string
): boolean {
  const parsed = parseAgentMcpConfigText(without, edit.format)
  const kept = Object.entries(mcpAgentFileServers(edit, withEntry)).filter(([key]) => key !== name)
  const rest = (text: string): unknown => {
    const root = structuredClone(parseAgentMcpConfigText(text, edit.format))
    const [top = ''] = mcpAgentFileServersPath(edit, text)
    if (root) {
      Reflect.deleteProperty(root, top)
    }
    return root
  }
  return (
    parsed !== null &&
    isDeepStrictEqual(Object.fromEntries(kept), { ...mcpAgentFileServers(edit, without) }) &&
    isDeepStrictEqual(rest(withEntry), rest(without))
  )
}

/** `current` (null: no file) with the entry added; null when it doesn't parse or can't hold it. */
export function withHubEntry(
  edit: McpAgentFileEdit,
  current: string | null,
  name: string,
  entry: HubConfigEntry
): { text: string; proof: HubEntryProof } | null {
  const [bom, body] = splitBom(current ?? '')
  const blankJson = edit.format === 'json' && body.trim() === ''
  if (!blankJson && parseAgentMcpConfigText(body, edit.format) === null) {
    return null
  }
  const base = blankJson ? null : body
  const next = withKnotportEntries(edit, base, new Map([[name, entry]]))
  const value = next === null ? undefined : mcpAgentFileServers(edit, next)[name]
  if (next === null || value === undefined || !differsOnlyBy(edit, next, base ?? '{}', name)) {
    return null
  }
  return {
    text: bom + next,
    proof: {
      hash: hashOf(value),
      addedTable: base === null || !hasMcpServersTable(edit, base),
      ...(current === null || blankJson ? { empty: current } : {}),
      ...(edit.format === 'toml' ? { tail: blankEnd(body) } : {})
    }
  }
}

export type HubEntryState = 'absent' | 'own' | 'edited' | 'unreadable'

export function hubEntryState(
  edit: McpAgentFileEdit,
  text: string | null,
  name: string,
  proof: HubEntryProof | null
): HubEntryState {
  if (text === null || text.trim() === '') {
    return 'absent'
  }
  if (parseAgentMcpConfigText(text, edit.format) === null) {
    return 'unreadable'
  }
  const value = mcpAgentFileServers(edit, text)[name]
  return value === undefined ? 'absent' : proof?.hash === hashOf(value) ? 'own' : 'edited'
}

function cutToml(edit: McpAgentFileEdit, body: string, name: string, tail = ''): string | null {
  const blocks = findManagedTomlBlocks(body, edit.markers).filter((block) => block.terminated)
  const last = blocks.at(-1)
  const cut = stripManagedTomlRegions(body, blocks).text
  if (last && differsOnlyBy(edit, body, cut, name)) {
    return body.slice(last.endOffset).trim() === '' ? cut.trimEnd() + tail : cut
  }
  // Its markers are gone, or something of the user's stands between them.
  return removeTomlMcpServers(body, 'mcp_servers', new Set([name]))
}

/** The file without the entry (null: the file Knotport made goes); undefined when it can't be cut out. */
export function withoutHubEntry(
  edit: McpAgentFileEdit,
  text: string,
  name: string,
  proof: HubEntryProof | null
): string | null | undefined {
  const [bom, body] = splitBom(text)
  const path = mcpAgentFileServersPath(edit, body)
  const cutJson = (): string => {
    const next = removeJsonProperties(body, path, [name])
    return proof?.addedTable ? removeEmptyJsonObjectProperty(next, path) : next
  }
  const next = edit.format === 'toml' ? cutToml(edit, body, name, proof?.tail) : cutJson()
  if (next === null || !differsOnlyBy(edit, body, next, name)) {
    return undefined
  }
  return proof?.empty !== undefined && isEmptyMcpAgentFile(edit, next) ? proof.empty : bom + next
}
