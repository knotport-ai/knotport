import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { shouldQuitWhenAllWindowsClosed } from '../../../../src/main/startup/quit/window-all-closed-quit-policy.ts'
import { shownWait } from './public-mac-exit-harness.mjs'

const MINUTE = 60_000

export function registerBackgroundTests({
  setup,
  tick,
  browser,
  electron,
  electronUpdater,
  nativeUpdater,
  info,
  isWorkIntakeHeld
}) {
  const { app, powerMonitor } = electron
  const count = (name) => browser.events.filter((event) => event === name).length
  const offline = () => new Error('net::ERR_INTERNET_DISCONNECTED')

  /** A signed stable build whose updates install by themselves, right after its startup check. */
  async function start(t, options) {
    t.mock.method(Math, 'random', () => 0)
    const updater = setup(t, { mode: () => 'auto', signed: true, ...options })
    app.quit = () => {
      let held = false
      app.emit('before-quit', { preventDefault: () => (held = true) })
      browser.events.push(held ? 'quit-held' : 'exit')
    }
    t.after(() => delete app.quit)
    electronUpdater.quitAndInstall = () => {
      browser.events.push(electronUpdater.autoRunAppAfterInstall ? 'install-reopen' : 'install')
      if (!electronUpdater.autoRunAppAfterInstall) {
        app.quit()
      }
    }
    return updater
  }

  /** Keeps the transfer open until the test finishes or fails it. */
  function holdDownload() {
    const finish = electronUpdater.downloadUpdate
    let settle
    electronUpdater.downloadUpdate = () => {
      browser.events.push('download')
      return new Promise((resolve, reject) => {
        settle = {
          finish: () => {
            electronUpdater.downloadUpdate = finish
            electronUpdater.emit('update-downloaded', { ...info })
            resolve()
          },
          fail: (error) => {
            electronUpdater.emit('error', error)
            reject(error)
          }
        }
      })
    }
    return { finish: () => settle.finish(), fail: (error) => settle.fail(error) }
  }

  const failDownloads = (error) => {
    electronUpdater.downloadUpdate = async () => {
      browser.events.push('download')
      electronUpdater.emit('error', error())
      throw error()
    }
  }

  function record(t) {
    const statuses = []
    const listen = (_event, status) => statuses.push(status)
    electron.ipcRenderer.on('updater:status', listen)
    t.after(() => electron.ipcRenderer.off('updater:status', listen))
    return statuses
  }

  test('a signed stable build downloads by itself and never restarts while idle', async (t) => {
    const updater = await start(t)
    const statuses = record(t)
    await flush()
    await tick(t, 0)
    assert.equal(count('download'), 1)
    assert.equal(electronUpdater.autoDownload, false)
    assert.equal(electronUpdater.autoInstallOnAppQuit, false)
    const ready = updater.getUpdateStatus()
    assert.deepEqual(
      [ready.state, ready.version, ready.automaticDownload, ready.restartWhenIdle],
      ['downloaded', info.version, true, undefined]
    )
    await tick(t, 24 * 60 * MINUTE)
    app.emit('browser-window-focus')
    powerMonitor.emit('resume')
    await tick(t, 24 * 60 * MINUTE)
    assert.equal(updater.getUpdateStatus(), ready)
    assert.deepEqual(
      browser.events.filter((event) => !['lookup', 'manifest', 'download'].includes(event)),
      []
    )
    assert.equal(count('download'), 1)
    // Nothing on the way may raise the card or a notification.
    for (const status of statuses.filter(({ state }) => !['checking', 'idle'].includes(state))) {
      assert.equal(status.automaticDownload, true, JSON.stringify(status))
    }
    assert.deepEqual(
      browser.diagnostics.find(({ event }) => event === 'public_download_verified'),
      {
        event: 'public_download_verified',
        version: info.version,
        downloadIntent: 'background',
        digest: info.files[0].sha512,
        origin: 'github'
      }
    )
  })

  test('quitting installs a background download without reopening', async (t) => {
    const updater = await start(t)
    await flush()
    await tick(t, 0)
    app.quit()
    assert.equal(updater.getUpdateStatus().exitInstall, 'quit')
    assert.equal(isWorkIntakeHeld(), false)
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    assert.equal(isWorkIntakeHeld(), true)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('install-reopen'), 0)
    assert.equal(count('exit'), 1)
  })

  for (const confirmed of [true, false]) {
    const outcome = confirmed
      ? 'a later quit installs it'
      : 'an unconfirmed close is never installed over'
    test(`closing the last window keeps the update ready, and ${outcome}`, async (t) => {
      const updater = await start(t)
      await flush()
      await tick(t, 0)
      browser.closeWindow(confirmed)
      const session = { isQuitting: false, isServeMode: false, hasOpenedMainWindow: true }
      assert.equal(shouldQuitWhenAllWindowsClosed({ platform: 'darwin', ...session }), false)
      await tick(t, 24 * 60 * MINUTE)
      assert.equal(updater.getUpdateStatus().state, 'downloaded')
      assert.equal(count('stage') + count('exit'), 0)
      app.quit()
      await tick(t, 100)
      nativeUpdater.emit('update-downloaded')
      await tick(t, 0)
      assert.equal(count('install'), confirmed ? 1 : 0)
      assert.equal(count('install-reopen'), 0)
      assert.equal(count('exit'), 1)
    })
  }

  test('Restart to update installs a background download and reopens once', async (t) => {
    const updater = await start(t)
    await flush()
    await tick(t, 0)
    updater.quitAndInstall('manual')
    updater.quitAndInstall('manual')
    await tick(t, 100)
    nativeUpdater.emit('update-downloaded')
    nativeUpdater.emit('update-downloaded')
    await tick(t, 120_000)
    assert.equal(count('stage'), 1)
    assert.equal(count('install-reopen'), 1)
    assert.equal(count('install'), 0)
  })

  test('Restart to update waits for running work and can be cancelled', async (t) => {
    const updater = await start(t)
    await flush()
    await tick(t, 0)
    browser.busy = true
    updater.quitAndInstall('manual')
    await tick(t, 0)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(updater.getUpdateStatus().automaticDownload, undefined)
    updater.cancelPublicUpdateRestart()
    browser.busy = false
    await tick(t, 24 * 60 * MINUTE)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    assert.equal(count('stage'), 0)
  })

  test('Restart to update waits for work that starts right after the click', async (t) => {
    const updater = await start(t)
    await flush()
    await tick(t, 0)
    updater.quitAndInstall('manual')
    browser.busy = true
    await tick(t, 100)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(count('stage'), 0)
  })

  test('Restart now skips running work only for a restart that already waits', async (t) => {
    const updater = await start(t)
    await flush()
    await tick(t, 0)
    const ready = updater.getUpdateStatus()
    updater.restartNow(shownWait(ready))
    await tick(t, 6000)
    assert.equal(updater.getUpdateStatus(), ready)
    browser.busy = true
    updater.quitAndInstall('manual')
    await tick(t, 200)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(count('stage'), 0)
    updater.restartNow(shownWait(updater.getUpdateStatus()))
    await tick(t, 200)
    assert.equal(count('stage'), 1)
  })

  test('Cancel during a taken-over download leaves the update ready and never restarts', async (t) => {
    for (const mode of ['auto', 'notify', 'off']) {
      await t.test(mode, async (sub) => {
        const updater = await start(sub, { mode: () => mode })
        const download = holdDownload()
        await flush()
        if (mode !== 'auto') {
          updater.checkForUpdatesFromMenu()
          await flush()
        }
        updater.downloadUpdate()
        assert.equal(updater.getUpdateStatus().state, 'downloading')
        updater.cancelPublicUpdateRestart()
        download.finish()
        await tick(sub, 24 * 60 * MINUTE)
        const ready = updater.getUpdateStatus()
        assert.deepEqual([ready.state, ready.restartWhenIdle], ['downloaded', undefined])
        assert.equal(ready.automaticDownload, mode === 'auto' ? true : undefined)
        assert.equal(count('stage') + count('exit'), 0)
        app.quit()
        await tick(sub, 100)
        assert.equal(count('stage'), 1)
      })
    }
  })

  test('an archive other than the approved one never installs, and a retry checks again', async (t) => {
    const updater = await start(t)
    const download = electronUpdater.downloadUpdate
    electronUpdater.downloadUpdate = async () => {
      browser.events.push('download')
      const [file] = info.files
      electronUpdater.emit('update-downloaded', {
        ...info,
        files: [{ ...file, sha512: Buffer.alloc(64, 1).toString('base64') }]
      })
    }
    await flush()
    await tick(t, 0)
    assert.equal(updater.getUpdateStatus().state, 'error')
    assert.ok(browser.diagnostics.some(({ event }) => event === 'public_download_digest_mismatch'))
    app.quit()
    updater.quitAndInstall('manual')
    await tick(t, 200)
    assert.equal(count('exit'), 1)
    assert.equal(count('stage'), 0)
    electronUpdater.downloadUpdate = download
    const manifests = count('manifest')
    updater.downloadUpdate()
    assert.equal(count('download'), 1)
    await flush()
    await tick(t, 0)
    assert.equal(count('manifest'), manifests + 1)
    assert.equal(count('download'), 2)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
  })

  test('quitting during the download leaves at once', async (t) => {
    await start(t)
    const download = holdDownload()
    await flush()
    assert.equal(count('download'), 1)
    app.quit()
    assert.equal(count('quit-held'), 0)
    assert.equal(count('exit'), 1)
    download.finish()
    await tick(t, 24 * 60 * MINUTE)
    assert.equal(count('stage'), 0)
  })

  test('one download runs however many checks ask for it', async (t) => {
    const updater = await start(t)
    const download = holdDownload()
    await flush()
    for (let round = 0; round < 4; round++) {
      await tick(t, 30 * MINUTE)
      app.emit('browser-window-focus')
      powerMonitor.emit('resume')
      updater.applyAutomaticUpdatesSetting()
      await flush()
    }
    assert.equal(count('download'), 1)
    download.finish()
    electronUpdater.emit('update-downloaded', { ...info })
    electronUpdater.emit('update-downloaded', { ...info })
    await tick(t, 6000)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
    assert.equal(count('stage'), 0)
  })

  for (const mode of ['off', 'notify']) {
    test(`changing updates to ${mode} during the download drops it when it ends`, async (t) => {
      let current = 'auto'
      const updater = await start(t, { mode: () => current })
      const download = holdDownload()
      await flush()
      current = mode
      updater.applyAutomaticUpdatesSetting()
      assert.equal(updater.getUpdateStatus().state, 'downloading')
      download.finish()
      await tick(t, 0)
      assert.equal(updater.getUpdateStatus().state, 'available')
      assert.equal(
        updater.getUpdateStatus().automaticDownload,
        mode === 'notify' ? undefined : true
      )
      app.quit()
      await tick(t, 200)
      assert.equal(count('exit'), 1)
      assert.equal(count('stage'), 0)
      current = 'auto'
      updater.applyAutomaticUpdatesSetting()
      await flush()
      await tick(t, 0)
      assert.equal(updater.getUpdateStatus().state, 'downloaded')
      assert.equal(count('download'), 1 + 1)
    })

    test(`changing updates to ${mode} drops a ready background download`, async (t) => {
      let current = 'auto'
      const updater = await start(t, { mode: () => current })
      await flush()
      await tick(t, 0)
      assert.equal(updater.getUpdateStatus().state, 'downloaded')
      current = mode
      updater.applyAutomaticUpdatesSetting()
      assert.equal(updater.getUpdateStatus().state, 'available')
      app.quit()
      await tick(t, 200)
      assert.equal(count('exit'), 1)
      assert.equal(count('stage'), 0)
    })
  }

  test('turning updates off keeps a restart someone already asked for', async (t) => {
    let current = 'auto'
    const updater = await start(t, { mode: () => current })
    await flush()
    await tick(t, 0)
    browser.busy = true
    updater.quitAndInstall('manual')
    current = 'off'
    updater.applyAutomaticUpdatesSetting()
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    browser.busy = false
    await tick(t, 5000)
    await tick(t, 100)
    assert.equal(count('stage'), 1)
  })

  test('Update and restart takes over a background download that is running', async (t) => {
    const updater = await start(t)
    const download = holdDownload()
    await flush()
    updater.downloadUpdate()
    assert.equal(updater.getUpdateStatus().state, 'downloading')
    assert.equal(updater.getUpdateStatus().automaticDownload, undefined)
    download.finish()
    await tick(t, 0)
    await tick(t, 100)
    assert.equal(count('download'), 1)
    assert.equal(count('stage'), 1)
  })

  test('a failure someone waits for is reported, not retried quietly', async (t) => {
    const updater = await start(t)
    const download = holdDownload()
    await flush()
    updater.downloadUpdate()
    download.fail(offline())
    await flush()
    assert.equal(updater.getUpdateStatus().state, 'error')
    assert.equal(updater.getUpdateStatus().automaticDownload, undefined)
  })

  test('network failures stay quiet and wait 5, 10, 20, then 30 minutes', async (t) => {
    const updater = await start(t)
    failDownloads(offline)
    const statuses = record(t)
    await flush()
    await tick(t, 0)
    let downloads = 1
    for (const minutes of [5, 10, 20, 30, 30]) {
      assert.equal(count('download'), downloads)
      assert.equal(updater.getUpdateStatus().state, 'available')
      assert.equal(updater.getUpdateStatus().automaticDownload, true)
      await tick(t, minutes * MINUTE - 1)
      // Coming back to the window must not cut the wait short.
      app.emit('browser-window-focus')
      powerMonitor.emit('resume')
      updater.applyAutomaticUpdatesSetting()
      await flush()
      assert.equal(count('download'), downloads)
      await tick(t, 1)
      await flush()
      downloads += 1
    }
    assert.equal(count('download'), downloads)
    assert.equal(
      statuses.some(({ state }) => state === 'error'),
      false
    )
  })

  test('the wait between attempts is spread by up to a minute', async (t) => {
    await start(t)
    Math.random.mock.mockImplementation(() => 0.5)
    failDownloads(offline)
    await flush()
    await tick(t, 0)
    await tick(t, 5 * MINUTE + 30_000 - 1)
    assert.equal(count('download'), 1)
    await tick(t, 1)
    await flush()
    assert.equal(count('download'), 2)
  })

  test('a manual check retries at once', async (t) => {
    const updater = await start(t)
    failDownloads(offline)
    await flush()
    await tick(t, 0)
    assert.equal(count('download'), 1)
    updater.checkForUpdatesFromMenu()
    await flush()
    await tick(t, 0)
    assert.equal(count('download'), 2)
  })

  test('a damaged archive waits for a new manifest or a manual check', async (t) => {
    const updater = await start(t, { bytes: Buffer.from('tampered fixture') })
    await flush()
    await tick(t, 0)
    const status = updater.getUpdateStatus()
    assert.deepEqual(
      [status.state, status.failurePhase, status.automaticDownload],
      ['error', 'download', true]
    )
    await tick(t, 24 * 60 * MINUTE)
    app.emit('browser-window-focus')
    await flush()
    assert.equal(count('download'), 1)
    assert.equal(count('stage'), 0)
    // The corrected release carries another digest, so the next routine check fetches it.
    const corrected = {
      ...info,
      files: [{ ...info.files[0], sha512: Buffer.alloc(64, 1).toString('base64') }]
    }
    electronUpdater.checkForUpdates = async () => ({
      isUpdateAvailable: true,
      updateInfo: corrected
    })
    electronUpdater.downloadUpdate = async () => {
      browser.events.push('download')
      electronUpdater.emit('update-downloaded', corrected)
    }
    await tick(t, 30 * MINUTE)
    await flush()
    assert.equal(count('download'), 2)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
  })

  test('a manual check retries a damaged archive', async (t) => {
    const updater = await start(t, { bytes: Buffer.from('tampered fixture') })
    await flush()
    await tick(t, 0)
    updater.checkForUpdatesFromMenu()
    await flush()
    await tick(t, 0)
    assert.equal(count('download'), 2)
    assert.equal(updater.getUpdateStatus().state, 'error')
  })

  for (const [build, options] of Object.entries({
    'an unsigned build': { signed: false },
    'a development build': { packaged: false },
    'an Intel Mac': { arch: 'x64' },
    Windows: { platform: 'win32', arch: 'x64' },
    Linux: { platform: 'linux', arch: 'x64' }
  })) {
    test(`${build} never downloads by itself, whatever the setting says`, async (t) => {
      const updater = await start(t, options)
      await flush()
      await tick(t, 0)
      assert.equal(updater.supportsBackgroundInstall(), false)
      updater.checkForUpdatesFromMenu()
      await flush()
      updater.applyAutomaticUpdatesSetting()
      app.emit('browser-window-focus')
      await tick(t, 24 * 60 * MINUTE)
      assert.equal(count('download'), 0)
      assert.equal(count('stage'), 0)
      assert.notEqual(electronUpdater.autoDownload, true)
      assert.notEqual(electronUpdater.autoInstallOnAppQuit, true)
      app.quit()
      assert.equal(count('exit'), 1)
    })
  }

  test('a last update that never applied is settled once per launch', async (t) => {
    await start(t)
    assert.equal(browser.settled, 1)
  })
}
