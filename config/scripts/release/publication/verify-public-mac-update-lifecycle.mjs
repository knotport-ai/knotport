import { registerCheckTests } from './public-mac-check-fixtures.mjs'
import { registerExitInstallTests } from './public-mac-exit-fixtures.mjs'
import { registerRecoveryTests } from './public-mac-recovery-fixtures.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

// Execute the production TypeScript updater without loading Electron or the rest of the desktop.
const src = new URL('../../../../src/', import.meta.url)
const noOp = () => {}
const forbidden = () => assert.fail('The fixture attempted to use an unrelated service')
const app = Object.assign(new EventEmitter(), {
  isPackaged: true,
  getVersion: () => browser.version,
  getAppPath: () => '/fixture/Knotport.app'
})
const electronUpdater = new EventEmitter()
const nativeUpdater = new EventEmitter()
const ipcMain = new EventEmitter()
const ipcRenderer = new EventEmitter()
const mac = 'main/updater/mac-install/'
const life = 'main/updater/lifecycle/'
const release = 'main/updater/releases/'
const browser = {}
const fakes = {
  electron: {
    app,
    autoUpdater: nativeUpdater,
    ipcMain,
    ipcRenderer,
    powerMonitor: new EventEmitter(),
    shell: { showItemInFolder: forbidden },
    net: { fetch: (...args) => browser.fetch(...args) }
  },
  semver: { parse: () => null }, // Production compareAppVersions handles the synthetic versions.
  yaml: { parse: forbidden },
  'main/diagnostics/main-thread-churn-probe.ts': { writeMainThreadDiagnosticMarker: noOp },
  'main/i18n/main-i18n.ts': { translateMain: (_key, fallback) => fallback },
  'main/observability/instrumentation.ts': {
    withUpdaterSpan: (_, action) => action({ setAttribute: noOp, addEvent: noOp, fail: noOp })
  },
  'main/startup/shell-environment/hydrate-shell-path.ts': {
    runWithLaunchPath: (action) => action()
  },
  'preload/renderer/browser-pages/browser-client-page-renderer-requests.ts': {
    createBrowserClientPageRendererRequests: noOp
  },
  'preload/renderer/browser-pages/browser-find-subscriptions.ts': {
    createBrowserFindSubscriptions: noOp
  },
  'main/updater/electron-updater-loader.ts': { loadElectronAutoUpdater: () => electronUpdater },
  'main/updater/updater-lifecycle-diagnostics.ts': {
    recordUpdaterLifecycle: (event, data) => browser.diagnostics.push({ event, ...data })
  },
  'main/updater/nudges/nudge-campaign.ts': { fetchNudge: forbidden, shouldApplyNudge: forbidden },
  'main/updater/update-install-exit-watchdog.ts': {
    armUpdateInstallExitWatchdog: () => browser.events.push('watchdog'),
    disarmUpdateInstallExitWatchdog: noOp
  },
  'main/updater/serve-update-handoff.ts': {
    failServeUpdateHandoff: noOp,
    getServeUpdateHandoffFailure: () => null,
    hasServeUpdateSupervisor: () => false,
    requestServeUpdateHandoff: forbidden
  },
  'main/cli/appimage/appimage-copy-pre-extraction.ts': { preExtractDownloadedAppImageUpdate: noOp },
  [`${mac}macos-shipit-scheduling.ts`]: { configureMacShipItScheduling: noOp },
  [`${mac}shipit-leftover-recovery.ts`]: { prepareThisProcessShipItStaging: noOp },
  [`${mac}macos-update-running-instances.ts`]: { getMacUpdateRunningInstances: async () => [] },
  [`${mac}mac-browser-sidecar-recovery.ts`]: {
    recoverMacBrowserSidecars: (_, blockers) => blockers,
    describeMacUpdateBlockers: forbidden
  },
  [`${life}automatic-install-blocking-work.ts`]: {
    hasAutomaticInstallBlockingWork: () => browser.busy,
    readPublicRestartBlockers: () => ({
      inProcessTerminals: 0,
      sshTerminals: 0,
      workingChats: browser.busy ? 1 : 0
    })
  },
  [`${life}updater-installer-session-release.ts`]: {
    releaseSessionsForInstaller: () => browser.events.push('release-sessions')
  },
  [`${life}serve-supervisor-install-park.ts`]: {
    commitServeSupervisorPark: noOp,
    commitServeSupervisorParkOnQuit: noOp,
    parkServeSupervisorsForInstall: async () => null,
    releaseServeSupervisorPark: noOp,
    serveInstallRefusalMessage: forbidden
  },
  [`${life}team-update-restart-record.ts`]: {
    TeamUpdateRestartRecordStore: class {},
    sameTeamUpdateRestartScope: (a, b) => a === b
  },
  [`${life}electron-updater-proxy-session.ts`]: { handleElectronUpdaterProxyLogin: forbidden },
  [`${life}updater-wsl-move-install-hold.ts`]: { wslMoveInstallHold: () => null },
  [`${release}updater-release-api-token.ts`]: {
    rejectReleaseApiToken: forbidden,
    resolveReleaseApiToken: forbidden
  },
  'main/updater/linux-package/linux-package-update-recovery.ts': {
    captureLinuxPackageArtifact: forbidden,
    clearTrackedLinuxPackageArtifact: noOp,
    clearTrackedLinuxPackageArtifactForOtherVersion: noOp,
    getTrackedLinuxPackageArtifact: () => null,
    isInUpdaterPendingCache: () => false,
    resolveLinuxPackageInstallInstructions: forbidden,
    resolveLinuxPackageRevealTarget: forbidden
  },
  'shared/remote-runtime/serve-supervisor/serve-bundle-coordination.ts': {
    macCoordinationRoot: () => '/fixture/coordination'
  }
}

const mocks = Symbol.for('knotport.public-update.test.mocks')
globalThis[mocks] = fakes
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) {
      return next(specifier, context)
    }
    if (
      !specifier.startsWith('.') &&
      !specifier.startsWith(src.href) &&
      !Object.hasOwn(fakes, specifier)
    ) {
      throw new Error(
        `Unmocked dependency: ${specifier} from ${context.parentURL?.replace(src.href, '')}`
      )
    }
    const url =
      specifier.startsWith('.') || specifier.startsWith(src.href)
        ? new URL(specifier, context.parentURL)
        : null
    if (url && !url.href.startsWith(src.href)) {
      throw new Error(`Module outside fixture scope: ${specifier}`)
    }
    if (url && !url.pathname.endsWith('.ts')) {
      url.pathname += '.ts'
    }
    const key = url ? url.href.slice(src.href.length) : specifier
    if (Object.hasOwn(fakes, key)) {
      return { url: `fixture:${key}`, shortCircuit: true }
    }
    if (url && existsSync(fileURLToPath(url))) {
      return next(url.href, context)
    }
    throw new Error(`Cannot resolve fixture module: ${key}`)
  },
  load(url, context, next) {
    if (!url.startsWith('fixture:')) {
      return next(url, context)
    }
    const key = url.slice('fixture:'.length)
    const source = Object.keys(fakes[key])
      .map(
        (name) =>
          `export const ${name} = globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(mocks))})][${JSON.stringify(key)}].${name}`
      )
      .join('\n')
    return { format: 'module', source, shortCircuit: true }
  }
})

// Inputs are synthetic even when this runs on a signed-release workstation.
globalThis.fetch = forbidden
globalThis.window = new EventTarget()
globalThis.document = { body: { inert: false } }
const { UpdaterSetup } = await import(new URL(`${life}updater-setup.ts`, src))
const { installNativeUnloadCoordinator } = await import(
  new URL('main/window/renderer-relays/native-unload-coordinator.ts', src)
)
const { preserveStateBeforeUpdateRestart } = await import(
  new URL('main/core-desktop/update-restart-preservation.ts', src)
)
const { quitTeardownStartGate } = await import(
  new URL('main/startup/quit/quit-teardown-start-gate.ts', src)
)
await import(new URL('preload/renderer/renderer-runtime.ts', src))

const startVersion = '0.1.9'
const targetVersion = '0.1.10'
const releases = 'https://github.com/knotport-ai/knotport/releases'
const feed = `${releases}/download/v${targetVersion}`
const zip = `Knotport-${targetVersion}-arm64-mac.zip`
const dmg = `Knotport-${targetVersion}-arm64.dmg`
const payload = Buffer.from('synthetic archive bytes')
const digest = (bytes) => createHash('sha512').update(bytes).digest('base64')
const info = {
  version: targetVersion,
  vendor: { daemonProtocolVersion: 999 },
  files: [{ url: zip, size: payload.length, sha512: digest(payload) }]
}

function setup(
  t,
  {
    target = targetVersion,
    archive = `Knotport-${target}-arm64-mac.zip`,
    assets = [archive, `Knotport-${target}-arm64.dmg`, 'latest-mac.yml'],
    manifest = { ...info, version: target, files: [{ ...info.files[0], url: archive }] },
    bytes = payload,
    mode = () => 'off',
    last = null
  } = {}
) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  for (const [key, value] of [
    ['platform', 'darwin'],
    ['arch', 'arm64']
  ]) {
    const descriptor = Object.getOwnPropertyDescriptor(process, key)
    Object.defineProperty(process, key, { value, configurable: true })
    t.after(() => Object.defineProperty(process, key, descriptor))
  }
  // Every scenario here reads the GitHub feed; the CDN path has its own tests.
  const cdnFeed = process.env.KNOTPORT_UPDATE_CDN_URL
  process.env.KNOTPORT_UPDATE_CDN_URL = 'off'
  t.after(() => {
    if (cdnFeed === undefined) {
      delete process.env.KNOTPORT_UPDATE_CDN_URL
    } else {
      process.env.KNOTPORT_UPDATE_CDN_URL = cdnFeed
    }
  })
  for (const emitter of [
    app,
    fakes.electron.powerMonitor,
    nativeUpdater,
    electronUpdater,
    ipcMain
  ]) {
    emitter.removeAllListeners()
  }
  const selectedFeed = `${releases}/download/v${target}`
  Object.assign(browser, {
    version: startVersion,
    busy: false,
    events: [],
    diagnostics: [],
    draft: 'unsent draft',
    restored: null,
    fetch: async (url) => {
      assert.equal(url, 'https://api.github.com/repos/knotport-ai/knotport/releases/latest')
      browser.events.push('lookup')
      return Response.json({
        tag_name: `v${target}`,
        body: 'Restore drafts after updating.',
        draft: false,
        prerelease: false,
        html_url: `${releases}/tag/v${target}`,
        assets: assets.map((name) => ({
          name,
          size: payload.length,
          state: 'uploaded',
          browser_download_url: `${selectedFeed}/${name}`
        }))
      })
    }
  })
  nativeUpdater.checkForUpdates = () => browser.events.push('stage')
  Object.assign(electronUpdater, {
    setFeedURL: (options) => assert.equal(options.url, selectedFeed),
    checkForUpdates: async () => {
      browser.events.push('manifest')
      if (manifest === null) {
        throw new Error('Missing update manifest')
      }
      return { isUpdateAvailable: true, updateInfo: manifest }
    },
    downloadUpdate: async () => {
      browser.events.push('download')
      if (digest(bytes) !== manifest.files[0].sha512) {
        throw new Error('SHA-512 mismatch')
      }
      electronUpdater.emit('update-downloaded', {
        ...manifest,
        downloadedFile: '/fixture/update.zip'
      })
      // MacUpdater would otherwise start Squirrel before the restart checks.
      assert.equal(electronUpdater.autoInstallOnAppQuit, false)
    },
    quitAndInstall: (silent, relaunch) => {
      assert.equal(silent, true)
      assert.equal(relaunch, true)
      assert.equal(electronUpdater.autoRunAppAfterInstall, true)
      browser.events.push('native-install')
    }
  })
  const frame = {
    send: (event, ...args) => ipcRenderer.emit(event, {}, ...args)
  }
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isCrashed: () => false,
    mainFrame: frame,
    send: frame.send
  })
  Object.assign(ipcRenderer, {
    send: (event, ...args) =>
      ipcMain.emit(event, { sender: webContents, senderFrame: frame }, ...args),
    invoke: async (channel) => {
      assert.equal(channel, 'app:await-before-unload-checkpoint')
      browser.events.push('renderer-checkpoint')
      if (browser.rejectDraft) {
        return { ok: false }
      }
      browser.restored = browser.draft
      return { ok: true }
    }
  })
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents })
  installNativeUnloadCoordinator(win)
  const updater = new UpdaterSetup()
  updater.setupAutoUpdater(win, {
    getAutomaticUpdateMode: mode,
    getLastUpdateCheckAt: () => last,
    setLastUpdateCheckAt: (stamp) => {
      last = stamp
    },
    onBeforeQuit: () =>
      preserveStateBeforeUpdateRestart({
        codexRuntimeHome: null,
        store: {
          flushPendingOrThrowAsync: async ({ fullCheckpoint }) => {
            if (fullCheckpoint) {
              browser.events.push('store-checkpoint')
            }
          }
        }
      }),
    onBeforeQuitFailure: 'abort'
  })
  document.body.inert = false
  browser.rejectDraft = false
  return updater
}

async function offer(updater, canInstall) {
  updater.checkForUpdatesFromMenu()
  updater.checkForUpdatesFromMenu()
  await flush()
  assert.equal(browser.events.filter((event) => event === 'lookup').length, 1)
  assert.deepEqual(updater.getUpdateStatus().changelog?.release, {
    title: `Knotport v${targetVersion}`,
    description: 'Restore drafts after updating.',
    releaseNotesUrl: `${releases}/tag/v${targetVersion}`
  })
  assert.deepEqual(updater.getUpdateStatus().publicRelease, {
    canInstall,
    installerUrl: `${feed}/${dmg}`
  })
  assert.equal(browser.events.includes('download'), false)
}

async function tick(t, ms) {
  t.mock.timers.tick(ms)
  await flush()
}

test('busy sessions defer restart until both checkpoints and native acceptance, then the new version is detected', async (t) => {
  const updater = setup(t)
  await offer(updater, true)
  browser.busy = true
  updater.downloadUpdate()
  updater.downloadUpdate()
  await tick(t, 0)
  assert.equal(updater.getUpdateStatus().automaticInstallHeld, true)
  assert.deepEqual(browser.events, ['lookup', 'manifest', 'download'])
  browser.busy = false
  await tick(t, 5000)
  await tick(t, 100)
  assert.deepEqual(
    browser.events.slice(3),
    ['store-checkpoint', 'renderer-checkpoint', 'stage'],
    JSON.stringify(updater.getUpdateStatus())
  )
  assert.equal(browser.restored, 'unsent draft')
  assert.equal(document.body.inert, true)
  nativeUpdater.emit('update-downloaded')
  assert.deepEqual(browser.events.slice(-3), ['native-install', 'watchdog', 'release-sessions'])
  assert.equal(updater.getUpdateStatus().installing, true)
  assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
  browser.version = targetVersion
  const relaunched = new UpdaterSetup()
  relaunched.setupAutoUpdater(null)
  relaunched.checkForUpdatesFromMenu()
  await flush()
  assert.equal(relaunched.getUpdateStatus().state, 'not-available')
  assert.equal(browser.events.filter((event) => event === 'native-install').length, 1)
})

test('wrong-architecture ZIP, missing manifest asset, and missing manifest response retain the manual DMG', async (t) => {
  for (const [name, options] of [
    [
      'wrong arch',
      { manifest: { ...info, files: [{ ...info.files[0], url: zip.replace('arm64', 'x64') }] } }
    ],
    ['missing asset', { assets: [dmg, zip] }],
    ['missing response', { manifest: null }]
  ]) {
    await t.test(name, async (sub) => {
      const updater = setup(sub, options)
      await offer(updater, false)
      updater.downloadUpdate()
      await tick(sub, 0)
      assert.equal(browser.events.includes('download'), false)
    })
  }
})

test('digest mismatch prevents checkpoint, install, and session release', async (t) => {
  const updater = setup(t, { bytes: Buffer.from('tampered fixture') })
  await offer(updater, true)
  updater.downloadUpdate()
  await tick(t, 6000)
  assert.match(updater.getUpdateStatus().message, /SHA-512 mismatch/)
  assert.deepEqual(browser.events, ['lookup', 'manifest', 'download'])
})

test('cancellation clears the deferred restart while preserving the downloaded update', async (t) => {
  const updater = setup(t)
  await offer(updater, true)
  browser.busy = true
  updater.downloadUpdate()
  await tick(t, 0)
  updater.cancelPublicUpdateRestart()
  browser.busy = false
  await tick(t, 6000)
  assert.equal(updater.getUpdateStatus().state, 'downloaded')
  assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
  assert.deepEqual(browser.events, ['lookup', 'manifest', 'download'])
})

test('late native readiness after a timeout cannot restart or release sessions', async (t) => {
  const updater = setup(t)
  await offer(updater, true)
  updater.downloadUpdate()
  await tick(t, 0)
  await tick(t, 100)
  await tick(t, 120_000)
  assert.match(updater.getUpdateStatus().message, /official disk image/)
  assert.ok(
    browser.diagnostics.some(
      (entry) =>
        entry.event === 'macos_staging_timeout' &&
        entry.trigger === 'public-update' &&
        entry.timeoutMs === 120_000
    )
  )
  assert.equal(updater.isQuittingForUpdate(), false)
  assert.equal(document.body.inert, false)
  assert.equal(updater.getUpdateStatus().retryAction, 'install')
  assert.equal(browser.events.includes('release-sessions'), false)
  nativeUpdater.emit('update-downloaded')
  await tick(t, 0)
  await tick(t, 100)
  assert.equal(updater.getUpdateStatus().state, 'downloaded')
  assert.equal(updater.getUpdateStatus().restartWhenIdle, undefined)
  assert.equal(browser.events.includes('native-install'), false)
  assert.equal(browser.events.includes('release-sessions'), false)
  assert.equal(document.body.inert, false)
})

test('a failed native stage allows one fresh download and one install on retry', async (t) => {
  const updater = setup(t)
  await offer(updater, true)
  updater.downloadUpdate()
  await tick(t, 0)
  await tick(t, 100)
  const cause = new Error('Could not move the update archive')
  electronUpdater.emit('error', cause)
  nativeUpdater.emit('error', cause)
  assert.equal(updater.getUpdateStatus().failurePhase, 'install')
  assert.equal(updater.isQuittingForUpdate(), false)
  assert.equal(document.body.inert, false)
  updater.quitAndInstall('manual')
  nativeUpdater.emit('update-downloaded')
  await tick(t, 100)
  assert.equal(browser.events.includes('native-install'), false)
  updater.downloadUpdate()
  updater.downloadUpdate()
  await tick(t, 0)
  await tick(t, 100)
  updater.quitAndInstall('manual')
  assert.equal(browser.events.filter((e) => e === 'stage').length, 2)
  assert.equal(browser.events.filter((e) => e === 'download').length, 2)
  assert.equal(browser.events.includes('release-sessions'), false)
  nativeUpdater.emit('update-downloaded')
  nativeUpdater.emit('update-downloaded')
  await tick(t, 120_000)
  assert.deepEqual(browser.events.slice(-3), ['native-install', 'watchdog', 'release-sessions'])
  assert.equal(browser.events.filter((e) => e === 'native-install').length, 1)
  assert.equal(updater.getUpdateStatus().installing, true)
})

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

test('coalesces wake and focus with the startup check and waits for consent to download', async (t) => {
  const updater = setup(t, { mode: () => 'notify' })
  browser.version = targetVersion
  app.emit('browser-window-focus')
  fakes.electron.powerMonitor.emit('resume')
  await flush()
  assert.equal(browser.events.filter((e) => e === 'lookup').length, 1)
  assert.equal(updater.getUpdateStatus().state, 'available')
  assert.equal(browser.events.includes('download'), false)
})

test('turning checks off cancels them and turning them back on checks again', async (t) => {
  let mode = 'notify'
  const updater = setup(t, { mode: () => mode })
  await flush()
  assert.equal(Boolean(updater.getUpdateStatus().userInitiated), false)
  mode = 'off'
  updater.applyAutomaticUpdatesSetting()
  await tick(t, 86400000)
  fakes.electron.powerMonitor.emit('resume')
  assert.equal(browser.events.filter((e) => e === 'lookup').length, 1)
  mode = 'notify'
  updater.applyAutomaticUpdatesSetting()
  await flush()
  assert.equal(browser.events.filter((e) => e === 'lookup').length, 2)
})

test('a failed automatic lookup is silent and retries, while manual checks still report errors', async (t) => {
  let mode = 'off'
  const updater = setup(t, { mode: () => mode })
  let attempts = 0
  browser.fetch = async () => {
    attempts++
    throw new Error('offline')
  }
  mode = 'notify'
  updater.applyAutomaticUpdatesSetting()
  await flush()
  assert.equal(updater.getUpdateStatus().state, 'idle')
  await tick(t, 300000)
  assert.equal(attempts, 2)
  updater.checkForUpdatesFromMenu()
  await flush()
  assert.equal(updater.getUpdateStatus().state, 'error')
  assert.equal(updater.getUpdateStatus().userInitiated, true)
})

registerCheckTests({ setup, tick, browser, electronUpdater, fakes, info, zip })
registerExitInstallTests({
  setup,
  offer,
  tick,
  browser,
  electron: fakes.electron,
  electronUpdater,
  nativeUpdater,
  quitTeardownStartGate
})
registerRecoveryTests({
  setup,
  offer,
  tick,
  browser,
  electronUpdater,
  nativeUpdater,
  info,
  zip,
  dmg
})
