import type {
  TauriClipboardImagePng,
  TauriClipboardPasteSnapshot,
  TauriTransport
} from './tauri-transport-types'

export type TauriInvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>

export type TauriEventApiLike = {
  listen: <T = unknown>(
    eventName: string,
    handler: (event: { payload: T }) => void
  ) => Promise<() => void>
}

export function createTauriDesktopSubBridges(
  requireInvoke: () => TauriInvokeFn,
  getEventApi: () => TauriEventApiLike | null
): Pick<TauriTransport, 'clipboard' | 'events' | 'updater'> {
  return {
    clipboard: {
      readText: async () => requireInvoke()<string>('clipboard_read_text'),
      writeText: async (text) => {
        await requireInvoke()('clipboard_write_text', { text })
      },
      hasImage: async () => requireInvoke()<boolean>('clipboard_has_image'),
      readImagePng: async () =>
        requireInvoke()<TauriClipboardImagePng | null>('clipboard_read_image_png'),
      writeImagePng: async (pngBase64) => {
        await requireInvoke()('clipboard_write_image_png', { pngBase64 })
      },
      readPasteSnapshot: async (includeImageProbe = true) =>
        requireInvoke()<TauriClipboardPasteSnapshot>('clipboard_read_paste_snapshot', {
          includeImageProbe
        }),
      performNativeEditAction: async (action) => {
        await requireInvoke()('window_perform_native_edit_action', { action })
      }
    },
    events: {
      listen: <T = unknown>(eventName: string, handler: (payload: T) => void) => {
        let active = true
        let unlisten: (() => void) | null = null
        let pollTimer: ReturnType<typeof setTimeout> | null = null

        const attach = (): void => {
          if (!active) {
            return
          }
          const eventApi = getEventApi()
          if (!eventApi) {
            pollTimer = setTimeout(attach, 25)
            return
          }
          void eventApi
            .listen<T>(eventName, (event) => {
              if (active) {
                handler(event.payload)
              }
            })
            .then((dispose) => {
              if (!active) {
                dispose()
              } else {
                unlisten = dispose
              }
            })
            .catch(() => {})
        }

        attach()
        return () => {
          active = false
          if (pollTimer !== null) {
            clearTimeout(pollTimer)
            pollTimer = null
          }
          if (unlisten) {
            unlisten()
            unlisten = null
          }
        }
      }
    },
    updater: {
      getVersion: async () => requireInvoke()<string>('updater_get_version'),
      getStatus: async () => requireInvoke()<unknown>('updater_get_status'),
      check: async (options) => {
        await requireInvoke()('updater_check', { options: options ?? null })
      },
      download: async () => {
        await requireInvoke()('updater_download')
      },
      quitAndInstall: async () => {
        await requireInvoke()('updater_quit_and_install')
      },
      dismissAvailableUpdate: async () => {
        await requireInvoke()('updater_dismiss_available_update')
      }
    }
  }
}
