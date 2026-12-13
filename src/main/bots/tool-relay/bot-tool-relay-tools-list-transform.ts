// Pure JSON-RPC payload transform for BotToolRelay `tools/list` responses: verifies MCP schema pins
// and optionally normalizes array schemas for Antigravity / Gemini compatibility.
import {
  normalizeMcpToolsListMessageAsync,
  takeMatchedResponseIds
} from '../../../shared/mcp-servers/mcp-tools-list-jsonrpc'
import { guardMcpToolsListJsonRpcMessage } from '../../mcp-servers/mcp-schema-pin-guard'
import type { McpSchemaPinStore } from '../../security/mcp-schema-pin-store'
import { mayContainArrayType } from './bot-tool-relay-normalize-budget'

export type McpRelayPinContext = {
  serverId: string
  folder?: string
  store?: McpSchemaPinStore
}

export async function transformToolsListJsonPayload(
  raw: Buffer,
  ids: ReadonlySet<string | number>,
  normalizeArrayItems: boolean,
  pinContext: McpRelayPinContext | undefined,
  signal: AbortSignal
): Promise<Buffer> {
  if (!pinContext && (!normalizeArrayItems || !mayContainArrayType(raw))) {
    return raw
  }
  try {
    const parsed: unknown = JSON.parse(raw.toString('utf8'))
    let current = parsed
    if (pinContext) {
      current = guardMcpToolsListJsonRpcMessage(
        pinContext.serverId,
        current,
        ids,
        pinContext
      ).message
    }
    if (normalizeArrayItems && mayContainArrayType(raw)) {
      current = await normalizeMcpToolsListMessageAsync(current, ids, signal)
    }
    return current === parsed ? raw : Buffer.from(JSON.stringify(current), 'utf8')
  } catch {
    return raw
  }
}

export async function transformToolsListSseEvent(
  rawEvent: Buffer,
  remainingIds: Set<string | number>,
  normalizeArrayItems: boolean,
  pinContext: McpRelayPinContext | undefined,
  signal: AbortSignal,
  stripLeadingBom: boolean
): Promise<Buffer> {
  if (remainingIds.size === 0) {
    return rawEvent
  }
  const rawText = rawEvent.toString('utf8')
  const hadBom = stripLeadingBom && rawText.startsWith('\uFEFF')
  const text = hadBom ? rawText.slice(1) : rawText
  const separator = /(\r\n|\r|\n){2}$/.exec(text)?.[0] ?? ''
  const lineEnding = separator.startsWith('\r\n')
    ? '\r\n'
    : separator.startsWith('\r')
      ? '\r'
      : '\n'
  const dataLines: string[] = []
  const otherLines: string[] = []
  for (const line of (separator ? text.slice(0, -separator.length) : text).split(/\r\n|\r|\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(line[5] === ' ' ? 6 : 5))
    } else {
      otherLines.push(line)
    }
  }
  if (dataLines.length === 0) {
    return rawEvent
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(dataLines.join('\n'))
  } catch {
    return rawEvent
  }
  const matched = takeMatchedResponseIds(parsed, remainingIds)
  if (matched.size === 0) {
    return rawEvent
  }
  let current = parsed
  if (pinContext) {
    current = guardMcpToolsListJsonRpcMessage(
      pinContext.serverId,
      current,
      matched,
      pinContext
    ).message
  }
  if (normalizeArrayItems && mayContainArrayType(rawEvent)) {
    current = await normalizeMcpToolsListMessageAsync(current, matched, signal)
  }
  return current === parsed
    ? rawEvent
    : Buffer.from(
        `${hadBom ? '\uFEFF' : ''}${[...otherLines, `data: ${JSON.stringify(current)}`].join(lineEnding)}${separator}`,
        'utf8'
      )
}
