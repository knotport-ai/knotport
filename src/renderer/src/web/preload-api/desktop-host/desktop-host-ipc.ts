// The Tauri window's side of the desktop contract: Electron's `ipcRenderer.invoke`/`on` shape over
// knotportd's `desktopHost.*` RPCs, so bridge modules move over unchanged.
import { invokeDesktopHostChannel } from '../../../../../shared/desktop-host/desktop-host-staged-args'
import { callRuntimeResult } from '../../runtime/client/web-runtime-calls'
import {
  getClientForEnvironment,
  requireActiveEnvironmentOrNull
} from '../../runtime/client/web-runtime-session'

/** Payloads arrive untyped from knotportd; each typed wrapper decodes its own channel's payload. */
export type DesktopIpcListener = (event: unknown, ...args: unknown[]) => void
type DesktopHostEvent = { channel: string; args: unknown[] }

const RESUBSCRIBE_DELAY_MS = 3_000
// An older knotportd without the desktop host refuses the stream; back off instead of polling it.
const MAX_RESUBSCRIBE_DELAY_MS = 60_000
const DESKTOP_IPC_EVENT = Object.freeze({ sender: null })

const listenersByChannel = new Map<string, Set<DesktopIpcListener>>()
let stream: { unsubscribe: () => void } | null = null
let streamStarting = false
let resubscribeTimer: ReturnType<typeof setTimeout> | null = null
let resubscribeDelayMs = RESUBSCRIBE_DELAY_MS

function listenerCount(): number {
  let count = 0
  for (const listeners of listenersByChannel.values()) {
    count += listeners.size
  }
  return count
}

function dispatch({ channel, args }: DesktopHostEvent): void {
  for (const listener of listenersByChannel.get(channel) ?? []) {
    try {
      listener(DESKTOP_IPC_EVENT, ...args)
    } catch (error) {
      console.error(`[desktop-host] listener for ${channel} failed:`, error)
    }
  }
}

/** The ingress decoder: only `{ type: 'event', channel, args }` reaches listeners. */
function readEvent(result: unknown): DesktopHostEvent | null {
  if (typeof result !== 'object' || result === null) {
    return null
  }
  const event = result as { type?: unknown; channel?: unknown; args?: unknown }
  if (event.type !== 'event' || typeof event.channel !== 'string') {
    return null
  }
  return { channel: event.channel, args: Array.isArray(event.args) ? event.args : [] }
}

/** `grow` only after the runtime refused or dropped the stream; an unpaired window retries at once. */
function scheduleResubscribe(grow = true): void {
  stream = null
  if (resubscribeTimer || listenerCount() === 0) {
    return
  }
  resubscribeTimer = setTimeout(() => {
    resubscribeTimer = null
    startStream()
  }, resubscribeDelayMs)
  if (grow) {
    resubscribeDelayMs = Math.min(resubscribeDelayMs * 2, MAX_RESUBSCRIBE_DELAY_MS)
  }
}

// Each start owns one generation; a stream that closes before its handle lands is discarded.
let streamGeneration = 0

function startStream(): void {
  if (stream || streamStarting || listenerCount() === 0) {
    return
  }
  const environment = requireActiveEnvironmentOrNull()
  if (!environment) {
    scheduleResubscribe(false)
    return
  }
  streamStarting = true
  const generation = ++streamGeneration
  let ended = false
  const end = (): void => {
    ended = true
    if (generation === streamGeneration) {
      scheduleResubscribe()
    }
  }
  void Promise.resolve()
    .then(() =>
      getClientForEnvironment(environment).subscribe('desktopHost.events', null, {
        onResponse: (response) => {
          if (response.ok) {
            resubscribeDelayMs = RESUBSCRIBE_DELAY_MS
          }
          const event = response.ok ? readEvent(response.result) : null
          if (event) {
            dispatch(event)
          }
        },
        onError: end,
        onClose: end
      })
    )
    .then((subscription) => {
      if (ended || generation !== streamGeneration) {
        subscription.unsubscribe()
        return
      }
      stream = subscription
      if (listenerCount() === 0) {
        stopStream()
      }
    })
    .catch(() => {
      if (generation === streamGeneration) {
        scheduleResubscribe()
      }
    })
    .finally(() => {
      streamStarting = false
      // A stop during startup made this start stale; a listener added since then needs a stream.
      if (generation !== streamGeneration && !stream && !resubscribeTimer) {
        startStream()
      }
    })
}

function stopStream(): void {
  streamGeneration += 1
  if (resubscribeTimer) {
    clearTimeout(resubscribeTimer)
    resubscribeTimer = null
  }
  const current = stream
  stream = null
  current?.unsubscribe()
}

export const desktopIpc = {
  invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    return invokeDesktopHostChannel<T>(callRuntimeResult, channel, args)
  },
  /** For channels that wait on the person (a browser sign-in), which outlive the default RPC timeout. */
  invokeWithTimeout<T>(timeoutMs: number, channel: string, ...args: unknown[]): Promise<T> {
    return invokeDesktopHostChannel<T>(callRuntimeResult, channel, args, timeoutMs)
  },
  on(channel: string, listener: DesktopIpcListener): void {
    let listeners = listenersByChannel.get(channel)
    if (!listeners) {
      listeners = new Set()
      listenersByChannel.set(channel, listeners)
    }
    listeners.add(listener)
    startStream()
  },
  removeListener(channel: string, listener: DesktopIpcListener): void {
    const listeners = listenersByChannel.get(channel)
    listeners?.delete(listener)
    if (listeners?.size === 0) {
      listenersByChannel.delete(channel)
    }
    if (listenerCount() === 0) {
      stopStream()
    }
  }
}

/** `ipcRenderer.on` returning its unsubscribe, the shape every `onX` bridge method returns. */
export function onDesktopIpc(channel: string, listener: DesktopIpcListener): () => void {
  desktopIpc.on(channel, listener)
  return () => desktopIpc.removeListener(channel, listener)
}
