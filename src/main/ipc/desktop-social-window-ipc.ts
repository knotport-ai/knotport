import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { getTrustedUIRendererWebContents } from './ui'
import { withDesktopSocialSession } from '../people/desktop-social-session-fence'

export function desktopSocialWindowIpc(currentSession: () => object): IpcHandleRegistrar {
  return {
    handle(channel, listener) {
      ipcMain.handle(channel, (event, ...args) => {
        const frame = event.senderFrame
        return withDesktopSocialSession(
          currentSession,
          () =>
            frame != null &&
            event.sender === getTrustedUIRendererWebContents() &&
            frame === event.sender.mainFrame,
          () => listener(event, ...args)
        )
      })
    }
  }
}
