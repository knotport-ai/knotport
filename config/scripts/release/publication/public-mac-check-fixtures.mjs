import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'

const MINUTE = 60_000

export function registerCheckTests({ setup, tick, browser, electronUpdater, fakes, info, zip }) {
  const count = (name) => browser.events.filter((event) => event === name).length
  const focus = async (t) => {
    fakes.electron.app.emit('browser-window-focus')
    await tick(t, 0)
  }
  const wake = async (t) => {
    fakes.electron.powerMonitor.emit('resume')
    await tick(t, 0)
  }
  const start = async (t, options) => {
    t.mock.method(Math, 'random', () => 0)
    const updater = setup(t, { mode: () => 'notify', ...options })
    await flush()
    return updater
  }

  /** Makes a newer version the latest release, as a publication would. */
  function publish(version, { missing } = {}) {
    const originalFetch = browser.fetch
    browser.fetch = async (url) => {
      const release = JSON.parse(
        (await (await originalFetch(url)).text()).replaceAll(info.version, version)
      )
      release.assets = release.assets.filter(({ name }) => !missing || !name.includes(missing))
      return Response.json(release)
    }
    electronUpdater.setFeedURL = (options) => assert.ok(options.url.endsWith(`/v${version}`))
    electronUpdater.checkForUpdates = async () => {
      browser.events.push('manifest')
      return {
        isUpdateAvailable: true,
        updateInfo: {
          ...info,
          version,
          files: [{ ...info.files[0], url: zip.replace(info.version, version) }]
        }
      }
    }
  }

  function goOffline() {
    const online = browser.fetch
    browser.fetch = async () => {
      browser.events.push('lookup')
      throw new Error('offline')
    }
    return () => {
      browser.fetch = online
    }
  }

  test('startup looks for an update even right after an earlier check', async (t) => {
    const updater = await start(t, { last: 0 })
    assert.equal(count('lookup'), 1)
    assert.equal(updater.getUpdateStatus().state, 'available')
  })

  test('checks again every 30 minutes, spread by a small random delay', async (t) => {
    await start(t)
    await tick(t, 30 * MINUTE - 1)
    assert.equal(count('lookup'), 1)
    Math.random.mock.mockImplementation(() => 0.5)
    await tick(t, 1)
    assert.equal(count('lookup'), 2)
    await tick(t, 31 * MINUTE - 1)
    assert.equal(count('lookup'), 2)
    await tick(t, 1)
    assert.equal(count('lookup'), 3)
  })

  test('focus and wake check at most once every 10 minutes', async (t) => {
    await start(t)
    await focus(t)
    await wake(t)
    await tick(t, 10 * MINUTE - 1)
    await focus(t)
    assert.equal(count('lookup'), 1)
    await tick(t, 1)
    await focus(t)
    await focus(t)
    await wake(t)
    assert.equal(count('lookup'), 2)
    await tick(t, 10 * MINUTE)
    await wake(t)
    assert.equal(count('lookup'), 3)
    // The activation check restarted the 30-minute wait.
    await tick(t, 30 * MINUTE - 1)
    assert.equal(count('lookup'), 3)
  })

  test('offline focus counts the attempt, and retries back off from 5 to 30 minutes', async (t) => {
    const updater = await start(t)
    const goOnline = goOffline()
    await tick(t, 30 * MINUTE)
    assert.equal(count('lookup'), 2)
    for (let attempt = 0; attempt < 5; attempt++) {
      await focus(t)
    }
    assert.equal(count('lookup'), 2)
    let lookups = 2
    for (const minutes of [5, 10, 20, 30, 30]) {
      await tick(t, minutes * MINUTE - 1)
      assert.equal(count('lookup'), lookups)
      await tick(t, 1)
      assert.equal(count('lookup'), ++lookups)
    }
    // Every failure left the offer in place.
    assert.equal(updater.getUpdateStatus().state, 'available')
    goOnline()
    await tick(t, 30 * MINUTE)
    goOffline()
    await tick(t, 30 * MINUTE)
    lookups = count('lookup')
    await tick(t, 5 * MINUTE)
    assert.equal(count('lookup'), lookups + 1)
  })

  test('an offered update is refreshed silently and replaced by a newer version', async (t) => {
    const updater = await start(t)
    const statuses = []
    const { ipcRenderer } = fakes.electron
    const record = (_event, status) => statuses.push(`${status.state} ${status.version ?? ''}`)
    ipcRenderer.on('updater:status', record)
    t.after(() => ipcRenderer.off('updater:status', record))
    await tick(t, 30 * MINUTE)
    assert.equal(count('lookup'), 2)
    // The same version is neither announced nor verified again.
    assert.deepEqual(statuses, [])
    assert.equal(count('manifest'), 1)
    publish('0.1.11')
    await tick(t, 30 * MINUTE)
    assert.deepEqual(statuses, ['available 0.1.11'])
    updater.downloadUpdate()
    assert.equal(updater.getUpdateStatus().version, '0.1.11')
    assert.equal(count('download'), 1)
  })

  test('an installable offer stays until the newer release has its archive', async (t) => {
    const updater = await start(t)
    publish('0.1.11', { missing: '-mac.zip' })
    await tick(t, 30 * MINUTE)
    assert.equal(updater.getUpdateStatus().version, info.version)
    assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
    publish('0.1.11')
    await tick(t, 2 * MINUTE)
    assert.equal(count('lookup'), 3)
  })

  test('a download started during a silent check keeps its version', async (t) => {
    const updater = await start(t)
    publish('0.1.11')
    let answer
    const release = browser.fetch
    browser.fetch = async (url) => {
      await new Promise((resolve) => {
        answer = resolve
      })
      return release(url)
    }
    electronUpdater.downloadUpdate = async () => {
      browser.events.push('download')
    }
    await tick(t, 30 * MINUTE)
    updater.downloadUpdate()
    answer()
    await flush()
    assert.equal(updater.getUpdateStatus().state, 'downloading')
    assert.equal(updater.getUpdateStatus().version, info.version)
    assert.equal(count('manifest'), 1)
  })

  test('a download clicked while a newer release is being verified gets the newer one', async (t) => {
    const updater = await start(t)
    publish('0.1.11')
    let answer
    const verify = electronUpdater.checkForUpdates
    electronUpdater.checkForUpdates = async () => {
      await new Promise((resolve) => {
        answer = resolve
      })
      return verify()
    }
    electronUpdater.downloadUpdate = async () => {
      browser.events.push('download')
    }
    await tick(t, 30 * MINUTE)
    updater.downloadUpdate()
    updater.downloadUpdate()
    assert.equal(updater.getUpdateStatus().state, 'checking')
    assert.equal(count('download'), 0)
    answer()
    await flush()
    assert.equal(updater.getUpdateStatus().state, 'downloading')
    assert.equal(updater.getUpdateStatus().version, '0.1.11')
    assert.equal(count('download'), 1)
  })

  test('a manual check joins a silent one and shows its result', async (t) => {
    const updater = await start(t)
    const goOnline = goOffline()
    t.mock.timers.tick(30 * MINUTE)
    updater.checkForUpdatesFromMenu()
    assert.equal(updater.getUpdateStatus().state, 'checking')
    await flush()
    assert.equal(count('lookup'), 2)
    assert.equal(updater.getUpdateStatus().state, 'error')
    assert.equal(updater.getUpdateStatus().userInitiated, true)
    goOnline()
  })

  async function downloadWhileBusy(t) {
    const updater = await start(t)
    browser.busy = true
    updater.downloadUpdate()
    await tick(t, 0)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    return updater
  }

  test('Restart now skips running work once, with every checkpoint kept', async (t) => {
    const updater = await downloadWhileBusy(t)
    updater.restartNow()
    updater.restartNow()
    await tick(t, 100)
    await tick(t, 20_000)
    assert.deepEqual(browser.events.slice(-3), ['store-checkpoint', 'renderer-checkpoint', 'stage'])
    fakes.electron.autoUpdater.emit('update-downloaded')
    await tick(t, 20_000)
    assert.equal(count('stage'), 1)
    assert.equal(count('native-install'), 1)
    assert.equal(updater.getUpdateStatus().installing, true)
  })

  test('Restart now takes over an ordinary restart that has already begun', async (t) => {
    const updater = await downloadWhileBusy(t)
    browser.busy = false
    await tick(t, 5000)
    browser.busy = true
    updater.restartNow()
    await tick(t, 100)
    assert.equal(count('stage'), 1)
  })

  test('Restart now does nothing before the download is verified', async (t) => {
    const updater = await start(t)
    updater.restartNow()
    await tick(t, 20_000)
    assert.equal(updater.getUpdateStatus().state, 'available')
    assert.equal(count('renderer-checkpoint'), 0)
  })

  test('a failed Restart now does not carry its bypass to the next attempt', async (t) => {
    const updater = await downloadWhileBusy(t)
    browser.rejectDraft = true
    updater.restartNow()
    await tick(t, 100)
    assert.equal(updater.getUpdateStatus().state, 'error')
    assert.equal(count('stage'), 0)
    browser.rejectDraft = false
    updater.quitAndInstall('manual')
    await tick(t, 20_000)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(count('stage'), 0)
  })

  test('a waiting restart logs its reasons once, as counts', async (t) => {
    const updater = await downloadWhileBusy(t)
    await tick(t, 5000)
    await tick(t, 5000)
    const waits = browser.diagnostics.filter(({ event }) => event === 'public_restart_waiting')
    assert.deepEqual(waits, [
      {
        event: 'public_restart_waiting',
        version: info.version,
        inProcessTerminals: 0,
        sshTerminals: 0,
        workingChats: 1
      }
    ])
    updater.cancelPublicUpdateRestart()
    await tick(t, 20_000)
    assert.equal(count('stage'), 0)
  })
}
