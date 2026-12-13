// Typed wrappers for the Tauri shell's native commands (src-tauri/src/native_shell.rs).
// Every desktop feature that needs the OS goes through here; callers treat a rejection as unsupported.

type TauriInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type TauriListen = (
  event: string,
  handler: (event: { payload: unknown }) => void
) => Promise<() => void>

type TauriGlobal = {
  __TAURI__?: { core?: { invoke?: TauriInvoke }; event?: { listen?: TauriListen } }
}

function tauri(): TauriGlobal['__TAURI__'] | undefined {
  return typeof window === 'undefined' ? undefined : (window as unknown as TauriGlobal).__TAURI__
}

function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const call = tauri()?.core?.invoke
  return call ? call<T>(command, args) : Promise.reject(new Error('tauri_shell_unavailable'))
}

/** Subscribes to a shell event; the returned function unsubscribes, even before the listener is ready. */
function listen(event: string, handler: (payload: unknown) => void): () => void {
  const subscribe = tauri()?.event?.listen
  if (!subscribe) {
    return () => {}
  }
  let unlisten: (() => void) | null = null
  let cancelled = false
  void subscribe(event, (message) => handler(message.payload)).then((stop) => {
    if (cancelled) {
      stop()
    } else {
      unlisten = stop
    }
  })
  return () => {
    cancelled = true
    unlisten?.()
  }
}

export type TauriPickPathsOptions = {
  directories?: boolean
  files?: boolean
  multiple?: boolean
  title?: string
  defaultPath?: string
  extensions?: string[]
}

export type TauriNotificationPermission = 'granted' | 'denied' | 'notDetermined'

export type TauriPopupMenuItem = {
  id?: string
  label?: string
  enabled?: boolean
  checked?: boolean
  separator?: boolean
  submenu?: TauriPopupMenuItem[]
}

export const tauriNativeShell = {
  /** http, https, mailto and System Settings links only. */
  openUrl: (url: string) => invoke<void>('shell_open_url', { url }),
  openPath: (path: string) => invoke<void>('shell_open_path', { path }),
  revealInFinder: (path: string) => invoke<void>('shell_reveal_in_finder', { path }),
  openInEditor: (path: string, app?: string) =>
    invoke<void>('shell_open_in_editor', { path, app: app ?? null }),
  pickPaths: (options: TauriPickPathsOptions) =>
    invoke<string[]>('dialog_pick_paths', {
      options: { files: true, directories: false, multiple: false, ...options }
    }),
  showNotification: (request: {
    id: string
    title: string
    body: string
    subtitle?: string
    sound?: boolean
  }) => invoke<boolean>('notification_show', { request }),
  notificationPermission: () => invoke<TauriNotificationPermission>('notification_permission'),
  requestNotificationPermission: () =>
    invoke<TauriNotificationPermission>('notification_request_permission'),
  onNotificationClicked: (handler: (id: string) => void) =>
    listen('notification:clicked', (payload) => {
      const id = (payload as { id?: unknown } | null)?.id
      if (typeof id === 'string') {
        handler(id)
      }
    }),
  setDockBadge: (label: string | null) => invoke<void>('dock_set_badge', { label }),
  listFontFamilies: () => invoke<string[]>('fonts_list_families'),
  setAppIcon: (pngBase64: string | null) => invoke<void>('app_set_icon', { pngBase64 }),
  popupMenu: (items: TauriPopupMenuItem[], x: number, y: number) =>
    invoke<string | null>('menu_popup', { items, x, y }),
  minimizeWindow: () => invoke<void>('window_minimize'),
  toggleMaximizeWindow: () => invoke<void>('window_toggle_maximize'),
  isWindowMaximized: () => invoke<boolean>('window_is_maximized'),
  closeWindow: () => invoke<void>('window_close'),
  /** Native vibrancy turns off in full screen and back on after it. */
  onSidebarVibrancyChanged: (handler: (active: boolean) => void) =>
    listen('ui:sidebarVibrancyChanged', (payload) => {
      if (typeof payload === 'boolean') {
        handler(payload)
      }
    }),
  /** Resolves the pressed button's index. */
  messageBox: (options: {
    message: string
    detail?: string
    buttons?: string[]
    kind?: 'info' | 'warning' | 'error' | 'question'
  }) => invoke<number>('dialog_message_box', { options: { buttons: [], ...options } }),
  pickSavePath: (options: { title?: string; defaultPath?: string; extensions?: string[] }) =>
    invoke<string | null>('dialog_save_path', { options }),
  copyFilesToClipboard: (paths: string[]) => invoke<boolean>('clipboard_write_files', { paths }),
  keyboardLayoutSnapshot: () => invoke<unknown>('keyboard_layout_snapshot'),
  setAppearance: (theme: 'dark' | 'light' | 'system') =>
    invoke<void>('window_set_appearance', { theme }),
  relaunch: () => invoke<void>('app_relaunch'),
  quit: () => invoke<void>('app_quit'),
  takePendingDeepLinks: () => invoke<string[]>('deep_link_take_pending'),
  onDeepLinks: (handler: (urls: string[]) => void) =>
    listen('deep-link:open', (payload) => {
      const urls = (payload as { urls?: unknown } | null)?.urls
      if (Array.isArray(urls)) {
        handler(urls.filter((url): url is string => typeof url === 'string'))
      }
    })
}

let localEnvironmentId: string | null = null

/** The paired environment that is Tauri's own knotportd: its paths are on this computer. */
export function setTauriLocalEnvironmentId(id: string | null): void {
  localEnvironmentId = id
}

/** Whether a path's owner is this computer, so the shell may open it. */
export function isTauriThisComputerHost(ownerHostId: string | null | undefined): boolean {
  if (!ownerHostId || ownerHostId === 'local') {
    return true
  }
  return localEnvironmentId !== null && ownerHostId === `runtime:${localEnvironmentId}`
}
