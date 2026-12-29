import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type * as Os from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { app, autoUpdater, powerMonitor } from 'electron'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import * as recovery from './shipit-leftover-recovery'
import { releaseSessionsForInstaller } from '../lifecycle/updater-installer-session-release'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { UpdaterSetup } from '../lifecycle/updater-setup'
import { MAC_DEFERRED_STAGING_TIMEOUT_MS } from '../lifecycle/updater-state'
import { MacStagingReservations } from './mac-staging-reservations'
import { beginMacUpdateDownload, isMacInstallerReady } from './updater-mac-install'
import type * as ShipItProcesses from '../../../shared/desktop-distribution/macos/shipit-process-listing'
import type * as UpstreamServices from '../../../shared/upstream-services/upstream-services'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), {
      isPackaged: true,
      getAppPath: () => '/fixture/ordinary/Resources/app.asar',
      getVersion: () => '1.4.272',
      quit: vi.fn()
    }),
    autoUpdater: Object.assign(new EventEmitter(), {
      checkForUpdates: vi.fn(),
      setFeedURL: vi.fn()
    }),
    powerMonitor: new EventEmitter()
  }
})
vi.mock('node:os', async (original) => ({
  ...(await original<typeof Os>()),
  homedir: () => fixture
}))
vi.mock('../../../shared/desktop-distribution/macos/shipit-process-listing', async (original) => ({
  ...(await original<typeof ShipItProcesses>()),
  listProcessCommands: async () => ''
}))
vi.mock('./macos-update-running-instances', () => ({
  getMacUpdateRunningInstances: async () => []
}))
vi.mock('../lifecycle/automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false,
  readPublicRestartBlockers: () => ({ inProcessTerminals: 0, sshTerminals: 0, workingChats: 0 })
}))
vi.mock('../lifecycle/serve-supervisor-install-park', () => ({
  parkServeSupervisorsForInstall: async () => null,
  commitServeSupervisorPark: vi.fn(),
  releaseServeSupervisorPark: vi.fn()
}))
// Fake timers do not wait for its file writes; it has its own tests.
vi.mock('../lifecycle/public-install-record', () => ({
  recordPublicInstallHandoff: async () => async () => {},
  settlePublicInstallHandoff: async () => {}
}))
vi.mock('../lifecycle/public-update-archive', () => ({
  pinUpdateArchive: async () => ({ url: 'http://127.0.0.1:40001', headers: {} })
}))
vi.mock('../lifecycle/updater-installer-session-release', () => ({
  releaseSessionsForInstaller: vi.fn(() => 0)
}))
vi.mock('../update-install-exit-watchdog', () => ({
  armUpdateInstallExitWatchdog: vi.fn(),
  disarmUpdateInstallExitWatchdog: vi.fn()
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('./macos-shipit-scheduling', () => ({ configureMacShipItScheduling: () => {} }))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => jsUpdater }))
vi.mock('../releases/updater-prerelease-feed', () => ({
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'ready', tags: [`v${version}`] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
const processQuit = vi.hoisted(() => ({ requested: false }))
vi.mock('../../startup/quit/process-quit-request', () => ({
  isProcessQuitRequested: () => processQuit.requested,
  markProcessQuitRequested: () => {
    processQuit.requested = true
  }
}))
// Knotport ships the upstream release feed switched off; these tests cover the logic behind it.
vi.mock('../../../shared/upstream-services/upstream-services', async (original) => ({
  ...(await original<typeof UpstreamServices>()),
  UPSTREAM_SERVICES_ENABLED: true
}))

let fixture: string
const version = '1.4.273'
const jsUpdater = Object.assign(new EventEmitter(), {
  setFeedURL: () => {},
  checkForUpdates: async () => {
    jsUpdater.emit('checking-for-update')
    jsUpdater.emit('update-available', { version })
  },
  downloadUpdate: vi.fn(async () => []),
  quitAndInstall: vi.fn()
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  autoUpdater.removeAllListeners()
  app.removeAllListeners()
  powerMonitor.removeAllListeners()
  jsUpdater.removeAllListeners()
  beginMacUpdateDownload()
  processQuit.requested = false
})

it.runIf(process.platform === 'darwin')(
  'keeps a timed-out attempt as the only owner of native staging',
  async () => {
    vi.spyOn(recovery, 'prepareThisProcessShipItStaging').mockReturnValue(null)
    // Keep the unrelated nudge fetch inside its startup cooldown.
    vi.useFakeTimers({ now: 0 })
    const updater = new UpdaterSetup()
    updater.setupAutoUpdater(null, { getLastUpdateCheckAt: () => Date.now() })

    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    updater.downloadUpdate()
    jsUpdater.emit('update-downloaded', { version })
    vi.advanceTimersByTime(MAC_DEFERRED_STAGING_TIMEOUT_MS)
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'error',
      version,
      retryAction: 'install'
    })

    updater.downloadUpdate()
    expect(updater.getUpdateStatus().state).toBe('error')
    expect(isMacInstallerReady(version)).toBe(false)

    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      version,
      installOnQuit: true
    })

    updater.checkForUpdatesFromMenu()
    await vi.advanceTimersByTimeAsync(0)
    updater.downloadUpdate()
    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toEqual({ state: 'downloading', version, percent: 0 })

    jsUpdater.emit('update-downloaded', { version })
    autoUpdater.emit('update-downloaded')
    expect(updater.getUpdateStatus()).toMatchObject({
      state: 'downloaded',
      version,
      installOnQuit: true
    })
  }
)

class MacFixtureUpdater extends UpdaterSetup {
  offer(publicRelease: boolean): void {
    this.availableVersion = version
    if (publicRelease) {
      this.publicMacRelease = {
        version,
        releaseUrl: '',
        installerUrl: '',
        feedUrl: '',
        releasedAt: 0,
        zip: { name: 'update.zip', size: 7, sha512: 'approved' },
        daemonProtocolVersion: PROTOCOL_VERSION
      }
    }
    this.sendStatus({ state: 'available', version, changelog: null })
  }
}

it.each(['public', 'manual', 'ready'])(
  'preserves the ShipIt request and archive during a %s restart',
  async (mode) => {
    vi.useFakeTimers({ now: 0 })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    fixture = await mkdtemp(join(tmpdir(), 'mac-update-'))
    onTestFinished(() => rm(fixture, { recursive: true, force: true }))
    const cache = join(fixture, 'Library', 'Caches', 'ai.knotport.app.ShipIt')
    const state = join(cache, 'ShipItState.plist')
    const prepare = vi.spyOn(recovery, 'prepareThisProcessShipItStaging')
    if (mode === 'public') {
      vi.spyOn(process, 'execPath', 'get').mockReturnValue(
        join(fixture, 'Test.app/Contents/MacOS/Test')
      )
      await mkdir(join(cache, 'update.stale'), { recursive: true })
      await writeFile(state, 'orphan')
    } else {
      prepare.mockReturnValue(null)
      await mkdir(cache, { recursive: true })
    }
    const updater = new MacFixtureUpdater()
    updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'off' })
    updater.offer(mode === 'public')
    updater.downloadUpdate()
    await vi.waitFor(() => expect(jsUpdater.downloadUpdate).toHaveBeenCalledOnce())
    expect(await readdir(cache)).toEqual([])
    jsUpdater.emit('update-downloaded', { version, files: [{ sha512: 'approved' }] })
    const stage = await mkdtemp(join(cache, 'update.'))
    const temp = join(cache, 'CFNetworkDownload_fixture.tmp')
    const archive = join(stage, 'update.zip')
    await writeFile(state, 'active')
    await writeFile(temp, 'archive')
    if (mode === 'ready') {
      await rename(temp, archive)
      autoUpdater.emit('update-downloaded')
      expect(isMacInstallerReady(version)).toBe(true)
    }
    if (mode !== 'public') {
      updater.quitAndInstall('manual')
      updater.quitAndInstall('manual')
    }
    await vi.advanceTimersByTimeAsync(500)
    expect(await readFile(state, 'utf8')).toBe('active')
    expect(prepare).toHaveBeenCalledOnce()
    if (mode !== 'ready') {
      expect(isMacInstallerReady()).toBe(false)
      expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
      expect(releaseSessionsForInstaller).not.toHaveBeenCalled()
      await rename(temp, archive)
      autoUpdater.emit('update-downloaded')
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(mode === 'public' ? 1 : 0)
    expect(jsUpdater.quitAndInstall).toHaveBeenCalledOnce()
    expect(releaseSessionsForInstaller).toHaveBeenCalledOnce()
    expect(await readFile(archive, 'utf8')).toBe('archive')
    expect(await readFile(state, 'utf8')).toBe('active')
    if (mode === 'public') {
      await recovery.prepareThisProcessShipItStaging()
      expect(await readFile(archive, 'utf8')).toBe('archive')
      expect(await readFile(state, 'utf8')).toBe('active')
    }
  }
)

it('keeps the app open on a manual install timeout and permits retry after native failure', async () => {
  vi.useFakeTimers({ now: 0 })
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.spyOn(recovery, 'prepareThisProcessShipItStaging').mockReturnValue(null)
  const updater = new MacFixtureUpdater()
  updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'off' })
  updater.offer(false)
  updater.downloadUpdate()
  jsUpdater.emit('update-downloaded', { version })
  updater.quitAndInstall('manual')
  await vi.advanceTimersByTimeAsync(15_000)
  expect(recordUpdaterLifecycle).toHaveBeenCalledWith(
    'macos_staging_timeout',
    { version, timeoutMs: 15_000, trigger: 'manual', retryable: true },
    { level: 'warn' }
  )
  expect(app.quit).not.toHaveBeenCalled()
  expect(updater.getUpdateStatus()).toMatchObject({
    messageCode: 'macStagingTimeout',
    retryAction: 'install'
  })
  updater.downloadUpdate()
  updater.quitAndInstall('manual')
  await vi.advanceTimersByTimeAsync(500)
  expect(jsUpdater.downloadUpdate).toHaveBeenCalledOnce()
  expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloading', percent: 100 })
  expect(autoUpdater.checkForUpdates).toHaveBeenCalledOnce()
  const failure = new Error('Native staging failed')
  jsUpdater.emit('error', failure)
  autoUpdater.emit('error', failure)
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'error', message: failure.message })
  updater.downloadUpdate()
  expect(jsUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
  jsUpdater.emit('update-downloaded', { version })
  autoUpdater.emit('update-downloaded')
  expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', version })
  expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
})

it.each(['system shutdown', 'signal or relaunch'])(
  'never vetoes a %s while an install prepares, and installs nothing after it',
  async (cause) => {
    vi.useFakeTimers({ now: 0 })
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    vi.spyOn(recovery, 'prepareThisProcessShipItStaging').mockReturnValue(null)
    const updater = new MacFixtureUpdater()
    updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'off' })
    updater.offer(false)
    updater.downloadUpdate()
    jsUpdater.emit('update-downloaded', { version })
    autoUpdater.emit('update-downloaded')
    updater.quitAndInstall('manual')
    const quit = (): boolean => {
      const event = { preventDefault: vi.fn<() => void>() }
      app.emit('before-quit', event)
      return event.preventDefault.mock.calls.length === 0
    }
    expect(quit()).toBe(false)
    if (cause === 'system shutdown') {
      powerMonitor.emit('shutdown')
    } else {
      processQuit.requested = true
    }
    expect(quit()).toBe(true)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled()
    expect(jsUpdater.quitAndInstall).not.toHaveBeenCalled()
    expect(updater.getUpdateStatus()).toMatchObject({ state: 'downloaded', version })
  }
)

it('requires a distinct current ZIP origin after an interrupted retry fails', () => {
  const waits = new MacStagingReservations()
  const old = 'http://127.0.0.1:40001'
  const current = 'http://127.0.0.1:40002'
  waits.begin('0.1.10', old)
  waits.rejectRetry()
  waits.begin('0.2.0', current)
  expect(waits.accepts('0.2.0', undefined, undefined)).toBe(false)
  expect(waits.accepts('0.2.0', '0.2.0', undefined)).toBe(false)
  expect(waits.accepts('0.2.0', '0.2.0', `${old}/previous.zip`)).toBe(false)
  expect(waits.accepts('0.2.0', 'v0.1.10', `${current}/update.zip`)).toBe(false)
  expect(waits.accepts('0.2.0', '', `${current}/update.zip`)).toBe(true)
  waits.rejectRetry()
  waits.begin('0.2.1', old)
  expect(waits.accepts('0.2.1', '0.2.1', `${old}/reused.zip`)).toBe(false)
})

it('keeps an unknown prior feed isolated until the updater restarts', () => {
  const waits = new MacStagingReservations()
  const feed = 'http://127.0.0.1:40003'
  waits.begin('0.1.10', undefined)
  waits.rejectRetry()
  waits.begin('0.2.0', feed)
  expect(waits.accepts('0.2.0', '', `${feed}/update.zip`)).toBe(false)
  const restarted = new MacStagingReservations()
  restarted.begin('0.2.0', feed)
  expect(restarted.accepts('0.2.0', '', `${feed}/update.zip`)).toBe(true)
})
