import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'

export function registerRecoveryTests({
  setup,
  offer,
  tick,
  browser,
  electronUpdater,
  nativeUpdater,
  info,
  zip,
  dmg
}) {
  test('a rejected draft checkpoint or native signature keeps the app open', async (t) => {
    for (const rejectDraft of [true, false]) {
      await t.test(rejectDraft ? 'draft save rejected' : 'signature rejected', async (sub) => {
        const updater = setup(sub)
        browser.rejectDraft = rejectDraft
        document.body.inert = false
        await offer(updater, true)
        updater.downloadUpdate()
        await tick(sub, 0)
        await tick(sub, 100)
        if (rejectDraft) {
          assert.equal(browser.events.includes('native-install'), false)
        } else {
          assert.equal(
            browser.events.includes('stage'),
            true,
            JSON.stringify(updater.getUpdateStatus())
          )
          nativeUpdater.emit('error', new Error('signature does not match'))
        }
        assert.equal(browser.events.includes('native-install'), false)
        assert.equal(browser.events.includes('release-sessions'), false)
        assert.equal(updater.isQuittingForUpdate(), false)
        assert.equal(updater.getUpdateStatus().failurePhase, 'install')
        assert.equal(document.body.inert, false)
      })
    }
  })

  for (const [from, target] of [
    ['0.1.1', '0.1.5'],
    ['0.1.2', '0.1.5'],
    ['0.1.5', '0.1.7'],
    ['0.1.5', '0.2.0']
  ]) {
    test(`offers the ZIP for ${from} to ${target} with differential download on`, async (t) => {
      const updater = setup(t, { target })
      browser.version = from
      updater.checkForUpdatesFromMenu()
      await flush()
      assert.equal(updater.getUpdateStatus().version, target)
      assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
      assert.equal(electronUpdater.disableDifferentialDownload, false)
      assert.deepEqual(browser.events, ['lookup', 'manifest'])
    })
  }

  for (const manual of [false, true]) {
    test(`recovers a partial release on a ${manual ? 'manual' : 'scheduled'} check`, async (t) => {
      const missing = manual ? 'latest-mac.yml' : zip
      const assets = [dmg, manual ? zip : 'latest-mac.yml']
      const updater = setup(t, { assets, mode: () => 'notify', last: 0 })
      await offer(updater, false)
      assert.ok(
        browser.diagnostics.some(
          (entry) => entry.retry && entry.reason === (manual ? 'missing-manifest' : 'missing-zip')
        )
      )
      assets.push(missing)
      if (manual) {
        updater.checkForUpdatesFromMenu()
      }
      await tick(t, manual ? 0 : 120_000)
      assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
      await tick(t, 600_000)
      assert.deepEqual(browser.events, ['lookup', 'lookup', 'manifest'])
    })
  }

  for (const [reason, override] of [
    ['unsupported-system', { minimumSystemVersion: '100.0.0' }],
    ['protocol-downgrade', { vendor: { daemonProtocolVersion: 1 } }]
  ]) {
    test(`does not retry a permanent ${String(reason)} hold on the publishing cadence`, async (t) => {
      const updater = setup(t, {
        manifest: { ...info, ...override },
        mode: () => 'notify',
        last: 0
      })
      updater.checkForUpdatesFromMenu()
      await flush()
      assert.ok(browser.diagnostics.some((entry) => entry.reason === reason && !entry.retry))
      assert.equal(updater.getUpdateStatus().publicRelease?.canInstall ?? false, false)
      updater.downloadUpdate()
      await tick(t, 1_799_999)
      assert.deepEqual(browser.events, ['lookup', 'manifest'])
    })
  }

  test('a public staging timeout permits retry without replacing the reserved ZIP', async (t) => {
    const updater = setup(t)
    await offer(updater, true)
    updater.downloadUpdate()
    await tick(t, 0)
    await tick(t, 100)
    await tick(t, 120_000)
    updater.checkForUpdatesFromMenu()
    updater.downloadUpdate()
    updater.quitAndInstall('manual')
    await tick(t, 100)
    assert.equal(browser.events.filter((event) => event === 'stage').length, 2)
    assert.equal(browser.events.filter((event) => event === 'download').length, 1)
    nativeUpdater.emit('update-downloaded')
    await tick(t, 6000)
    assert.equal(browser.events.includes('native-install'), false)
    assert.equal(browser.events.includes('release-sessions'), false)
    assert.equal(updater.getUpdateStatus().state, 'downloaded')
    updater.quitAndInstall('manual')
    await tick(t, 100)
    assert.equal(browser.events.filter((event) => event === 'native-install').length, 1)
  })

  for (const scenario of [
    'cancel staging',
    'busy retry',
    'cancel busy retry',
    'retry after idle'
  ]) {
    test(`late native readiness cannot commit after ${scenario}`, async (t) => {
      const updater = setup(t)
      await offer(updater, true)
      updater.downloadUpdate()
      await tick(t, 0)
      await tick(t, 100)
      if (scenario === 'cancel staging') {
        updater.cancelPublicUpdateRestart()
      } else {
        await tick(t, 120_000)
        browser.busy = true
        updater.quitAndInstall('manual')
        await tick(t, 0)
        assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
        if (scenario === 'cancel busy retry') {
          updater.cancelPublicUpdateRestart()
        }
        if (scenario === 'retry after idle') {
          browser.busy = false
          await tick(t, 5000)
          await tick(t, 100)
          assert.equal(browser.events.filter((event) => event === 'stage').length, 2)
        }
      }
      nativeUpdater.emit('update-downloaded')
      nativeUpdater.emit('update-downloaded')
      browser.busy = false
      await tick(t, 6000)
      await tick(t, 120_000)
      assert.equal(updater.getUpdateStatus().state, 'downloaded')
      assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
      assert.equal(updater.isQuittingForUpdate(), false)
      assert.equal(document.body.inert, false)
      assert.equal(browser.events.includes('native-install'), false)
      assert.equal(browser.events.includes('release-sessions'), false)
      assert.equal(browser.events.filter((event) => event === 'renderer-checkpoint').length, 1)
    })
  }

  test('routine checks discover a superseding release during a protocol hold', async (t) => {
    const interval = 1_800_000
    t.mock.method(Math, 'random', () => 0)
    const updater = setup(t, {
      manifest: { ...info, vendor: { daemonProtocolVersion: 1 } },
      mode: () => 'notify',
      last: 0
    })
    await offer(updater, false)
    await tick(t, interval - 1)
    assert.deepEqual(browser.events, ['lookup', 'manifest'])
    await tick(t, 1)
    assert.equal(updater.getUpdateStatus().publicRelease.canInstall, false)
    assert.deepEqual(browser.events, ['lookup', 'manifest', 'lookup', 'manifest'])
    const target = '0.2.0'
    const originalFetch = browser.fetch
    browser.fetch = async (url) => {
      const response = await originalFetch(url)
      return new Response((await response.text()).replaceAll(info.version, target), { status: 200 })
    }
    electronUpdater.setFeedURL = (options) => assert.ok(options.url.endsWith(`/v${target}`))
    electronUpdater.checkForUpdates = async () => ({
      isUpdateAvailable: true,
      updateInfo: {
        ...info,
        version: target,
        files: [{ ...info.files[0], url: zip.replace(info.version, target) }]
      }
    })
    await tick(t, interval)
    assert.equal(updater.getUpdateStatus().version, target)
    assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
    assert.equal(browser.events.filter((event) => event === 'lookup').length, 3)
  })

  for (const reason of ['manifest-timeout', 'manifest-parse', 'archive-size', 'archive-sha512']) {
    test(`records ${reason} and retries the same release after correction`, async (t) => {
      const updater = setup(t, { mode: () => 'notify', last: 0 })
      const validCheck = electronUpdater.checkForUpdates
      electronUpdater.checkForUpdates = async () => {
        if (reason.startsWith('manifest')) {
          throw new Error(reason)
        }
        const mismatch = reason === 'archive-size' ? { size: 1 } : { sha512: 'invalid' }
        return {
          isUpdateAvailable: true,
          updateInfo: { ...info, files: [{ ...info.files[0], ...mismatch }] }
        }
      }
      await offer(updater, false)
      assert.ok(browser.diagnostics.some((entry) => entry.reason === reason && entry.retry))
      electronUpdater.checkForUpdates = validCheck
      await tick(t, 120_000)
      assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
    })
  }

  test('rechecks busy work before committing confirmed native readiness', async (t) => {
    const updater = setup(t)
    await offer(updater, true)
    updater.downloadUpdate()
    await tick(t, 0)
    await tick(t, 100)
    browser.busy = true
    nativeUpdater.emit('update-downloaded')
    await tick(t, 0)
    assert.equal(browser.events.includes('native-install'), false)
    assert.equal(browser.events.includes('release-sessions'), false)
    assert.equal(document.body.inert, false)
    assert.equal(updater.getUpdateStatus().restartWhenIdle, true)
    updater.cancelPublicUpdateRestart()
    browser.busy = false
    await tick(t, 6000)
    assert.equal(browser.events.includes('native-install'), false)
    assert.equal(browser.events.includes('release-sessions'), false)
  })

  for (const interruption of ['timeout', 'cancellation']) {
    for (const failure of ['synchronous', 'asynchronous']) {
      test(`${interruption} and ${failure} retry rejection cannot transfer readiness to another version`, async (t) => {
        const updater = setup(t)
        const firstFeed = 'http://127.0.0.1:41001'
        const nextFeed = 'http://127.0.0.1:41002'
        nativeUpdater.getFeedURL = () => firstFeed
        await offer(updater, true)
        updater.downloadUpdate()
        await tick(t, 0)
        await tick(t, 100)
        assert.equal(updater.getUpdateStatus().version, '0.1.10')
        assert.equal(browser.events.at(-1), 'stage')
        if (interruption === 'timeout') {
          await tick(t, 120_000)
        } else {
          updater.cancelPublicUpdateRestart()
        }
        const stage = nativeUpdater.checkForUpdates
        nativeUpdater.checkForUpdates = () => {
          const error = new Error('Staging retry rejected')
          if (failure === 'synchronous') {
            throw error
          }
          setTimeout(() => nativeUpdater.emit('error', error), 1)
        }
        updater.quitAndInstall('manual')
        await tick(t, 100)
        assert.equal(updater.isQuittingForUpdate(), false)
        assert.equal(updater.getUpdateStatus().state, 'error')

        const target = '0.2.0'
        const originalFetch = browser.fetch
        browser.fetch = async (url) => {
          const response = await originalFetch(url)
          return new Response((await response.text()).replaceAll(info.version, target))
        }
        const manifest = {
          ...info,
          version: target,
          files: [{ ...info.files[0], url: zip.replace(info.version, target) }]
        }
        electronUpdater.setFeedURL = (options) => assert.ok(options.url.endsWith(`/v${target}`))
        electronUpdater.checkForUpdates = async () => ({
          isUpdateAvailable: true,
          updateInfo: manifest
        })
        electronUpdater.downloadUpdate = async () => {
          nativeUpdater.getFeedURL = () => nextFeed
          electronUpdater.emit('update-downloaded', manifest)
        }
        nativeUpdater.checkForUpdates = stage
        updater.checkForUpdatesFromMenu()
        await flush()
        assert.equal(updater.getUpdateStatus().publicRelease.canInstall, true)
        updater.downloadUpdate()
        await tick(t, 0)
        await tick(t, 100)
        assert.equal(updater.getUpdateStatus().version, target)
        assert.equal(browser.events.filter((event) => event === 'stage').length, 2)
        browser.busy = true
        nativeUpdater.emit('update-downloaded')
        assert.equal(browser.events.includes('native-install'), false)
        assert.equal(browser.events.includes('release-sessions'), false)
        browser.busy = false
        nativeUpdater.emit('update-downloaded')
        nativeUpdater.emit('update-downloaded', {}, '', '', new Date(), `${firstFeed}/old.zip`)
        await tick(t, 5000)
        assert.equal(browser.events.includes('native-install'), false)
        assert.equal(browser.events.includes('release-sessions'), false)
        assert.equal(updater.getUpdateStatus().installing, true)
        nativeUpdater.emit('update-downloaded', {}, '', '', new Date(), `${nextFeed}/current.zip`)
        assert.deepEqual(browser.events.slice(-3), [
          'native-install',
          'watchdog',
          'release-sessions'
        ])
      })
    }
  }
}
