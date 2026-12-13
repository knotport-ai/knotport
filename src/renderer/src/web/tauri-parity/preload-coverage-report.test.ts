// @vitest-environment happy-dom
// Parity report, not a regression test: run `node config/scripts/tauri-parity/preload-coverage.mjs`.
// Enumerates Electron's window.api and classifies each method in the Tauri desktop preload.
import { writeFileSync } from 'node:fs'
import { it, vi } from 'vitest'

const OUT = process.env.KNOTPORT_PARITY_OUT
const exposed: Record<string, unknown> = {}
// Channels the Electron preload method under test touched (invoke, send or on).
const touched = new Set<string>()
let subscribed = false

vi.mock('electron', () => {
  const record =
    (answer?: unknown) =>
    (channel: unknown): unknown => {
      if (typeof channel === 'string') {
        touched.add(channel)
      }
      return answer
    }
  const ipcRenderer = {
    invoke: vi.fn(async (channel: unknown) => record()(channel)),
    send: vi.fn(record()),
    sendSync: vi.fn(record()),
    on: vi.fn((channel: unknown) => {
      subscribed = true
      return record()(channel)
    }),
    once: vi.fn((channel: unknown) => {
      subscribed = true
      return record()(channel)
    }),
    off: vi.fn(),
    removeListener: vi.fn(),
    removeAllListeners: vi.fn(),
    postMessage: vi.fn(record())
  }
  return {
    ipcRenderer,
    contextBridge: {
      exposeInMainWorld: (key: string, value: unknown) => {
        exposed[key] = value
      },
      executeInMainWorld: vi.fn()
    },
    webFrame: { setZoomLevel: vi.fn(), getZoomLevel: () => 0, setVisualZoomLevelLimits: vi.fn() },
    webUtils: { getPathForFile: () => '' }
  }
})

type Status = 'implemented' | 'stub' | 'missing'

function channelsOf(fn: unknown): { channels: string[]; subscription: boolean } {
  touched.clear()
  subscribed = false
  try {
    const result = (fn as (...args: unknown[]) => unknown)()
    if (result instanceof Promise) {
      result.catch(() => undefined)
    }
  } catch {
    // Methods that need arguments still name their channel before they fail, or name none.
  }
  return { channels: [...touched], subscription: subscribed }
}

function walk(value: unknown, path: string[], out: Map<string, unknown>, depth = 0): void {
  if (depth > 4 || value === null || value === undefined) {
    return
  }
  if (typeof value === 'function') {
    out.set(path.join('.'), value)
    return
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return
  }
  for (const key of Object.keys(value)) {
    walk((value as Record<string, unknown>)[key], [...path, key], out, depth + 1)
  }
}

// A short function that answers a constant without reaching knotportd or the shell.
const STUB =
  /^(?:async\s*)?\(?[^)]*\)?\s*=>\s*(?:\(\)\s*=>\s*(?:\{\s*\}|undefined)|Promise\.resolve\((?:null|false|true|undefined|\[\]|\{\}|0|''|"")?\)|undefined|null|false|\{\s*\}|\[\]|noopUnsubscribe|Promise\.resolve\(\{[^}]{0,200}\}\s*(?:as const)?\))\s*$/s
const REACHES_HOST =
  /call|invoke|Rpc|runtime|fetch|transport|subscribe|api\.|desktopIpc|DesktopIpc|Tauri|LocalDesktop|local :/i

function classify(fn: unknown): Status {
  if (typeof fn !== 'function') {
    return 'missing'
  }
  const source = Function.prototype.toString.call(fn).replace(/\s+/g, ' ').trim()
  return STUB.test(source) || (source.length < 90 && !REACHES_HOST.test(source))
    ? 'stub'
    : 'implemented'
}

it.skipIf(!OUT)(
  'writes the window.api coverage report',
  async () => {
    const electron = new Map<string, unknown>()
    await import('../../../../preload/index').catch((error: unknown) => {
      console.error('electron preload import failed', error)
    })
    walk(exposed.api ?? (window as unknown as { api: unknown }).api, [], electron)
    Reflect.deleteProperty(window, 'api')

    const tauriWindow = window as unknown as Record<string, unknown>
    tauriWindow.__KNOTPORT_TAURI__ = { version: '2', overlayTitlebar: true }
    tauriWindow.__TAURI__ = {
      core: { invoke: async () => undefined, Channel: class {} },
      event: { listen: async () => () => undefined }
    }
    const { installWebPreloadApi } = await import('../web-preload-api')
    installWebPreloadApi()
    const tauriApi = (window as unknown as { api: unknown }).api

    const { DESKTOP_FORWARDING_KEPT_NAMESPACES } =
      await import('../preload-api/desktop-host/forward-desktop-api')
    const rows: {
      path: string
      status: Status
      channels: string[]
      subscription: boolean
      forwardable: boolean
    }[] = []
    for (const [path, electronFn] of electron) {
      let cursor: unknown = tauriApi
      let present = true
      for (const part of path.split('.')) {
        // `in` is not trapped by the fallback proxy, so it reports the real implementation.
        if (cursor === null || cursor === undefined || !(part in (cursor as object))) {
          present = false
          break
        }
        cursor = (cursor as Record<string, unknown>)[part]
      }
      rows.push({
        path,
        status: present ? classify(cursor) : 'missing',
        ...channelsOf(electronFn),
        forwardable: !DESKTOP_FORWARDING_KEPT_NAMESPACES.has(path.split('.')[0] ?? '')
      })
    }
    writeFileSync(OUT!, JSON.stringify({ electronCount: electron.size, rows }, null, 1))
  },
  180_000
)
