import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createExitHarness } from './public-mac-exit-harness.mjs'

export function registerExitInstallTests(harness) {
  const {
    offer,
    tick,
    browser,
    electron,
    electronUpdater,
    nativeUpdater,
    quitTeardownStartGate,
    quitProcess,
    cancelProcessQuit,
    isWorkIntakeHeld
  } = harness
  const { app, powerMonitor } = electron
  const { openWindow, setupExit, downloaded, count, holdRecord } = createExitHarness(harness)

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
    assert.deepEqual(browser.handoffs, ['0.1.10'])
    await tick(t, 120_000)
    assert.equal(count('exit'), 1)
  })

  test('running work leaves the ordinary quit and restart alone and keeps the update', async (t) => {
    const updater = await downloaded(t, { busy: true })
    app.quit()
    assert.equal(
      updater.installPublicUpdateOnRestart(() => {}),
      false
    )
    await tick(t, 200)
    assert.equal(count('quit-held'), 0)
    assert.equal(count('exit'), 1)
    assert.equal(count('store-checkpoint'), 0)
    assert.equal(count('stage'), 0)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    assert.equal(isWorkIntakeHeld(), false)
    assert.ok(
      browser.diagnostics.some(
        (entry) => entry.event === 'public_exit_install_deferred' && entry.reason === 'running-work'
      )
    )
  })

  test('work that starts while the windows save lets the quit go on without the update', async (t) => {
    const updater = await downloaded(t)
    openWindow(t, () => {
      browser.busy = true
      return true
    })
    app.quit()
    await tick(t, 100)
    await tick(t, 0)
    assert.equal(count('stage'), 0)
    assert.equal(count('exit'), 1)
    assert.equal(count('window-released'), 1)
    assert.equal(document.body.inert, false)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
  })

  test('new work waits from the first check until the held quit ends', async (t) => {
    await downloaded(t)
    assert.equal(isWorkIntakeHeld(), false)
    app.quit()
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    assert.equal(isWorkIntakeHeld(), true)
    nativeUpdater.emit('error', new Error('signature does not match'))
    await tick(t, 0)
    assert.equal(isWorkIntakeHeld(), false)
  })

  test('a terminal service the update cannot reach keeps the quit ordinary', async (t) => {
    await downloaded(t)
    browser.heldProtocols = [1000]
    app.quit()
    await tick(t, 200)
    assert.equal(count('exit'), 1)
    assert.equal(count('stage'), 0)
    assert.ok(browser.diagnostics.some((entry) => entry.reason === 'terminal-service'))
  })

  test('a second quit during staging leaves at once', async (t) => {
    await downloaded(t)
    app.quit()
    await tick(t, 100)
    app.quit()
    assert.equal(count('quit-held'), 1)
    assert.equal(count('exit'), 1)
    // Neither the held quit nor its install may act on an app that is already leaving.
    nativeUpdater.emit('update-downloaded')
    await tick(t, 240_000)
    assert.equal(count('install') + count('install-reopen'), 0)
    assert.equal(count('exit'), 1)
  })

  test('quitting again before the windows are saved waits for the same install', async (t) => {
    await downloaded(t)
    const saved = holdRecord()
    app.quit()
    app.quit()
    await tick(t, 100)
    app.quit()
    assert.equal(count('quit-held'), 3)
    saved()
    await tick(t, 0)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 240_000)
    assert.equal(count('stage'), 1)
    assert.equal(count('install'), 1)
    assert.equal(count('exit'), 1)
  })

  test('overlapping restarts install once, and fall back to one plain restart', async (t) => {
    for (const fails of [false, true]) {
      await t.test(fails ? 'install fails' : 'install works', async (sub) => {
        const updater = await downloaded(sub)
        let restarts = 0
        const restart = () => updater.installPublicUpdateOnRestart(() => restarts++)
        assert.equal(restart(), true)
        assert.equal(restart(), true)
        await tick(sub, 100)
        assert.equal(restart(), true)
        nativeUpdater.emit(fails ? 'error' : 'update-downloaded', new Error('rejected'))
        if (!fails) {
          assert.equal(restart(), true)
        }
        await tick(sub, 240_000)
        assert.equal(count('stage'), 1)
        assert.equal(count('install-reopen'), fails ? 0 : 1)
        assert.equal(restarts, fails ? 1 : 0)
      })
    }
  })

  test('the latest of a quit and a restart decides whether Knotport reopens', async (t) => {
    for (const last of ['quit', 'restart']) {
      for (const stage of ['saving', 'staging']) {
        await t.test(`${last} while ${stage}`, async (sub) => {
          const updater = await downloaded(sub)
          const restart = () => updater.installPublicUpdateOnRestart(assert.fail)
          const [first, second] = last === 'quit' ? [restart, app.quit] : [app.quit, restart]
          first()
          await tick(sub, stage === 'staging' ? 100 : 0)
          second()
          assert.equal(updater.getUpdateStatus().exitInstall, last)
          await tick(sub, 100)
          nativeUpdater.emit('update-downloaded')
          await tick(sub, 240_000)
          assert.equal(count('install'), last === 'quit' ? 1 : 0)
          assert.equal(count('install-reopen'), last === 'restart' ? 1 : 0)
          assert.equal(count('exit'), last === 'quit' ? 1 : 0)
        })
      }
    }
  })

  test('quitting while a restart is staging installs without reopening', async (t) => {
    await downloaded(t)
    await tick(t, 5000)
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    app.quit()
    assert.equal(count('quit-held'), 1)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('exit'), 1)
  })

  for (const failure of ['staging stalls', 'the native updater fails']) {
    test(`a held quit still leaves when ${failure}`, async (t) => {
      const updater = await downloaded(t)
      app.quit()
      await tick(t, 100)
      if (failure === 'the native updater fails') {
        nativeUpdater.emit('error', new Error('signature does not match'))
      }
      await tick(t, failure === 'staging stalls' ? 120_000 : 0)
      await tick(t, 0)
      assert.equal(count('install'), 0)
      assert.equal(count('exit'), 1)
      assert.equal(browser.keptOpen, 0)
      assert.equal(updater.isQuittingForUpdate(), false)
      assert.equal(electronUpdater.autoRunAppAfterInstall, true)
      // Squirrel may still finish a stalled install, so the next launch checks what runs.
      assert.deepEqual(browser.handoffs, ['0.1.10'])
      nativeUpdater.emit('update-downloaded')
      await tick(t, 6000)
      assert.equal(count('install') + count('install-reopen'), 0)
    })
  }

  for (const exit of ['quit', 'restart']) {
    for (const refuses of ['the main window', 'another window']) {
      test(`a ${exit} stops and the app stays open when ${refuses} cannot save`, async (t) => {
        const updater = await downloaded(t)
        let saves = false
        browser.rejectDraft = refuses === 'the main window'
        openWindow(t, () => refuses === 'the main window' || saves)
        let restarts = 0
        const leave = () =>
          exit === 'quit' ? app.quit() : updater.installPublicUpdateOnRestart(() => restarts++)
        leave()
        await tick(t, 100)
        await tick(t, 0)
        assert.equal(count('exit'), 0)
        assert.equal(restarts, 0)
        assert.equal(count('stage'), 0)
        assert.equal(browser.keptOpen, 1)
        assert.equal(isWorkIntakeHeld(), false)
        assert.equal(updater.isQuittingForUpdate(), false)
        assert.equal(document.body.inert, false)
        assert.equal(electronUpdater.autoRunAppAfterInstall, true)
        const status = updater.getUpdateStatus()
        assert.equal(status.state, 'error')
        assert.equal(status.retryAction, 'install')
        await tick(t, 120_000)
        assert.equal(count('exit'), 0)
        // The next quit is never held, so its own prompts decide about the unsaved work.
        browser.rejectDraft = false
        saves = true
        app.quit()
        assert.equal(count('exit'), 1)
      })
    }
  }

  test('a window that never answers leaves the decision to the ordinary quit', async (t) => {
    const updater = await downloaded(t)
    openWindow(t, () => null)
    app.quit()
    await tick(t, 100)
    await tick(t, 120_000)
    await tick(t, 0)
    assert.equal(count('stage'), 0)
    assert.equal(count('exit'), 1)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
  })

  for (const exit of ['quit', 'restart']) {
    test(`a window opened after the save keeps the app open through a held ${exit}`, async (t) => {
      const updater = await downloaded(t)
      if (exit === 'quit') {
        app.quit()
      } else {
        updater.installPublicUpdateOnRestart(assert.fail)
      }
      await tick(t, 100)
      openWindow(t, () => true)
      nativeUpdater.emit('update-downloaded')
      await tick(t, 240_000)
      assert.equal(count('install') + count('install-reopen'), 0)
      assert.equal(count('exit'), 0)
      assert.equal(browser.keptOpen, 1)
      assert.equal(isWorkIntakeHeld(), false)
      assert.equal(document.body.inert, false)
      const status = updater.getUpdateStatus()
      assert.deepEqual([status.state, status.retryAction], ['error', 'install'])
    })
  }

  test('Cancel beats a window that never answers', async (t) => {
    for (const exit of ['quit', 'restart to update']) {
      await t.test(exit, async (sub) => {
        const updater = await downloaded(sub)
        openWindow(sub, () => null)
        if (exit === 'quit') {
          app.quit()
        } else {
          updater.quitAndInstall('manual')
        }
        await tick(sub, 100)
        assert.equal(isWorkIntakeHeld(), true)
        updater.cancelPublicUpdateRestart()
        assert.equal(isWorkIntakeHeld(), false)
        assert.equal(updater.isQuittingForUpdate(), false)
        await tick(sub, 240_000)
        assert.equal(count('exit') + count('stage'), 0)
        assert.equal(browser.keptOpen, exit === 'quit' ? 1 : 0)
        const status = updater.getUpdateStatus()
        assert.deepEqual([status.state, status.installing], ['downloaded', undefined])
      })
    }
  })

  test('Cancel while the install is being recorded stops it and drops the record', async (t) => {
    const updater = await downloaded(t)
    const recorded = holdRecord()
    app.quit()
    await tick(t, 100)
    assert.deepEqual(browser.handoffs, ['0.1.10'])
    updater.cancelPublicUpdateRestart()
    assert.equal(isWorkIntakeHeld(), false)
    recorded()
    await tick(t, 240_000)
    assert.equal(count('stage') + count('exit'), 0)
    assert.equal(browser.keptOpen, 1)
    assert.deepEqual(browser.handoffs, [])
  })

  test('an install is recorded only once every check has passed', async (t) => {
    for (const when of ['before the record', 'during the record']) {
      await t.test(`work starts ${when}`, async (sub) => {
        await downloaded(sub)
        const startWork = () => {
          browser.busy = true
        }
        if (when === 'before the record') {
          browser.parkCommitted = startWork
        } else {
          browser.recording = startWork
        }
        app.quit()
        await tick(sub, 100)
        await tick(sub, 0)
        assert.equal(browser.recorded, when === 'before the record' ? 0 : 1)
        assert.deepEqual(browser.handoffs, [])
        assert.equal(count('stage'), 0)
        assert.equal(count('exit'), 1)
      })
    }
  })

  test('a team that turns updates off during the record leaves none behind', async (t) => {
    await downloaded(t)
    browser.recording = () => {
      browser.policy = { disableUpdates: true }
    }
    app.quit()
    await tick(t, 100)
    await tick(t, 0)
    assert.equal(browser.recorded, 1)
    assert.deepEqual(browser.handoffs, [])
    assert.equal(count('stage'), 0)
    assert.equal(count('exit'), 1)
  })

  test('a restart whose preparation never ends gives everything back', async (t) => {
    const updater = await downloaded(t)
    const recorded = holdRecord()
    updater.quitAndInstall('manual')
    await tick(t, 100)
    assert.deepEqual(browser.handoffs, ['0.1.10'])
    assert.equal(isWorkIntakeHeld(), true)
    await tick(t, 120_000)
    assert.equal(isWorkIntakeHeld(), false)
    assert.equal(updater.isQuittingForUpdate(), false)
    assert.equal(document.body.inert, false)
    const status = updater.getUpdateStatus()
    assert.deepEqual([status.state, status.retryAction], ['error', 'install'])
    recorded()
    await tick(t, 240_000)
    assert.equal(count('stage'), 0)
    assert.deepEqual(browser.handoffs, [])
    app.quit()
    assert.equal(count('exit'), 1)
  })

  test('a failed profile save keeps the app open', async (t) => {
    const updater = await downloaded(t)
    browser.rejectStore = true
    app.quit()
    await tick(t, 100)
    await tick(t, 0)
    assert.equal(count('exit'), 0)
    assert.equal(count('renderer-checkpoint'), 0)
    assert.equal(browser.keptOpen, 1)
    assert.equal(isWorkIntakeHeld(), false)
    assert.equal(updater.getUpdateStatus().state, 'error')
  })

  test('Cancel during a held quit keeps the app open, and the next quit leaves', async (t) => {
    const updater = await downloaded(t)
    app.quit()
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    updater.cancelPublicUpdateRestart()
    await tick(t, 0)
    assert.equal(count('exit'), 0)
    assert.equal(browser.keptOpen, 1)
    assert.equal(isWorkIntakeHeld(), false)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    assert.equal(updater.getUpdateStatus().installing, undefined)
    app.quit()
    assert.equal(count('exit'), 1)
  })

  test('Cancel before the windows save stops a held quit, and a later quit installs', async (t) => {
    const updater = await downloaded(t)
    app.quit()
    updater.cancelPublicUpdateRestart()
    await tick(t, 100)
    await tick(t, 0)
    assert.equal(count('exit'), 0)
    assert.equal(count('stage'), 0)
    assert.equal(browser.keptOpen, 1)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    app.quit()
    await tick(t, 100)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('exit'), 1)
  })

  test('quitting never delays a system shutdown, even with a downloaded update', async (t) => {
    for (const cancelled of [false, true]) {
      await t.test(cancelled ? 'after Cancel restart' : 'while waiting to restart', async (sub) => {
        const updater = await downloaded(sub)
        if (cancelled) {
          updater.cancelPublicUpdateRestart()
        }
        powerMonitor.emit('shutdown')
        app.quit()
        await tick(sub, 200)
        assert.equal(count('exit'), 1)
        assert.equal(count('stage'), 0)
        assert.equal(count('install'), 0)
      })
    }
  })

  test('work that ends during a long exit never restarts the app instead', async (t) => {
    const shutDown = () => powerMonitor.emit('shutdown')
    const exits = {
      'a system shutdown': () => {
        shutDown()
        app.quit()
      },
      'a system shutdown before it asks to quit': shutDown,
      'a signal or relaunch': quitProcess,
      'an ordinary quit': () => app.quit()
    }
    for (const [cause, leave] of Object.entries(exits)) {
      for (const asked of ['waits for work', 'came with the download']) {
        await t.test(`${cause}, restart ${asked}`, async (sub) => {
          const updater = setupExit(sub)
          const finish = electronUpdater.downloadUpdate
          let downloading
          if (asked === 'came with the download') {
            electronUpdater.downloadUpdate = () => new Promise((resolve) => (downloading = resolve))
          }
          browser.busy = true
          await offer(updater, true)
          updater.downloadUpdate()
          await tick(sub, 0)
          leave()
          downloading?.(finish())
          // A save prompt keeps the app open past several looks at running work, which then ends.
          await tick(sub, 6000)
          browser.busy = false
          await tick(sub, 6000)
          await tick(sub, 6000)
          assert.equal(count('stage') + count('store-checkpoint') + count('quit-held'), 0)
          const status = updater.getUpdateStatus()
          assert.deepEqual([status.state, status.restartWhenIdle], ['downloaded', undefined])
        })
      }
    }
  })

  test('a quit installs again once a save prompt has cancelled a shutdown', async (t) => {
    await downloaded(t)
    powerMonitor.emit('shutdown')
    app.quit()
    assert.equal(count('exit'), 1)
    cancelProcessQuit()
    app.quit()
    assert.equal(count('quit-held'), 1)
    await tick(t, 100)
    assert.equal(count('stage'), 1)
  })

  test('a system shutdown is never vetoed while an install prepares or stages', async (t) => {
    for (const stage of ['saving', 'staging']) {
      for (const first of ['quit', 'restart to update']) {
        await t.test(`${first}, ${stage}`, async (sub) => {
          const updater = await downloaded(sub)
          if (stage === 'saving') {
            openWindow(sub, () => null)
          }
          if (first === 'quit') {
            app.quit()
          } else {
            updater.quitAndInstall('manual')
          }
          await tick(sub, 100)
          assert.equal(count('stage'), stage === 'staging' ? 1 : 0)
          const held = count('quit-held')
          powerMonitor.emit('shutdown')
          app.quit()
          assert.equal(count('quit-held'), held)
          assert.equal(count('exit'), 1)
          assert.equal(isWorkIntakeHeld(), false)
          nativeUpdater.emit('update-downloaded')
          await tick(sub, 240_000)
          assert.equal(count('install') + count('install-reopen'), 0)
          assert.equal(count('exit'), 1)
        })
      }
    }
  })

  test('a quit already tearing down is never held for an update', async (t) => {
    await downloaded(t)
    quitTeardownStartGate.tryStart({ preventDefault: () => {} })
    t.after(() => quitTeardownStartGate.resetForTests())
    app.quit()
    await tick(t, 200)
    assert.equal(count('exit'), 1)
    assert.equal(count('stage'), 0)
  })

  test('Cancel restart then Quit installs the update and does not reopen', async (t) => {
    const updater = await downloaded(t)
    updater.cancelPublicUpdateRestart()
    assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
    app.quit()
    assert.equal(browser.events.at(-1), 'quit-held')
    assert.equal(updater.getUpdateStatus().exitInstall, 'quit')
    await tick(t, 100)
    assert.deepEqual(browser.events.slice(-3), ['store-checkpoint', 'renderer-checkpoint', 'stage'])
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install'), 1)
    assert.equal(count('install-reopen'), 0)
    assert.equal(count('exit'), 1)
  })

  test('Cancel restart then Restart Knotport installs the update and reopens it', async (t) => {
    const updater = await downloaded(t)
    updater.cancelPublicUpdateRestart()
    let restarts = 0
    assert.equal(
      updater.installPublicUpdateOnRestart(() => restarts++),
      true
    )
    assert.equal(updater.getUpdateStatus().exitInstall, 'restart')
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(count('install-reopen'), 1)
    assert.equal(restarts, 0)
  })

  test('a quit that stopped waiting never stages the update afterwards', async (t) => {
    await downloaded(t)
    const recorded = holdRecord()
    app.quit()
    await tick(t, 100)
    assert.deepEqual(browser.handoffs, ['0.1.10'])
    await tick(t, 120_000)
    await tick(t, 0)
    assert.equal(count('exit'), 1)
    recorded()
    await tick(t, 6000)
    assert.equal(count('stage') + count('install'), 0)
    assert.equal(isWorkIntakeHeld(), false)
  })

  test('a quit that outlasts staging leaves, and a later quit installs once Squirrel is ready', async (t) => {
    const updater = await downloaded(t)
    app.quit()
    await tick(t, 100)
    await tick(t, 120_000)
    await tick(t, 0)
    assert.equal(count('exit'), 1)
    assert.equal(count('install'), 0)
    assert.equal(updater.getUpdateStatus().installing, undefined)
    assert.equal(electronUpdater.autoRunAppAfterInstall, true)
    // The quit was cancelled, say by a window. Quitting while Squirrel still stages does not wait.
    app.quit()
    assert.equal(count('quit-held'), 1)
    assert.equal(count('exit'), 2)
    assert.deepEqual(browser.handoffs, ['0.1.10'])
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    app.quit()
    assert.equal(count('quit-held'), 2)
    await tick(t, 100)
    assert.equal(count('stage'), 1)
    assert.equal(count('install'), 1)
    assert.equal(count('install-reopen'), 0)
    assert.equal(count('exit'), 3)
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
