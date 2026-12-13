// @protected-copy scope=file
import { app, dialog, ipcMain, Menu, MenuItem } from 'electron'
import { prepareEarlyMainUiLanguage, translateMain } from '../../i18n/main-i18n'
import type { AttachedDesktopOwner } from '../../core-desktop/desktop-owner-window'
import { registerAttachedDesktopRuntimeIpc } from '../../ipc/attached-desktop-runtime'
import { createMainWindow, loadMainWindow } from '../../window/createMainWindow'
import { isBackgroundLaunch } from '../../window/activation/foreground-activation-policy'

let runtimeIpc: ReturnType<typeof registerAttachedDesktopRuntimeIpc> | undefined

export async function startAttachedMainWindow(connection: AttachedDesktopOwner): Promise<void> {
  connection.requireCurrent()
  await app.whenReady()
  if (connection.detachSignIn && !isBackgroundLaunch()) {
    await prepareEarlyMainUiLanguage()
  }
  connection.requireCurrent()
  runtimeIpc ??= registerAttachedDesktopRuntimeIpc(ipcMain)
  const window = createMainWindow(null, { deferLoad: true, attachedDesktop: true })
  runtimeIpc.bindWindow(window.webContents, connection)
  if (connection.detachSignIn && !isBackgroundLaunch()) {
    const detach = connection.detachSignIn
    const menu =
      Menu.getApplicationMenu() ??
      Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
    const openAnother = connection.openAnotherAccountWindow
    if (openAnother) {
      const addAccount = new MenuItem({
        label: translateMain('settings.knotportAccount.addAnotherAccount', 'Add another account'),
        click: () => {
          try {
            connection.requireCurrent()
          } catch {
            return
          }
          void openAnother().catch(() => {
            if (!window.isDestroyed()) {
              void dialog.showMessageBox(window, {
                type: 'warning',
                message: translateMain('startupFailure.title', 'Knotport could not start')
              })
            }
          })
        }
      })
      menu.items[0]?.submenu?.append(addAccount)
    }
    const signOut = new MenuItem({
      label: translateMain('startupAttachment.signOut', 'Sign out of Knotport'),
      click: async () => {
        signOut.enabled = false
        try {
          const { response } = await dialog.showMessageBox(window, {
            type: 'question',
            message: translateMain('startupAttachment.signOutConfirm', 'Sign out of Knotport?'),
            buttons: [
              translateMain('startupAttachment.signOutButton', 'Sign out'),
              translateMain('common.cancel', 'Cancel')
            ],
            defaultId: 1,
            cancelId: 1
          })
          if (response === 0 && !window.isDestroyed()) {
            try {
              await detach()
            } catch {
              await dialog.showMessageBox(window, {
                type: 'warning',
                message: translateMain(
                  'startupAttachment.signOutFailed',
                  'Knotport could not finish signing out.'
                )
              })
            } finally {
              window.close()
            }
          }
        } finally {
          signOut.enabled = true
        }
      }
    })
    menu.items[0]?.submenu?.append(signOut)
    Menu.setApplicationMenu(menu)
  }
  loadMainWindow(window)
}
