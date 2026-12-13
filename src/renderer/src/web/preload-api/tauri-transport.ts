import type {
  TauriBackpressureSnapshot,
  TauriChromeSnapshot,
  TauriLocalRuntimeBootstrap,
  TauriMediaServerInfo,
  TauriMenuSyncResult,
  TauriMigrationReport,
  TauriPtyFrame,
  TauriRollbackReport,
  TauriRuntimeGlobal,
  TauriTransport
} from './tauri-transport-types'
import {
  createTauriDesktopSubBridges,
  type TauriEventApiLike
} from './tauri-transport-desktop-bridges'

export type {
  TauriBackpressureSnapshot,
  TauriChromeSnapshot,
  TauriClipboardImagePng,
  TauriClipboardPasteSnapshot,
  TauriLocalRuntimeBootstrap,
  TauriMediaServerInfo,
  TauriMenuActionPayload,
  TauriMenuSyncResult,
  TauriMenuSyncState,
  TauriMigrationReport,
  TauriNativeEditAction,
  TauriPtyConnectOptions,
  TauriPtyFrame,
  TauriRollbackReport,
  TauriRuntimeGlobal,
  TauriTransport
} from './tauri-transport-types'

type TauriChannelLike = {
  onmessage: ((payload: unknown) => void) | null
}

type TauriCoreLike = {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>
  Channel: new () => TauriChannelLike
}

type TauriWindowLike = {
  __KNOTPORT_TAURI__?: unknown
  __KNOTPORT_TAURI_TRANSPORT__?: TauriTransport
  __TAURI__?: {
    core?: Partial<TauriCoreLike>
    event?: Partial<TauriEventApiLike>
  }
}

const textEncoder = new TextEncoder()

function readTauriWindow(candidate?: unknown): TauriWindowLike | null {
  if (candidate !== null && typeof candidate === 'object') {
    return candidate as TauriWindowLike
  }
  if (typeof window !== 'undefined' && window !== null && typeof window === 'object') {
    return window as unknown as TauriWindowLike
  }
  return null
}

export function getTauriRuntimeGlobal(candidate?: unknown): TauriRuntimeGlobal | null {
  const win = readTauriWindow(candidate)
  const raw = win?.__KNOTPORT_TAURI__
  if (!raw) {
    return null
  }
  if (typeof raw === 'object') {
    const obj = raw as Partial<TauriRuntimeGlobal>
    return {
      version: typeof obj.version === 'string' ? obj.version : '2',
      shell: 'tauri-v2',
      browserBackend: 'external-chromium',
      simpleChrome: obj.simpleChrome,
      overlayTitlebar: obj.overlayTitlebar,
      mediaServer: obj.mediaServer ?? null,
      localRuntime: obj.localRuntime ?? null,
      sidecars: obj.sidecars
    }
  }
  return {
    version: '2',
    shell: 'tauri-v2',
    browserBackend: 'external-chromium',
    mediaServer: null
  }
}

export function isTauriShellRuntime(candidate?: unknown): boolean {
  return getTauriRuntimeGlobal(candidate) !== null
}

function getTauriCore(candidate?: unknown): TauriCoreLike | null {
  const win = readTauriWindow(candidate)
  const core = win?.__TAURI__?.core
  if (!core || typeof core.invoke !== 'function' || typeof core.Channel !== 'function') {
    return null
  }
  return core as TauriCoreLike
}

function getTauriEvent(candidate?: unknown): TauriEventApiLike | null {
  const win = readTauriWindow(candidate)
  const eventApi = win?.__TAURI__?.event
  if (!eventApi || typeof eventApi.listen !== 'function') {
    return null
  }
  return eventApi as TauriEventApiLike
}

/** Decodes a binary PTY channel frame `[pty_id: u32 BE][fg_pgid: i32 BE][payload bytes]`. */
export function decodeTauriPtyFrame(payload: unknown): TauriPtyFrame | null {
  let bytes: Uint8Array
  if (payload instanceof Uint8Array) {
    bytes = payload
  } else if (payload instanceof ArrayBuffer) {
    bytes = new Uint8Array(payload)
  } else if (ArrayBuffer.isView(payload)) {
    bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength)
  } else if (Array.isArray(payload)) {
    bytes = Uint8Array.from(payload)
  } else {
    return null
  }
  if (bytes.byteLength < 8) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    ptyId: view.getUint32(0, false),
    fgPgid: view.getInt32(4, false),
    bytes: bytes.subarray(8)
  }
}

function normalizeMediaUri(mediaPathOrUri: string): string {
  if (mediaPathOrUri.startsWith('knotport-media://')) {
    return mediaPathOrUri
  }
  return `knotport-media://${mediaPathOrUri}`
}

export function createTauriTransport(candidate?: unknown): TauriTransport | null {
  const runtime = getTauriRuntimeGlobal(candidate)
  if (!runtime) {
    return null
  }

  const requireCore = (): TauriCoreLike => {
    const core = getTauriCore(candidate)
    if (!core) {
      throw new Error('Tauri IPC bridge (__TAURI__.core) is not initialized.')
    }
    return core
  }

  return {
    runtime,
    browserBackend: 'external-chromium',
    connectPty: async ({ connectionId, socketPath, token, startBuffered = false, onFrame }) => {
      const { invoke, Channel } = requireCore()
      const channel = new Channel()
      channel.onmessage = (payload) => {
        const frame = decodeTauriPtyFrame(payload)
        if (frame) {
          onFrame(frame)
        }
      }
      return invoke('pty_connect_opts', {
        connectionId,
        socketPath,
        token,
        startBuffered,
        onData: channel
      })
    },
    disconnectPty: async (connectionId) => {
      const { invoke } = requireCore()
      return invoke<boolean>('pty_disconnect', { connectionId })
    },
    writePty: async (connectionId, ptyId, data) => {
      const { invoke } = requireCore()
      const bytes = typeof data === 'string' ? textEncoder.encode(data) : data
      await invoke('pty_write', {
        connectionId,
        ptyId,
        data: Array.from(bytes)
      })
    },
    resizePty: async (connectionId, ptyId, cols, rows) => {
      const { invoke } = requireCore()
      await invoke('pty_resize', { connectionId, ptyId, cols, rows })
    },
    ackPtyBytes: async (connectionId, ptyId, bytes) => {
      const { invoke } = requireCore()
      return invoke<TauriBackpressureSnapshot>('pty_ack_bytes', {
        connectionId,
        ptyId,
        bytes
      })
    },
    sendPtyCommand: async (connectionId, command) => {
      const { invoke } = requireCore()
      return invoke('pty_command', { connectionId, command })
    },
    getPtyBackpressureSnapshot: async (connectionId, ptyId) => {
      const { invoke } = requireCore()
      return invoke<TauriBackpressureSnapshot>('pty_backpressure_snapshot', {
        connectionId,
        ptyId
      })
    },
    getMediaServerInfo: async () => {
      const { invoke } = requireCore()
      return invoke<TauriMediaServerInfo>('media_server_info')
    },
    resolveMediaUrl: async (mediaPathOrUri) => {
      const { invoke } = requireCore()
      return invoke<string>('resolve_media_url', {
        path: normalizeMediaUri(mediaPathOrUri)
      })
    },
    secrets: {
      encrypt: async (plaintext) => {
        const { invoke } = requireCore()
        return invoke<string>('secrets_encrypt', { plaintext })
      },
      decrypt: async (ciphertextBase64) => {
        const { invoke } = requireCore()
        return invoke<string>('secrets_decrypt', { ciphertextBase64 })
      },
      migrateV10: async (dirPath) => {
        const { invoke } = requireCore()
        return invoke<TauriMigrationReport>('secrets_migrate_v10', { dirPath })
      },
      restoreV10Backup: async (dirPath) => {
        const { invoke } = requireCore()
        return invoke<TauriRollbackReport>('secrets_restore_v10_backup', { dirPath })
      }
    },
    chrome: {
      setZoom: async (zoom) => {
        const { invoke } = requireCore()
        return invoke<TauriChromeSnapshot>('window_set_zoom_chrome', { zoom })
      },
      getState: async () => {
        const { invoke } = requireCore()
        return invoke<TauriChromeSnapshot>('window_get_chrome_state')
      },
      setVibrancyMode: async (options) => {
        const { invoke } = requireCore()
        return invoke<TauriChromeSnapshot>('window_set_vibrancy_mode', options)
      }
    },
    menu: {
      syncState: async (menuState) => {
        const { invoke } = requireCore()
        return invoke<TauriMenuSyncResult>('menu_sync_state', { menuState })
      },
      getState: async () => {
        const { invoke } = requireCore()
        return invoke<TauriMenuSyncResult>('menu_get_state')
      }
    },
    localRuntime: {
      bootstrap: async () => {
        const { invoke } = requireCore()
        return invoke<TauriLocalRuntimeBootstrap>('local_runtime_bootstrap')
      },
      restart: async () => {
        const { invoke } = requireCore()
        return invoke<TauriLocalRuntimeBootstrap>('local_runtime_restart')
      }
    },
    ...createTauriDesktopSubBridges(
      () => requireCore().invoke,
      () => getTauriEvent(candidate)
    )
  }
}

export function getInstalledTauriTransport(candidate?: unknown): TauriTransport | null {
  const win = readTauriWindow(candidate)
  if (!win) {
    return null
  }
  return win.__KNOTPORT_TAURI_TRANSPORT__ ?? createTauriTransport(win)
}
