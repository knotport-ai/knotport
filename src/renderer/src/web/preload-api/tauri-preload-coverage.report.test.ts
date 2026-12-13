// @vitest-environment happy-dom
// Parity report, not a test: skipped unless src-tauri/scripts/preload-coverage.mjs sets
// KNOTPORT_PRELOAD_COVERAGE_OUT. Lists every Electron window.api method and how the Tauri window answers it.
import { writeFileSync } from 'node:fs'
import { it, vi } from 'vitest'

const outPath = process.env.KNOTPORT_PRELOAD_COVERAGE_OUT

vi.mock('electron', () => {
  const ipcRenderer = {
    invoke: vi.fn(async () => undefined),
    send: vi.fn(),
    sendSync: vi.fn(() => undefined),
    on: vi.fn(),
    once: vi.fn(),
    off: vi.fn(),
    removeListener: vi.fn(),
    removeAllListeners: vi.fn(),
    postMessage: vi.fn()
  }
  return {
    ipcRenderer,
    contextBridge: { exposeInMainWorld: vi.fn(), executeInMainWorld: vi.fn() },
    webFrame: { setZoomLevel: vi.fn(), getZoomLevel: () => 0, setVisualZoomLevelLimits: vi.fn() },
    webUtils: { getPathForFile: () => '' }
  }
})

type Status = 'implemented' | 'stub' | 'missing'

function collectFunctions(
  value: unknown,
  path: string[],
  out: Map<string, unknown>,
  depth = 0
): void {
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
    collectFunctions((value as Record<string, unknown>)[key], [...path, key], out, depth + 1)
  }
}

// A placeholder answers a constant without calling knotportd or the Tauri shell.
const CONSTANT_ANSWER =
  /^(?:async\s*)?\(?[^)]*\)?\s*=>\s*(?:\(\)\s*=>\s*(?:\{\s*\}|undefined)|Promise\.(?:resolve|reject)\([^)]*\)|undefined|null|false|\{\s*\}|\[\]|noopUnsubscribe)\s*$/s
const CALLS_OUT =
  /call|invoke|Rpc|runtime|fetch|transport|subscribe|tauriNativeShell|pickOne|api\./i

function classify(fn: unknown): Status {
  if (typeof fn !== 'function') {
    return 'missing'
  }
  const source = Function.prototype.toString.call(fn).replace(/\s+/g, ' ').trim()
  if (CONSTANT_ANSWER.test(source) || (source.length < 90 && !CALLS_OUT.test(source))) {
    return 'stub'
  }
  return 'implemented'
}

function lookUp(root: unknown, path: string): unknown {
  let cursor = root
  for (const part of path.split('.')) {
    // The fallback proxy answers every key; `in` reports what the preload really defines.
    if (cursor === null || typeof cursor !== 'object' || !(part in cursor)) {
      return undefined
    }
    cursor = (cursor as Record<string, unknown>)[part]
  }
  return cursor
}

it.skipIf(!outPath)(
  'reports window.api coverage of the Tauri window',
  async () => {
    // Not a literal, so the web typecheck does not pull the Electron preload into its program.
    const electronPreload = '../../../../preload/index'
    await import(/* @vite-ignore */ electronPreload)
    const electron = new Map<string, unknown>()
    collectFunctions((window as unknown as { api: unknown }).api, [], electron)
    Reflect.deleteProperty(window, 'api')

    const tauriWindow = window as unknown as Record<string, unknown>
    tauriWindow.__KNOTPORT_TAURI__ = { version: '2', overlayTitlebar: true }
    tauriWindow.__TAURI__ = {
      core: {
        invoke: async (command: string) => (command === 'deep_link_take_pending' ? [] : undefined),
        Channel: class {}
      },
      event: { listen: async () => () => undefined }
    }
    const { installWebPreloadApi } = await import('../web-preload-api')
    installWebPreloadApi()
    const tauri = (window as unknown as { api: unknown }).api

    const rows = [...electron.keys()].map((path) => ({
      path,
      status: classify(lookUp(tauri, path))
    }))
    writeFileSync(outPath as string, JSON.stringify({ total: electron.size, rows }, null, 1))
  },
  120_000
)
