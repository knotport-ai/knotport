import { StringDecoder } from 'node:string_decoder'
import {
  RELAY_TERMINAL_OUTPUT_HEAD_BYTES as HEAD_BYTES,
  RELAY_TERMINAL_OUTPUT_TAIL_BYTES as TAIL_BYTES,
  RELAY_TERMINAL_OUTPUT_WINDOW_BYTES as WINDOW_BYTES,
  RELAY_TERMINAL_OUTPUT_WINDOW_MS
} from './mobile-scrollback-limits'
import type { RuntimeTerminalDataMeta } from './runtime-terminal-stream-consumers'

export function createRelayTerminalOutputWindow(
  deliver: (data: string, meta?: RuntimeTerminalDataMeta) => void
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let chunks: Buffer[] = []
  let head: Buffer | undefined
  let tail = Buffer.alloc(0)
  let bytes = 0
  let rawLength = 0
  let seq: number | undefined
  let cwd: string | undefined
  let transformed = false

  const dispose = (): void => {
    clearTimeout(timer)
    timer = undefined
    chunks = []
    head = undefined
    tail = Buffer.alloc(0)
    bytes = rawLength = 0
    seq = undefined
    cwd = undefined
    transformed = false
  }
  const flush = (): void => {
    if (!timer) {
      return
    }
    const data = head
      ? foldOutput(head, tail, bytes)
      : Buffer.concat(chunks, bytes).toString('utf8')
    const meta = { seq, rawLength, cwd, transformed: transformed || head !== undefined }
    dispose()
    deliver(data, meta)
  }

  return {
    push(data: string, meta?: RuntimeTerminalDataMeta): void {
      if (!data && !meta?.rawLength && meta?.cwd === undefined) {
        return
      }
      if (meta?.cwd !== undefined && cwd !== undefined && meta.cwd !== cwd) {
        flush()
      }
      cwd = meta?.cwd ?? cwd
      seq = meta?.seq ?? seq
      const sourceLength = meta?.rawLength ?? data.length
      rawLength += sourceLength
      transformed ||= meta?.transformed === true || sourceLength !== data.length
      const chunk = Buffer.from(data, 'utf8')
      bytes += chunk.length
      if (head) {
        tail = Buffer.from(Buffer.concat([tail, chunk.subarray(-TAIL_BYTES)]).subarray(-TAIL_BYTES))
      } else if (bytes > WINDOW_BYTES) {
        const before = Buffer.concat(chunks)
        chunks = []
        head = Buffer.concat([
          before.subarray(0, HEAD_BYTES),
          chunk.subarray(0, HEAD_BYTES)
        ]).subarray(0, HEAD_BYTES)
        tail = Buffer.from(
          Buffer.concat([before.subarray(-TAIL_BYTES), chunk.subarray(-TAIL_BYTES)]).subarray(
            -TAIL_BYTES
          )
        )
      } else {
        chunks.push(chunk)
      }
      timer ??= setTimeout(flush, RELAY_TERMINAL_OUTPUT_WINDOW_MS).unref()
    },
    flush,
    setCadence(): void {},
    dispose
  }
}

function foldOutput(head: Buffer, tail: Buffer, bytes: number): string {
  const prefix = new StringDecoder('utf8').write(head)
  let start = 0
  while (start < tail.length && (tail[start]! & 0xc0) === 0x80) {
    start++
  }
  const suffix = tail.toString('utf8', start)
  const omitted = Math.ceil((bytes - Buffer.byteLength(prefix) - Buffer.byteLength(suffix)) / 1024)
  // Cancel a control sequence cut by the fold so xterm can print the marker.
  return `${prefix}\x18\x1b[0m\r\n[... ${omitted} KB omitted on Relay — switch to LAN or download full log ...]\r\n${suffix}`
}
