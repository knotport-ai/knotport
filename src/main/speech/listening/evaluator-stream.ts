import type { SpawnedSourceControlAgentProcess } from '../../text-generation/source-control-text-generation-types'
import { isClaudeUnrecognizedModelNotice } from '../../../shared/text-generation/output/claude-unrecognized-model-notice'

export type StreamText = (text: string) => void
export type Session = {
  run(prompt: string, signal: AbortSignal, stream?: StreamText): Promise<string>
  close(): void
}

// Only expose a leading reason string. Drafts, tasks, tool calls and reasoning stay private.
export function reasonPreview(text: string): string {
  const match = /^\s*\{\s*"reason"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)
  if (!match) {
    return ''
  }
  try {
    return JSON.parse(`"${match[1]}"`)
      .replace(/\p{Cc}/gu, ' ')
      .slice(0, 240)
  } catch {
    return ''
  }
}

type Request = ReturnType<typeof Promise.withResolvers<string>> & { stream?: StreamText }

// One outstanding request per lease. Retire the stream on cancellation so late bytes cannot
// be mistaken for the next turn.
export function streamSession(
  child: SpawnedSourceControlAgentProcess,
  cleanup: () => void,
  provider: 'antigravity' | 'claude' = 'claude'
): Session {
  let pending: Request | undefined
  let closed = false
  let buffer = ''
  function close(): void {
    if (closed) {
      return
    }
    closed = true
    pending?.reject(new Error('Listening stream closed'))
    pending = undefined
    child.stdin?.end()
    child.kill()
    cleanup()
  }
  child.once('error', close)
  child.once('close', close)
  child.once('exit', close)
  child.stdin?.on('error', close)
  child.stderr?.resume()
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    if (closed) {
      return
    }
    buffer += chunk
    if (buffer.length > 1024 * 1024) {
      return close()
    }
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim() || isClaudeUnrecognizedModelNotice(line)) {
        continue
      }
      try {
        const event = JSON.parse(line)
        if (event.type === 'control_request' || event.event === 'permission_request') {
          return close()
        }
        const gemini = provider === 'antigravity'
        const update = event.step_update
        const delta = gemini
          ? event.event === 'step_update' &&
            update?.step_type === 'agent_response' &&
            update.text_delta
          : event.type === 'stream_event' &&
            event.event?.delta?.type === 'text_delta' &&
            event.event.delta.text
        if (typeof delta === 'string' && delta) {
          pending?.stream?.(delta)
        }
        if ((gemini ? event.event : event.type) !== 'result') {
          continue
        }
        const result = gemini ? event.result?.response : event.result
        if (
          !pending ||
          (gemini ? event.result?.status !== 'SUCCESS' : event.is_error) ||
          typeof result !== 'string'
        ) {
          return close()
        }
        pending.resolve(result)
        pending = undefined
      } catch {
        return close()
      }
    }
  })
  void child.ready?.catch(close)
  return {
    close,
    async run(prompt, signal, stream) {
      signal.throwIfAborted()
      if (closed || pending || !child.stdin) {
        throw new Error('Listening stream unavailable')
      }
      const request = Promise.withResolvers<string>()
      pending = { ...request, stream }
      signal.addEventListener('abort', close, { once: true })
      try {
        const message = { role: 'user', content: prompt }
        const input =
          provider === 'antigravity' ? { event: 'user', message } : { type: 'user', message }
        child.stdin.write(`${JSON.stringify(input)}\n`)
        return await request.promise
      } finally {
        signal.removeEventListener('abort', close)
      }
    }
  }
}
