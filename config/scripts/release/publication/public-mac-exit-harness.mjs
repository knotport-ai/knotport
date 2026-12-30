import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'

/** The wait for running work that a status names, as a Restart now shown for that status sends it. */
export const shownWait = ({ restartWaitId, version }) => ({ id: restartWaitId, version })

/** Quits that behave like Electron's, windows that answer the save, and an update ready to install. */
export function createExitHarness({
  setup,
  offer,
  tick,
  browser,
  electron,
  electronUpdater,
  ipcMain,
  installNativeUnloadCoordinator,
  trackEditableWindow
}) {
  const { app } = electron

  /** Opens another editable window; `answer` decides whether it saves, refuses or never replies. */
  function openWindow(t, answer) {
    const frame = {
      send: (event, requestId) => {
        if (event === 'app:native-unload-canceled') {
          browser.events.push('window-released')
          return
        }
        assert.equal(event, 'app:prepare-native-unload')
        browser.events.push('window-checkpoint')
        const reply = answer()
        if (reply !== null) {
          const from = { sender: webContents, senderFrame: frame }
          ipcMain.emit('app:native-unload-received', from, requestId)
          ipcMain.emit('app:native-unload-prepared', from, { requestId, ok: reply })
        }
      }
    }
    const webContents = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      isCrashed: () => false,
      mainFrame: frame,
      send: frame.send
    })
    const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents })
    installNativeUnloadCoordinator(win)
    trackEditableWindow(win, { holdsDocuments: false })
    t.after(() => win.emit('closed'))
    return win
  }

  // Mirrors Electron: a quit exits unless a before-quit listener vetoes it.
  function setupExit(t) {
    const updater = setup(t)
    app.quit = () => {
      let held = false
      app.emit('before-quit', { preventDefault: () => (held = true) })
      browser.events.push(held ? 'quit-held' : 'exit')
    }
    t.after(() => delete app.quit)
    // MacUpdater reopens the app only while autoRunAppAfterInstall is set.
    electronUpdater.quitAndInstall = () => {
      browser.events.push(electronUpdater.autoRunAppAfterInstall ? 'install-reopen' : 'install')
      if (!electronUpdater.autoRunAppAfterInstall) {
        app.quit()
      }
    }
    return updater
  }

  /** Running work holds the requested restart; it ends right before the quit unless it keeps on. */
  async function downloaded(t, { busy = false } = {}) {
    const updater = setupExit(t)
    browser.busy = true
    await offer(updater, true)
    updater.downloadUpdate()
    await tick(t, 0)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(browser.events.includes('stage'), false)
    browser.busy = busy
    return updater
  }

  const count = (name) => browser.events.filter((event) => event === name).length

  /** Keeps the install from being recorded until the returned function runs. */
  function holdRecord() {
    let finish
    const held = new Promise((resolve) => (finish = resolve))
    browser.recording = () => held
    return finish
  }

  return { openWindow, setupExit, downloaded, count, holdRecord }
}
