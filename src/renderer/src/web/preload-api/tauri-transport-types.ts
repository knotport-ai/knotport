export type TauriMediaServerInfo = {
  baseUrl: string
  token: string
  port: number
}

export type TauriBackpressureSnapshot = {
  inFlightBytes: number
  paused: boolean
  pauseCount: number
  resumeCount: number
  peakInFlightBytes: number
  totalDispatchedBytes: number
  totalAckedBytes: number
}

export type TauriMigrationReport = {
  disabled: boolean
  migrated: number
  backed_up: number
  preserved_existing_backups: number
  skipped_already_v2: number
  skipped_non_v10: number
  failed: number
  migrated_files: string[]
  failed_files: string[]
}

export type TauriRollbackReport = {
  restored: number
  failed: number
  restored_files: string[]
  failed_files: string[]
}

export type TauriPtyFrame = {
  ptyId: number
  fgPgid: number
  bytes: Uint8Array
}

export type TauriLocalRuntimeBootstrap = {
  status: 'starting' | 'ready' | 'error' | 'disabled'
  mode: 'local-desktop'
  hostName: string
  wsUrl?: string | null
  httpUrl?: string | null
  authToken?: string | null
  pairingUrl?: string | null
  publicKeyB64?: string | null
  pairedDeviceId?: string | null
  runtimeId?: string | null
  userDataPath?: string | null
  pid?: number | null
  error?: string | null
}

export type TauriRuntimeGlobal = {
  version: string
  shell: 'tauri-v2'
  browserBackend: 'external-chromium'
  simpleChrome?: boolean
  overlayTitlebar?: boolean
  mediaServer?: Partial<TauriMediaServerInfo> | null
  localRuntime?: (Partial<TauriLocalRuntimeBootstrap> & { enabled?: boolean }) | null
  sidecars?: {
    knotportdRs?: boolean
    terminalHost?: boolean
  }
}

export type TauriChromeSnapshot = {
  simpleChrome: boolean
  overlayTitlebar: boolean
  zoom: number
  trafficLights: { x: number; y: number }
  preference: 'sidebar' | 'under-window' | 'off'
  backdrop: 'vibrant-sidebar' | 'vibrant-under-window' | 'opaque-surface'
  reducedTransparency: boolean
  inFullscreen: boolean
  darkMode: boolean
  bounds: { x: number; y: number; width: number; height: number; maximized: boolean } | null
}

export type TauriMenuSyncState = {
  appLabel?: string
  appearance?: {
    showTasksButton?: boolean
    showAutomationsButton?: boolean
    showMobileButton?: boolean
    showTitlebarAppName?: boolean
    statusBarVisible?: boolean
  }
  keybindings?: {
    settings?: string
    forceReload?: string
    zoomReset?: string
    zoomIn?: string
    zoomOut?: string
    toggleLeftSidebar?: string
    toggleRightSidebar?: string
    openWorktreePalette?: string
  }
  includeQuitCompletely?: boolean
}

export type TauriMenuSyncResult = {
  sections: { title: string; itemIds: string[] }[]
  totalItems: number
  appearance: {
    showTasksButton: boolean
    showAutomationsButton: boolean
    showMobileButton: boolean
    showTitlebarAppName: boolean
    statusBarVisible: boolean
  }
  deadKeyGuardInstalled: boolean
  settingsLabel: string
}

export type TauriPtyConnectOptions = {
  connectionId: string
  socketPath: string
  token: string
  startBuffered?: boolean
  onFrame: (frame: TauriPtyFrame) => void
}

export type TauriClipboardImagePng = {
  pngBase64: string
  width: number
  height: number
  byteLength: number
}

export type TauriClipboardPasteSnapshot = {
  text: string
  filePaths: string[]
  hasImage: boolean
}

export type TauriNativeEditAction = 'paste' | 'paste-and-match-style' | 'copy' | 'select-all'

export type TauriMenuActionPayload = {
  id: string
  checked?: boolean
}

export type TauriTransport = {
  readonly runtime: TauriRuntimeGlobal
  readonly browserBackend: 'external-chromium'
  connectPty: (options: TauriPtyConnectOptions) => Promise<unknown>
  disconnectPty: (connectionId: string) => Promise<boolean>
  writePty: (connectionId: string, ptyId: number, data: string | Uint8Array) => Promise<void>
  resizePty: (connectionId: string, ptyId: number, cols: number, rows: number) => Promise<void>
  ackPtyBytes: (
    connectionId: string,
    ptyId: number,
    bytes: number
  ) => Promise<TauriBackpressureSnapshot>
  sendPtyCommand: (connectionId: string, command: Record<string, unknown>) => Promise<unknown>
  getPtyBackpressureSnapshot: (
    connectionId: string,
    ptyId: number
  ) => Promise<TauriBackpressureSnapshot>
  getMediaServerInfo: () => Promise<TauriMediaServerInfo>
  resolveMediaUrl: (mediaPathOrUri: string) => Promise<string>
  secrets: {
    encrypt: (plaintext: string) => Promise<string>
    decrypt: (ciphertextBase64: string) => Promise<string>
    migrateV10: (dirPath: string) => Promise<TauriMigrationReport>
    restoreV10Backup: (dirPath: string) => Promise<TauriRollbackReport>
  }
  chrome: {
    setZoom: (zoom: number) => Promise<TauriChromeSnapshot>
    getState: () => Promise<TauriChromeSnapshot>
    setVibrancyMode: (options: {
      preference?: 'sidebar' | 'under-window' | 'off'
      themeBackgroundSuppressed?: boolean
      darkMode?: boolean
    }) => Promise<TauriChromeSnapshot>
  }
  menu: {
    syncState: (menuState: TauriMenuSyncState) => Promise<TauriMenuSyncResult>
    getState: () => Promise<TauriMenuSyncResult>
  }
  localRuntime: {
    bootstrap: () => Promise<TauriLocalRuntimeBootstrap>
    restart: () => Promise<TauriLocalRuntimeBootstrap>
  }
  clipboard: {
    readText: () => Promise<string>
    writeText: (text: string) => Promise<void>
    hasImage: () => Promise<boolean>
    readImagePng: () => Promise<TauriClipboardImagePng | null>
    writeImagePng: (pngBase64: string) => Promise<void>
    readPasteSnapshot: (includeImageProbe?: boolean) => Promise<TauriClipboardPasteSnapshot>
    performNativeEditAction: (action: TauriNativeEditAction) => Promise<void>
  }
  events: {
    listen: <T = unknown>(eventName: string, handler: (payload: T) => void) => () => void
  }
  updater: {
    getVersion: () => Promise<string>
    getStatus: () => Promise<unknown>
    check: (options?: Record<string, unknown>) => Promise<void>
    download: () => Promise<void>
    quitAndInstall: () => Promise<void>
    dismissAvailableUpdate: () => Promise<void>
  }
}
