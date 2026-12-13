// Realtime WebSocket client for `/v2/chat/realtime?ticket=<ticket>` (`docs/api-phase3.md`).
// Authenticates via single-use ticket, sends `connect` with sync cursor, maintains monotonic
// `heartbeat` flow-control acks, and reconnects with jittered exponential backoff.
import WebSocket, { type RawData } from 'ws'
import {
  CHAT_ACCOUNT_DELETED_CLOSE_CODE,
  parseRealtimeServerFrame,
  realtimeConnectFrame,
  realtimeHeartbeatFrame,
  type SyncEventSnapshot
} from '../../../shared/conversations/chat-wire'
import { createEnvProxiedWebSocket } from '../../../shared/network/websocket/env-proxy-websocket-agent'
import {
  startRemoteRuntimeSocketLiveness,
  type RemoteRuntimeSocketLivenessMonitor
} from '../../../shared/remote-runtime/remote-runtime-socket-liveness'
import type { WithSyncAuth } from '../people-service'
import { chatRetryDelayMs } from './chat-outbox'
import { ChatRequestError, type ChatSyncClient } from './chat-sync-client'

const HANDSHAKE_TIMEOUT_MS = 15_000
const MAX_INBOUND_FRAME_BYTES = 1024 * 1024
const DEFAULT_HEARTBEAT_MS = 30_000
const FLOW_CONTROL_ACK_BATCH = 250

export type ChatRealtimeSocketLike = Pick<
  WebSocket,
  'send' | 'close' | 'terminate' | 'readyState'
> & {
  on(event: 'open', listener: () => void): unknown
  on(event: 'message', listener: (data: RawData) => void): unknown
  on(event: 'close', listener: (code: number, reason: Buffer) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
}

export type ChatRealtimeSocketFactory = (url: string) => ChatRealtimeSocketLike

export const defaultChatRealtimeSocketFactory: ChatRealtimeSocketFactory = (url) =>
  createEnvProxiedWebSocket(url, {
    perMessageDeflate: false,
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    maxPayload: MAX_INBOUND_FRAME_BYTES
  })

function toRealtimeWebSocketUrl(baseUrl: string, ticket: string): string {
  const parsed = new URL(baseUrl)
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
  parsed.pathname = '/v2/chat/realtime'
  parsed.search = `?ticket=${encodeURIComponent(ticket)}`
  return parsed.toString()
}

export type ChatRealtimePorts = {
  client: ChatSyncClient
  withAuth: WithSyncAuth
  getSyncHead: () => { cursor: string; streamSeq: number } | null
  onEvent: (event: SyncEventSnapshot, cursor: string, streamSeq: number) => Promise<void> | void
  onResyncRequired: (reason: string, bootstrapRequired: boolean) => void
  onConnectionChanged: (connected: boolean) => void
  onDeviceId?: (deviceId: string) => void
  onAccountDeleted: () => void
  socketFactory?: ChatRealtimeSocketFactory
  random?: () => number
}

export class ChatRealtime {
  private socket: ChatRealtimeSocketLike | null = null
  private liveness: RemoteRuntimeSocketLivenessMonitor | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private connecting = false
  private connected = false
  private stopped = false
  private failures = 0
  private readonly socketFactory: ChatRealtimeSocketFactory
  private readonly random: () => number

  constructor(private readonly ports: ChatRealtimePorts) {
    this.socketFactory = ports.socketFactory ?? defaultChatRealtimeSocketFactory
    this.random = ports.random ?? Math.random
  }

  isConnected(): boolean {
    return this.connected
  }

  start(): void {
    if (this.stopped || this.socket || this.connecting) {
      return
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    void this.connectOnce()
  }

  stop(): void {
    this.stopped = true
    this.clearTimers()
    const current = this.socket
    this.socket = null
    if (current) {
      try {
        current.close()
      } catch {
        current.terminate()
      }
    }
    this.setConnected(false)
  }

  private clearTimers(): void {
    this.liveness?.stop()
    this.liveness = null
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private setConnected(value: boolean): void {
    if (this.connected !== value) {
      this.connected = value
      this.ports.onConnectionChanged(value)
    }
  }

  private scheduleReconnect(retryAfterSeconds: number | null = null): void {
    if (this.stopped || this.reconnectTimer) {
      return
    }
    this.failures += 1
    const delay = chatRetryDelayMs(this.failures, retryAfterSeconds, this.random)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.stopped) {
        void this.connectOnce()
      }
    }, delay)
    this.reconnectTimer.unref?.()
  }

  private async connectOnce(): Promise<void> {
    if (this.stopped || this.connecting || this.socket) {
      return
    }
    const head = this.ports.getSyncHead()
    if (!head) {
      return
    }
    this.connecting = true
    let baseUrl = ''
    try {
      const issued = await this.ports.withAuth(async (auth) => {
        baseUrl = auth.baseUrl
        return this.ports.client.issueRealtimeTicket(auth)
      })
      if (this.stopped) {
        return
      }
      if (issued.status === 'off' || !baseUrl) {
        return
      }
      const latestHead = this.ports.getSyncHead()
      if (!latestHead) {
        return
      }
      this.ports.onDeviceId?.(issued.value.device_id)
      this.openSocket(
        toRealtimeWebSocketUrl(baseUrl, issued.value.ticket),
        issued.value.device_id,
        latestHead
      )
    } catch (error) {
      const retryAfter = error instanceof ChatRequestError ? error.retryAfterSeconds : null
      this.scheduleReconnect(retryAfter)
    } finally {
      this.connecting = false
    }
  }

  private openSocket(
    wsUrl: string,
    deviceId: string,
    initialHead: { cursor: string; streamSeq: number }
  ): void {
    const socket = this.socketFactory(wsUrl)
    this.socket = socket
    let maxReportedSeq = Math.max(0, initialHead.streamSeq)
    let unackedEvents = 0
    let closed = false

    const sendHeartbeat = (): boolean => {
      if (closed || this.stopped || socket.readyState !== WebSocket.OPEN) {
        return false
      }
      const currentSeq = this.ports.getSyncHead()?.streamSeq ?? maxReportedSeq
      maxReportedSeq = Math.max(maxReportedSeq, currentSeq)
      unackedEvents = 0
      socket.send(realtimeHeartbeatFrame(maxReportedSeq))
      return true
    }

    socket.on('open', () => {
      if (closed || this.stopped) {
        return
      }
      const head = this.ports.getSyncHead() ?? initialHead
      maxReportedSeq = Math.max(maxReportedSeq, head.streamSeq)
      socket.send(realtimeConnectFrame(deviceId, head.cursor))
    })

    socket.on('message', (data) => {
      if (closed || this.stopped) {
        return
      }
      let frame
      try {
        frame = parseRealtimeServerFrame(data.toString())
      } catch {
        return
      }
      this.liveness?.noteActivity()
      if (frame.type === 'hello') {
        this.failures = 0
        this.setConnected(true)
        this.liveness?.stop()
        const intervalMs = Math.max(5_000, frame.heartbeat_interval_ms || DEFAULT_HEARTBEAT_MS)
        this.liveness = startRemoteRuntimeSocketLiveness({
          ping: sendHeartbeat,
          onDead: () => socket.terminate(),
          options: {
            pingIntervalMs: intervalMs,
            livenessTimeoutMs: Math.round(intervalMs * 2.5)
          }
        })
        return
      }
      if (frame.type === 'event') {
        void Promise.resolve(this.ports.onEvent(frame.event, frame.cursor, frame.stream_seq)).then(
          () => {
            unackedEvents += 1
            if (unackedEvents >= FLOW_CONTROL_ACK_BATCH) {
              sendHeartbeat()
            }
          }
        )
        return
      }
      if (frame.type === 'resync_required') {
        const bootstrap =
          frame.reason === 'SYNC_CURSOR_EXPIRED' || frame.reason === 'STREAM_SEQUENCE_GAP'
        this.ports.onResyncRequired(frame.reason, bootstrap)
        return
      }
      if (frame.type === 'error') {
        this.ports.onResyncRequired(frame.code, frame.code === 'INVALID_CONNECT_FRAME')
      }
    })

    socket.on('error', () => {
      // Handled by 'close'.
    })

    socket.on('close', (code) => {
      if (closed) {
        return
      }
      closed = true
      if (this.socket === socket) {
        this.socket = null
      }
      this.liveness?.stop()
      this.liveness = null
      this.setConnected(false)
      if (this.stopped) {
        return
      }
      if (code === CHAT_ACCOUNT_DELETED_CLOSE_CODE) {
        this.stop()
        this.ports.onAccountDeleted()
        return
      }
      this.scheduleReconnect()
    })
  }
}
