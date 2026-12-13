import { EventEmitter } from 'node:events'

export const MAX_STDOUT_BUFFER_BYTES = 32 * 1024 * 1024

const events = new EventEmitter().setMaxListeners(0)

export function subscribeRustDaemon(
  onEvent: (event: unknown) => void,
  onDisconnect: () => void
): () => void {
  events.on('frame', onEvent)
  events.on('disconnect', onDisconnect)
  return () => {
    events.off('frame', onEvent)
    events.off('disconnect', onDisconnect)
  }
}

export function notifyRustDaemonDisconnect(): void {
  events.emit('disconnect')
}

export type PendingDaemonRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  cleanupAbort?: () => void
}

type DaemonResponseEnvelope = {
  id?: number
  ok?: boolean
  result?: unknown
  error?: string
}

export function createAbortError(): Error {
  const error = new Error('The operation was aborted.')
  error.name = 'AbortError'
  return error
}

/**
 * Buffers NDJSON response chunks from `knotportd-rs` stdout with a hard byte cap and correlates
 * responses against in-flight request IDs.
 */
export class RustDaemonFrameLedger {
  private buffer = ''
  private nextId = 1
  private readonly pending = new Map<number, PendingDaemonRequest>()

  allocateId(): number {
    return this.nextId++
  }

  get pendingCount(): number {
    return this.pending.size
  }

  register(id: number, entry: PendingDaemonRequest): void {
    this.pending.set(id, entry)
  }

  cancel(id: number, error: Error): void {
    const entry = this.pending.get(id)
    if (!entry) {
      return
    }
    this.pending.delete(id)
    clearTimeout(entry.timer)
    entry.cleanupAbort?.()
    entry.reject(error)
  }

  rejectAll(error: Error): void {
    this.buffer = ''
    for (const [id, entry] of this.pending.entries()) {
      this.pending.delete(id)
      clearTimeout(entry.timer)
      entry.cleanupAbort?.()
      entry.reject(error)
    }
  }

  resetBuffer(): void {
    this.buffer = ''
  }

  /** Appends a stdout chunk; returns false if the buffered frame exceeded `MAX_STDOUT_BUFFER_BYTES`. */
  pushChunk(chunk: string, onResponseDelivered: () => void): boolean {
    if (this.buffer.length + chunk.length > MAX_STDOUT_BUFFER_BYTES) {
      this.buffer = ''
      return false
    }
    this.buffer += chunk
    let start = 0
    while (true) {
      const nl = this.buffer.indexOf('\n', start)
      if (nl === -1) {
        break
      }
      const line = this.buffer.slice(start, nl).trim()
      start = nl + 1
      if (line.length > 0) {
        this.dispatchLine(line, onResponseDelivered)
      }
    }
    this.buffer = start > 0 ? this.buffer.slice(start) : this.buffer
    return true
  }

  private dispatchLine(line: string, onResponseDelivered: () => void): void {
    let parsed: DaemonResponseEnvelope
    try {
      parsed = JSON.parse(line) as DaemonResponseEnvelope
    } catch {
      return
    }
    if (parsed === null || typeof parsed !== 'object') {
      return
    }
    if (typeof parsed.id !== 'number') {
      if ('event' in parsed) {
        events.emit('frame', parsed)
      }
      return
    }
    const entry = this.pending.get(parsed.id)
    if (!entry) {
      return
    }
    this.pending.delete(parsed.id)
    clearTimeout(entry.timer)
    entry.cleanupAbort?.()
    onResponseDelivered()
    if (parsed.ok) {
      entry.resolve(parsed.result)
    } else {
      entry.reject(new Error(parsed.error ?? 'knotportd-rs returned an error'))
    }
  }
}
