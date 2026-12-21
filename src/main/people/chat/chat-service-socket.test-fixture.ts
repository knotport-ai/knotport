import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import type { ChatRealtimeSocketLike } from './chat-realtime'

export class FakeRealtimeSocket extends EventEmitter implements ChatRealtimeSocketLike {
  readyState: WebSocket['readyState'] = WebSocket.CONNECTING
  readonly sentFrames: unknown[] = []

  open(): void {
    this.readyState = WebSocket.OPEN
    this.emit('open')
  }

  send(data: string): void {
    const parsed: unknown = JSON.parse(data)
    this.sentFrames.push(parsed)
    if (typeof parsed === 'object' && parsed !== null && 'type' in parsed) {
      if (parsed.type === 'connect') {
        queueMicrotask(() => {
          if (this.readyState === WebSocket.OPEN) {
            this.serverFrame({
              type: 'hello',
              connection_id: '0193a5e3-0011-7000-9abc-0123456789ab',
              protocol_version: 2,
              heartbeat_interval_ms: 30_000,
              max_frame_bytes: 524_288
            })
          }
        })
      } else if (parsed.type === 'heartbeat') {
        queueMicrotask(() => {
          if (this.readyState === WebSocket.OPEN) {
            this.serverFrame({
              type: 'heartbeat_ack',
              server_time: '2026-12-07T22:05:00.000000Z'
            })
          }
        })
      }
    }
  }

  serverFrame(frame: unknown): void {
    this.emit('message', Buffer.from(JSON.stringify(frame)))
  }

  close(code = 1000): void {
    if (this.readyState === WebSocket.CLOSED) {
      return
    }
    this.readyState = WebSocket.CLOSED
    this.emit('close', code, Buffer.alloc(0))
  }

  terminate(): void {
    this.close(1006)
  }
}
