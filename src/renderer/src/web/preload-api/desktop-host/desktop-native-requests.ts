// knotportd's Electron-style handlers ask this window to run a shell command (dialog, notification,
// Dock badge, menu, open URL); the window runs it and answers on desktopHost:nativeReply.
import { invokeTauriNative } from '../local-desktop/tauri-local-desktop'
import {
  DESKTOP_NATIVE_REPLY_CHANNEL,
  DESKTOP_NATIVE_REQUEST_CHANNEL
} from '../../../../../shared/desktop-host/desktop-native-request-channels'
import { desktopIpc, onDesktopIpc } from './desktop-host-ipc'

// Only the commands Electron-side shims ask for; anything else is refused, not run.
const ALLOWED_COMMANDS: ReadonlySet<string> = new Set([
  'shell_open_url',
  'shell_open_path',
  'shell_reveal_in_finder',
  'dialog_pick_paths',
  'dialog_message_box',
  'dialog_save_path',
  'app_relaunch',
  'app_quit',
  'window_set_appearance',
  'notification_show',
  'dock_set_badge',
  'menu_popup',
  'window_minimize',
  'window_toggle_maximize',
  'window_close'
])

let started = false

export function startDesktopNativeRequests(): void {
  if (started) {
    return
  }
  started = true
  onDesktopIpc(DESKTOP_NATIVE_REQUEST_CHANNEL, (_event, request: unknown) => {
    if (!request || typeof request !== 'object') {
      return
    }
    const { requestId, command, args } = request as {
      requestId?: unknown
      command?: unknown
      args?: unknown
    }
    if (typeof requestId !== 'string' || typeof command !== 'string') {
      return
    }
    const reply = (payload: { ok: boolean; value?: unknown; error?: string }): void => {
      void desktopIpc
        .invoke(DESKTOP_NATIVE_REPLY_CHANNEL, { requestId, ...payload })
        .catch(() => undefined)
    }
    if (!ALLOWED_COMMANDS.has(command)) {
      reply({ ok: false, error: `desktop_native_command_refused:${command}` })
      return
    }
    void invokeTauriNative(command, (args ?? {}) as Record<string, unknown>).then((result) =>
      reply(result.ok ? { ok: true, value: result.value } : { ok: false, error: result.error })
    )
  })
}
