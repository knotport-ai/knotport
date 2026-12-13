// Event types and payload translation for OpenAI Responses / Agents API SSE frames.
import {
  asRecord,
  nonEmptyString,
  safeJsonParse,
  translateOutputItemEvent
} from './openai-dots-sse-output-items'

export { asRecord, nonEmptyString, safeJsonParse }

export type OpenAiDotsUsage = {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
}

export type OpenAiDotsStreamEvent =
  | { type: 'response.started'; responseId: string; conversationId?: string }
  | {
      type: 'tool.started'
      callId: string
      toolName: string
      input: unknown
      serverLabel?: string
    }
  | {
      type: 'tool.completed'
      callId: string
      toolName: string
      input: unknown
      output?: string
      isError: boolean
      serverLabel?: string
    }
  | { type: 'text.delta'; itemId: string; delta: string }
  | { type: 'text.done'; itemId: string; text: string }
  | { type: 'reasoning.delta'; itemId: string; delta: string }
  | {
      type: 'approval.requested'
      approvalRequestId: string
      toolName: string
      serverLabel?: string
      argumentsText?: string
      detail: string | null
    }
  | {
      type: 'response.completed'
      responseId: string
      conversationId?: string
      outputText?: string
      usage?: OpenAiDotsUsage
    }
  | { type: 'response.incomplete'; responseId: string; reason?: string }
  | { type: 'response.failed'; responseId?: string; code?: string; message: string }
  | { type: 'error'; code?: string; message: string }

function extractConversationId(responseObj: Record<string, unknown> | null): string | undefined {
  if (!responseObj) {
    return undefined
  }
  return (
    nonEmptyString(responseObj.conversation) ??
    nonEmptyString(asRecord(responseObj.conversation)?.id)
  )
}

function extractUsage(raw: unknown): OpenAiDotsUsage | undefined {
  const obj = asRecord(raw)
  if (!obj) {
    return undefined
  }
  const inputTokens = typeof obj.input_tokens === 'number' ? obj.input_tokens : undefined
  const outputTokens = typeof obj.output_tokens === 'number' ? obj.output_tokens : undefined
  const totalTokens = typeof obj.total_tokens === 'number' ? obj.total_tokens : undefined
  return inputTokens !== undefined || outputTokens !== undefined || totalTokens !== undefined
    ? { inputTokens, outputTokens, totalTokens }
    : undefined
}

function extractResponseOutputText(responseObj: Record<string, unknown>): string | undefined {
  const direct = nonEmptyString(responseObj.output_text)
  if (direct) {
    return direct
  }
  if (!Array.isArray(responseObj.output)) {
    return undefined
  }
  const parts: string[] = []
  for (const item of responseObj.output) {
    const entry = asRecord(item)
    if (entry?.type !== 'message' || !Array.isArray(entry.content)) {
      continue
    }
    for (const block of entry.content) {
      const part = asRecord(block)
      if (
        (part?.type === 'output_text' || part?.type === 'text') &&
        typeof part.text === 'string'
      ) {
        parts.push(part.text)
      }
    }
  }
  return parts.length > 0 ? parts.join('') : undefined
}

/** Maps one parsed OpenAI Responses/Agents SSE payload into zero or more domain stream events. */
export function translateOpenAiSsePayload(
  eventName: string | undefined,
  rawPayload: unknown
): OpenAiDotsStreamEvent[] {
  const payload = asRecord(rawPayload)
  const type = payload ? (nonEmptyString(payload.type) ?? eventName) : undefined
  if (!payload || !type) {
    return []
  }
  if (type === 'response.created' || type === 'response.in_progress') {
    const response = asRecord(payload.response)
    const responseId = nonEmptyString(response?.id) ?? nonEmptyString(payload.response_id)
    if (!responseId) {
      return []
    }
    const conversationId = extractConversationId(response)
    return [{ type: 'response.started', responseId, ...(conversationId ? { conversationId } : {}) }]
  }
  if (type === 'response.output_text.delta') {
    const delta = typeof payload.delta === 'string' ? payload.delta : ''
    return delta
      ? [{ type: 'text.delta', itemId: nonEmptyString(payload.item_id) ?? 'assistant-text', delta }]
      : []
  }
  if (type === 'response.output_text.done') {
    const text = typeof payload.text === 'string' ? payload.text : ''
    return [
      { type: 'text.done', itemId: nonEmptyString(payload.item_id) ?? 'assistant-text', text }
    ]
  }
  if (
    type === 'response.reasoning_summary_text.delta' ||
    type === 'response.reasoning_text.delta' ||
    type === 'response.reasoning.delta'
  ) {
    const delta = typeof payload.delta === 'string' ? payload.delta : ''
    return delta
      ? [
          {
            type: 'reasoning.delta',
            itemId: nonEmptyString(payload.item_id) ?? 'reasoning',
            delta
          }
        ]
      : []
  }
  if (type === 'response.output_item.added' || type === 'response.output_item.done') {
    return translateOutputItemEvent(type, payload)
  }
  if (type === 'response.completed') {
    const response = asRecord(payload.response)
    const responseId = nonEmptyString(response?.id) ?? nonEmptyString(payload.response_id) ?? ''
    const conversationId = extractConversationId(response)
    const outputText = response ? extractResponseOutputText(response) : undefined
    const usage = extractUsage(response?.usage)
    return [
      {
        type: 'response.completed',
        responseId,
        ...(conversationId ? { conversationId } : {}),
        ...(outputText !== undefined ? { outputText } : {}),
        ...(usage ? { usage } : {})
      }
    ]
  }
  if (type === 'response.incomplete') {
    const response = asRecord(payload.response)
    const responseId = nonEmptyString(response?.id) ?? nonEmptyString(payload.response_id) ?? ''
    const reason = nonEmptyString(asRecord(response?.incomplete_details)?.reason)
    return [{ type: 'response.incomplete', responseId, ...(reason ? { reason } : {}) }]
  }
  if (type === 'response.failed') {
    const response = asRecord(payload.response)
    const responseId = nonEmptyString(response?.id) ?? nonEmptyString(payload.response_id)
    const err = asRecord(response?.error) ?? asRecord(payload.error)
    const code = nonEmptyString(err?.code)
    const message = nonEmptyString(err?.message) ?? 'OpenAI Dot response failed'
    return [
      {
        type: 'response.failed',
        ...(responseId ? { responseId } : {}),
        ...(code ? { code } : {}),
        message
      }
    ]
  }
  if (type === 'error') {
    const err = asRecord(payload.error) ?? payload
    const code = nonEmptyString(err.code)
    const message = nonEmptyString(err.message) ?? 'OpenAI Dot stream error'
    return [{ type: 'error', ...(code ? { code } : {}), message }]
  }
  return []
}
