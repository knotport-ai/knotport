// app, shell, dialog and Notification inside knotportd: native work runs as the Tauri shell's commands.
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { requestDesktopNative, sendDesktopNative } from '../desktop-native-bridge'
import { openInDefaultBrowser } from '../open-in-default-browser'
import { noop, withGetters } from './shim-properties'

// ── app ──
const appEmitter = new EventEmitter()
const appMembers = Object.assign(appEmitter, {
  getPath: (name: string) => getAppEnvironment().getPath(name as never),
  getVersion: () => getAppEnvironment().getVersion(),
  getName: () => 'Knotport',
  getAppPath: () => process.cwd(),
  getLocale: () => Intl.DateTimeFormat().resolvedOptions().locale,
  getSystemLocale: () => Intl.DateTimeFormat().resolvedOptions().locale,
  getPreferredSystemLanguages: () => [Intl.DateTimeFormat().resolvedOptions().locale],
  isReady: () => true,
  whenReady: () => Promise.resolve(),
  hasSingleInstanceLock: () => true,
  isInApplicationsFolder: () => true,
  getLoginItemSettings: () => ({ openAtLogin: false, openAsHidden: false }),
  setLoginItemSettings: noop,
  // The Tauri shell quits or relaunches the app; knotportd exits when the shell closes stdin.
  quit: () => sendDesktopNative('app_quit'),
  exit: noop,
  relaunch: () => sendDesktopNative('app_relaunch'),
  focus: noop,
  setBadgeCount: (count?: number) => {
    sendDesktopNative('dock_set_badge', { label: count ? String(count) : null })
    return true
  },
  getBadgeCount: () => 0,
  addRecentDocument: noop,
  clearRecentDocuments: noop,
  setAppUserModelId: noop,
  setAsDefaultProtocolClient: () => false,
  isDefaultProtocolClient: () => false,
  getGPUFeatureStatus: () => ({}),
  commandLine: { hasSwitch: () => false, getSwitchValue: () => '', appendSwitch: noop },
  dock: {
    setBadge: (label: string) => sendDesktopNative('dock_set_badge', { label: label || null }),
    getBadge: () => '',
    bounce: () => 0,
    cancelBounce: noop,
    setMenu: noop,
    show: () => Promise.resolve(),
    hide: noop,
    isVisible: () => true,
    setIcon: noop
  }
})
export const app = withGetters(appMembers, {
  isPackaged: () => getAppEnvironment().isPackaged(),
  userAgentFallback: () => `Knotport/${getAppEnvironment().getVersion()}`
})

// ── shell ──
export const shell = {
  openExternal: async (url: string) => {
    await requestDesktopNative('shell_open_url', { url }, 30_000).catch(() =>
      openInDefaultBrowser(url)
    )
  },
  openPath: async (path: string) => {
    try {
      await requestDesktopNative('shell_open_path', { path }, 30_000)
      return ''
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  },
  showItemInFolder: (path: string) => sendDesktopNative('shell_reveal_in_finder', { path }),
  trashItem: (path: string) =>
    process.platform === 'darwin'
      ? new Promise<void>((resolve, reject) =>
          execFile(
            '/usr/bin/osascript',
            [
              '-e',
              'on run argv',
              '-e',
              'tell application "Finder" to delete (POSIX file (item 1 of argv))',
              '-e',
              'end run',
              path
            ],
            (error) => (error ? reject(error) : resolve())
          )
        )
      : Promise.reject(new Error('trash_unavailable')),
  beep: noop,
  writeShortcutLink: () => false,
  readShortcutLink: () => ({ target: '' })
}

// ── dialog ──
type OpenDialogOptions = {
  title?: string
  defaultPath?: string
  properties?: string[]
  filters?: { name: string; extensions: string[] }[]
}
async function pickPaths(options: OpenDialogOptions = {}): Promise<string[]> {
  const properties = options.properties ?? ['openFile']
  return requestDesktopNative<string[]>('dialog_pick_paths', {
    options: {
      directories: properties.includes('openDirectory'),
      files: properties.includes('openFile') || !properties.includes('openDirectory'),
      multiple: properties.includes('multiSelections'),
      ...(options.title ? { title: options.title } : {}),
      ...(options.defaultPath ? { defaultPath: options.defaultPath } : {}),
      ...extensionsOf(options)
    }
  })
}
function extensionsOf(options: OpenDialogOptions): { extensions?: string[] } {
  return options.filters?.length
    ? { extensions: options.filters.flatMap((filter) => filter.extensions) }
    : {}
}
type MessageBoxOptions = {
  message?: string
  detail?: string
  title?: string
  buttons?: string[]
  cancelId?: number
  type?: string
}
function cancelResponse(options: MessageBoxOptions): number {
  return options.cancelId ?? Math.max(0, (options.buttons?.length ?? 1) - 1)
}
const MESSAGE_BOX_KINDS = new Set(['info', 'warning', 'error', 'question'])
function dialogOptions(first: unknown, second: unknown): OpenDialogOptions {
  return (second ?? first ?? {}) as OpenDialogOptions
}
export const dialog = {
  showOpenDialog: async (first: unknown, second?: unknown) => {
    const filePaths = await pickPaths(dialogOptions(first, second)).catch(() => [])
    return { canceled: filePaths.length === 0, filePaths }
  },
  // A synchronous native panel would block knotportd's event loop for every client.
  showOpenDialogSync: () => undefined,
  showSaveDialog: async (first: unknown, second?: unknown) => {
    const options = dialogOptions(first, second)
    const filePath = await requestDesktopNative<string | null>('dialog_save_path', {
      options: {
        ...(options.title ? { title: options.title } : {}),
        ...(options.defaultPath ? { defaultPath: options.defaultPath } : {}),
        ...extensionsOf(options)
      }
    }).catch(() => null)
    return { canceled: !filePath, filePath: filePath ?? undefined }
  },
  showSaveDialogSync: () => undefined,
  // A failed or missing native box answers with the cancel button, never the destructive one.
  showMessageBox: async (first: unknown, second?: unknown) => {
    const options = (second ?? first ?? {}) as MessageBoxOptions
    const buttons = options.buttons?.length ? options.buttons : ['OK']
    const response = await requestDesktopNative<number>('dialog_message_box', {
      options: {
        message: options.message ?? options.title ?? '',
        ...(options.detail ? { detail: options.detail } : {}),
        buttons,
        ...(options.type && MESSAGE_BOX_KINDS.has(options.type) ? { kind: options.type } : {})
      }
    }).catch(() => cancelResponse(options))
    return {
      response: typeof response === 'number' ? response : cancelResponse(options),
      checkboxChecked: false
    }
  },
  showMessageBoxSync: (first: unknown, second?: unknown) =>
    cancelResponse((second ?? first ?? {}) as MessageBoxOptions),
  showErrorBox: (title: string, content: string) =>
    console.error(`[electron-shim] ${title}: ${content}`),
  showCertificateTrustDialog: () => Promise.resolve()
}

// ── Notification ──
let notificationSeq = 0
export class Notification extends EventEmitter {
  static isSupported(): boolean {
    return true
  }
  private readonly id = `knotportd-${++notificationSeq}`
  constructor(
    private readonly options: {
      title?: string
      body?: string
      subtitle?: string
      silent?: boolean
    } = {}
  ) {
    super()
  }
  show(): void {
    sendDesktopNative('notification_show', {
      id: this.id,
      title: this.options.title ?? 'Knotport',
      body: this.options.body ?? '',
      ...(this.options.subtitle ? { subtitle: this.options.subtitle } : {}),
      sound: this.options.silent ? null : 'default'
    })
    this.emit('show')
  }
  close(): void {
    this.emit('close')
  }
}
