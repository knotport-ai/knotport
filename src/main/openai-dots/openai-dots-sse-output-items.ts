// Translation of OpenAI Responses output_item.added/done SSE events into stream events.
import type { OpenAiDotsStreamEvent } from './openai-dots-sse-events'

const TOOL_OUTPUT_ITEM_TYPES = new Set([
  'mcp_call',
  'function_call',
  'web_search_call',
  'file_search_call',
  'code_interpreter_call',
  'computer_call',
  'image_generation_call'
])

const BUILTIN_TOOL_NAMES: Record<string, string> = {
  web_search_call: 'web_search',
  file_search_call: 'file_search',
  code_interpreter_call: 'code_interpreter',
  computer_call: 'computer_call'
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

export function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function toolNameForOutputItem(item: Record<string, unknown>): string {
  const type = nonEmptyString(item.type) ?? 'tool'
  if (type === 'mcp_call') {
    const server = nonEmptyString(item.server_label)
    const name = nonEmptyString(item.name) ?? 'call'
    return server ? `mcp__${server}__${name}` : `mcp__${name}`
  }
  if (type === 'function_call') {
    return nonEmptyString(item.name) ?? 'function_call'
  }
  return BUILTIN_TOOL_NAMES[type] ?? nonEmptyString(item.name) ?? type
}

function toolInputForOutputItem(item: Record<string, unknown>): unknown {
  if (typeof item.arguments === 'string') {
    return safeJsonParse(item.arguments)
  }
  if (item.arguments !== undefined) {
    return item.arguments
  }
  if (item.action !== undefined) {
    return item.action
  }
  if (item.queries !== undefined) {
    return { queries: item.queries }
  }
  return typeof item.code === 'string' ? { code: item.code } : null
}

function toolOutputForOutputItem(item: Record<string, unknown>): string | undefined {
  if (typeof item.output === 'string') {
    return item.output
  }
  if (item.output !== undefined) {
    return JSON.stringify(item.output)
  }
  if (typeof item.error === 'string') {
    return item.error
  }
  if (item.error !== undefined) {
    return JSON.stringify(item.error)
  }
  return Array.isArray(item.results) ? JSON.stringify(item.results) : undefined
}

export function translateOutputItemEvent(
  type: 'response.output_item.added' | 'response.output_item.done',
  payload: Record<string, unknown>
): OpenAiDotsStreamEvent[] {
  const item = asRecord(payload.item)
  const itemType = item ? nonEmptyString(item.type) : undefined
  if (!item || !itemType) {
    return []
  }
  if (itemType === 'mcp_approval_request' || itemType === 'approval_request') {
    const approvalRequestId = nonEmptyString(item.id) ?? nonEmptyString(payload.item_id)
    if (!approvalRequestId) {
      return []
    }
    const serverLabel = nonEmptyString(item.server_label)
    const rawName = nonEmptyString(item.name) ?? 'tool'
    const toolName = serverLabel ? `mcp__${serverLabel}__${rawName}` : rawName
    const argumentsText =
      typeof item.arguments === 'string'
        ? item.arguments
        : item.arguments !== undefined
          ? JSON.stringify(item.arguments, null, 2)
          : undefined
    return [
      {
        type: 'approval.requested',
        approvalRequestId,
        toolName,
        ...(serverLabel ? { serverLabel } : {}),
        ...(argumentsText !== undefined ? { argumentsText } : {}),
        detail: argumentsText?.trim() || null
      }
    ]
  }
  if (TOOL_OUTPUT_ITEM_TYPES.has(itemType)) {
    const callId =
      nonEmptyString(item.call_id) ??
      nonEmptyString(item.id) ??
      nonEmptyString(payload.item_id) ??
      `${itemType}:${Date.now()}`
    const toolName = toolNameForOutputItem(item)
    const serverLabel = nonEmptyString(item.server_label)
    const input = toolInputForOutputItem(item)
    if (type === 'response.output_item.added') {
      return [
        { type: 'tool.started', callId, toolName, input, ...(serverLabel ? { serverLabel } : {}) }
      ]
    }
    const isError = nonEmptyString(item.status) === 'failed' || Boolean(item.error)
    const output = toolOutputForOutputItem(item)
    return [
      {
        type: 'tool.completed',
        callId,
        toolName,
        input,
        ...(output !== undefined ? { output } : {}),
        isError,
        ...(serverLabel ? { serverLabel } : {})
      }
    ]
  }
  if (
    type === 'response.output_item.done' &&
    itemType === 'message' &&
    Array.isArray(item.content)
  ) {
    const itemId = nonEmptyString(item.id) ?? 'assistant-text'
    const text = item.content
      .map((block) => {
        const part = asRecord(block)
        return part &&
          (part.type === 'output_text' || part.type === 'text') &&
          typeof part.text === 'string'
          ? part.text
          : ''
      })
      .join('')
    return text ? [{ type: 'text.done', itemId, text }] : []
  }
  return []
}
