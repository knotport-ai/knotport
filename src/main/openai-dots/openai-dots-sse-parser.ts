// Incremental SSE framing parser for OpenAI Responses / Agents API streams.
import {
  safeJsonParse,
  translateOpenAiSsePayload,
  type OpenAiDotsStreamEvent
} from './openai-dots-sse-events'

export {
  asRecord,
  nonEmptyString,
  safeJsonParse,
  translateOpenAiSsePayload,
  type OpenAiDotsStreamEvent,
  type OpenAiDotsUsage
} from './openai-dots-sse-events'

function parseSseFrame(rawFrame: string): { event?: string; data: string } | null {
  let event: string | undefined
  const dataLines: string[] = []
  for (const line of rawFrame.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) {
      continue
    }
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    const rawValue = colon === -1 ? '' : line.slice(colon + 1)
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue
    if (field === 'event') {
      event = value
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }
  return dataLines.length > 0 ? { event, data: dataLines.join('\n') } : null
}

/** Incrementally parses an OpenAI Responses / Agents SSE stream into typed events. */
export async function* parseOpenAiSseStream(
  stream: ReadableStream<Uint8Array>,
  signal?: AbortSignal
): AsyncGenerator<OpenAiDotsStreamEvent> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const onAbort = () => {
    void reader.cancel(signal?.reason).catch(() => {})
  }
  if (signal?.aborted) {
    onAbort()
    throw signal.reason instanceof Error ? signal.reason : new Error('OpenAI Dot stream aborted')
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error
          ? signal.reason
          : new Error('OpenAI Dot stream aborted')
      }
      const { value, done } = await reader.read()
      if (done) {
        buffer += decoder.decode()
        break
      }
      buffer += decoder.decode(value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        const parsed = parseSseFrame(frame)
        if (!parsed) {
          continue
        }
        if (parsed.data.trim() === '[DONE]') {
          return
        }
        for (const event of translateOpenAiSsePayload(parsed.event, safeJsonParse(parsed.data))) {
          yield event
        }
      }
    }
    if (buffer.trim()) {
      const parsed = parseSseFrame(buffer)
      if (parsed && parsed.data.trim() !== '[DONE]') {
        for (const event of translateOpenAiSsePayload(parsed.event, safeJsonParse(parsed.data))) {
          yield event
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }
}
