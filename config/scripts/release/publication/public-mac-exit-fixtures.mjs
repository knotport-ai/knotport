import assert from 'node:assert/strict'
import { test } from 'node:test'

export function registerExitInstallTests({
  setup,
  offer,
  tick,
  browser,
  electron,
  electronUpdater,
  nativeUpdater
}) {
  const { app, powerMonitor } = electron

  // Mirrors Electron: a quit exits unless a before-quit listener vetoes it.
  function setupExit(t, { busy = true } = {}) {
    const updater = setup(t)
    browser.busy = busy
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

  async function downloaded(t, options) {
    const updater = setupExit(t, options)
    await offer(updater, true)
    updater.downloadUpdate()
    await tick(t, 0)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    assert.equal(browser.events.includes('stage'), false)
    return updater
  }

  const count = (name) => browser.events.filter((event) => event === name).length

  test('quitting with a requested update stages it, installs and does not reopen', async (t) => {
    await downloaded(t)
    app.quit()
    assert.equal(browser.events.at(-1), 'quit-held')
    await tick(t, 100)
    assert.deepEqual(browser.events.slice(-3), ['store-checkpoint', 'renderer-checkpoint', 'stage'])
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('install-reopen'), 0)
    assert.equal(count('exit'), 1)
    await tick(t, 120_000)
    assert.equal(count('exit'), 1)
  })

  test('a second quit during staging leaves at once', async (t) => {
    await downloaded(t)
    app.quit()
    await tick(t, 100)
    app.quit()
    assert.equal(count('quit-held'), 1)
    assert.equal(count('exit'), 1)
  })

  test('quitting while a restart is staging installs without reopening', async (t) => {
    await downloaded(t, { busy: false })
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    app.quit()
    assert.equal(count('quit-held'), 1)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('exit'), 1)
  })

  for (const failure of ['staging stalls', 'the native updater fails', 'the draft is not saved']) {
    test(`a held quit still leaves when ${failure}`, async (t) => {
      const updater = await downloaded(t)
      browser.rejectDraft = failure === 'the draft is not saved'
      app.quit()
      await tick(t, 100)
      if (failure === 'the native updater fails') {
        nativeUpdater.emit('error', new Error('signature does not match'))
      }
      await tick(t, failure === 'staging stalls' ? 45_000 : 0)
      await tick(t, 0)
      assert.equal(count('install'), 0)
      assert.equal(count('exit'), 1)
      assert.equal(updater.isQuittingForUpdate(), false)
      assert.equal(electronUpdater.autoRunAppAfterInstall, true)
    })
  }

  test('quitting never installs an unrequested update or delays a system shutdown', async (t) => {
    for (const scenario of ['cancelled', 'shutdown']) {
      await t.test(scenario, async (sub) => {
        const updater = await downloaded(sub)
        if (scenario === 'cancelled') {
          updater.cancelPublicUpdateRestart()
        } else {
          powerMonitor.emit('shutdown')
        }
        app.quit()
        await tick(sub, 200)
        assert.equal(count('exit'), 1)
        assert.equal(count('stage'), 0)
      })
    }
  })

  test('Restart Knotport installs a requested update and falls back to a plain restart', async (t) => {
    for (const fails of [false, true]) {
      await t.test(fails ? 'install fails' : 'install works', async (sub) => {
        const updater = await downloaded(sub)
        let restarts = 0
        assert.equal(
          updater.installPublicUpdateOnRestart(() => restarts++),
          true
        )
        await tick(sub, 100)
        nativeUpdater.emit(fails ? 'error' : 'update-downloaded', new Error('rejected'))
        await tick(sub, 0)
        assert.equal(count('install-reopen'), fails ? 0 : 1)
        assert.equal(restarts, fails ? 1 : 0)
      })
    }
  })

  test('Restart Knotport is an ordinary restart without a requested update', async (t) => {
    const updater = setupExit(t)
    await offer(updater, true)
    assert.equal(updater.installPublicUpdateOnRestart(assert.fail), false)
  })
}
