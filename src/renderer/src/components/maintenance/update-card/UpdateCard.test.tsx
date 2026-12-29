// @vitest-environment happy-dom
/// <reference types="electron-vite/node" />
// oxlint-disable-next-line typescript/triple-slash-reference -- These globals have no module to import.
/// <reference path="../../../../../types/build-constants.d.ts" />

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { app, autoUpdater as nativeUpdater } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION } from '../../../../../main/daemon/protocol/daemon-protocol-version'
import { UpdaterSetup } from '../../../../../main/updater/lifecycle/updater-setup'
import { publicMacOffer } from '../../../../../main/updater/releases/public-mac-offer'
import type {
  UpdateRestartWait,
  UpdateStatus
} from '../../../../../shared/updater/update-status-types'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { UpdateCard } from './UpdateCard'

const work = vi.hoisted(() => ({ chats: 0 }))
const { jsUpdater } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    jsUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: () => {},
      downloadUpdate: vi.fn<() => Promise<unknown>>()
    })
  }
})

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    app: Object.assign(new EventEmitter(), {
      isPackaged: true,
      getAppPath: () => '/fixture/ordinary/Resources/app.asar',
      getVersion: () => '0.1.10'
    }),
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: () => {},
      checkForUpdates: vi.fn<() => void>()
    }),
    powerMonitor: new EventEmitter()
  }
})
vi.mock('../../../../../main/updater/electron-updater-loader', () => ({
  loadElectronAutoUpdater: () => jsUpdater
}))
vi.mock('../../../../../main/updater/mac-install/macos-shipit-scheduling', () => ({
  configureMacShipItScheduling: () => {}
}))
vi.mock('../../../../../main/updater/mac-install/shipit-leftover-recovery', () => ({
  prepareThisProcessShipItStaging: () => null
}))
vi.mock('../../../../../main/updater/mac-install/macos-update-running-instances', () => ({
  getMacUpdateRunningInstances: async () => []
}))
vi.mock('../../../../../main/updater/lifecycle/automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false,
  readPublicRestartBlockers: () => ({
    inProcessTerminals: 0,
    sshTerminals: 0,
    workingChats: work.chats
  })
}))
vi.mock('../../../../../main/window/renderer-relays/editable-window-saves', () => ({
  saveEditableWindowsForUpdate: async () => ({
    outcome: 'saved',
    windows: { covered: () => true, release: () => {} }
  })
}))
vi.mock('../../../../../main/updater/lifecycle/serve-supervisor-install-park', () => ({
  parkServeSupervisorsForInstall: async () => null,
  commitServeSupervisorPark: async () => {},
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('../../../../../main/updater/lifecycle/public-install-record', () => ({
  recordPublicInstallHandoff: async () => async () => {},
  settlePublicInstallHandoff: async () => {}
}))
vi.mock('../../../../../main/updater/lifecycle/public-update-archive', () => ({
  pinUpdateArchive: async () => ({ url: 'http://127.0.0.1:40001', headers: {} })
}))
vi.mock('../../../../../main/updater/updater-lifecycle-diagnostics', () => ({
  recordUpdaterLifecycle: () => {}
}))
vi.mock('@/store/index', async () => {
  const { create } = await import('zustand')
  return { useAppStore: create<Partial<AppState>>(() => ({})) }
})

const VERSION = '0.1.11'
const DIGEST = 'approved'

/** Main's updater with an offer in hand. Every status it publishes reaches the window. */
class FixtureUpdater extends UpdaterSetup {
  offer(): void {
    this.availableVersion = VERSION
    this.verifiedFeedDigest = DIGEST
    this.publicMacRelease = {
      version: VERSION,
      releaseUrl: '',
      installerUrl: '',
      feedUrl: '',
      releasedAt: 0,
      zip: { name: 'update.zip', size: 7, sha512: DIGEST },
      daemonProtocolVersion: PROTOCOL_VERSION
    }
    this.sendStatus(publicMacOffer(this.publicMacRelease, true))
  }

  /** Stands in for the check at launch, which found that offer. */
  protected override runBackgroundUpdateCheck(): boolean {
    return false
  }

  protected override sendStatus(status: UpdateStatus, options?: { force?: boolean }): void {
    super.sendStatus(status, options)
    useAppStore.setState({ updateStatus: this.getUpdateStatus() })
  }
}

let updater: FixtureUpdater
const quitAndInstall = vi.fn(async () => updater.quitAndInstall('manual'))
const restartNow = vi.fn(async (wait: UpdateRestartWait) => updater.restartNow(wait))

beforeEach(() => {
  work.chats = 0
  vi.useFakeTimers()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
  vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64')
  vi.stubGlobal('api', {
    updater: {
      download: async () => updater.downloadUpdate(),
      cancelPublicUpdateRestart: async () => updater.cancelPublicUpdateRestart(),
      restartNow,
      quitAndInstall
    }
  })
  useAppStore.setState({
    updateStatus: { state: 'idle' },
    updateChangelog: null,
    updateUserInitiatedCycle: true,
    dismissedUpdateVersion: null,
    updateCardCollapsed: false,
    updateReassuranceSeen: true,
    retainedUpdateTarget: null
  })
})

afterEach(() => {
  cleanup()
  updater.cancelPublicUpdateRestart()
  for (const emitter of [app, jsUpdater, nativeUpdater]) {
    emitter.removeAllListeners()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
    await vi.advanceTimersByTimeAsync(0)
  })

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

/** Updates that only notify, or are off: the first download fails and the card offers another. */
async function retryFailedDownload(mode: 'off' | 'notify'): Promise<() => void> {
  updater = new FixtureUpdater()
  updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => mode })
  updater.offer()
  render(<UpdateCard />)
  jsUpdater.downloadUpdate.mockRejectedValueOnce(new Error('net::ERR_CONNECTION_RESET'))
  await press('Update and restart')
  jsUpdater.downloadUpdate.mockResolvedValue([])
  await press('Retry Download')
  expect(updater.getUpdateStatus().state).toBe('downloading')
  return () =>
    void jsUpdater.emit('update-downloaded', {
      version: VERSION,
      files: [{ sha512: DIGEST }],
      downloadedFile: '/fixture/update.zip'
    })
}

it.each(['off', 'notify'] as const)(
  'never restarts for a retried download whose restart was cancelled, with updates set to %s',
  async (mode) => {
    const arrive = await retryFailedDownload(mode)
    // Settings holds the button for this while the update downloads.
    await act(() => window.api.updater.cancelPublicUpdateRestart?.())
    await act(async () => arrive())
    await pass(60_000)
    expect(updater.getUpdateStatus()).toEqual({ state: 'downloaded', version: VERSION })
    expect(quitAndInstall).not.toHaveBeenCalled()
    expect(nativeUpdater.checkForUpdates).not.toHaveBeenCalled()

    await press('Restart to Update')
    await pass(200)
    expect(nativeUpdater.checkForUpdates).toHaveBeenCalledOnce()
  }
)

it('restarts for a retried download through main alone', async () => {
  const arrive = await retryFailedDownload('off')
  await act(async () => arrive())
  await pass(200)
  expect(nativeUpdater.checkForUpdates).toHaveBeenCalledOnce()
  expect(quitAndInstall).not.toHaveBeenCalled()
})

it('offers Restart now only once running work holds the restart, and then it works', async () => {
  const arrive = await retryFailedDownload('off')
  await act(async () => arrive())
  expect(updater.getUpdateStatus().state).toBe('downloaded')
  expect(screen.queryByRole('button', { name: 'Restart now' })).toBeNull()
  // A chat starts right after the download ends, before the app restarts.
  work.chats = 1
  await pass(0)
  await press('Restart now')
  await pass(200)
  expect(restartNow).toHaveBeenCalledOnce()
  expect(nativeUpdater.checkForUpdates).toHaveBeenCalledOnce()
})

it('never lets a late Restart now end the wait of a newer restart', async () => {
  const arrive = await retryFailedDownload('off')
  work.chats = 1
  await act(async () => arrive())
  await pass(0)
  // The first click reaches main only after that restart was cancelled and asked for again.
  const delivered = Promise.withResolvers<void>()
  restartNow.mockImplementationOnce(async (wait) => {
    await delivered.promise
    updater.restartNow(wait)
  })
  await press('Restart now')
  await press('Cancel restart')
  await act(async () => updater.quitAndInstall('manual'))
  await pass(0)
  const waiting = updater.getUpdateStatus()
  expect(waiting).toMatchObject({ state: 'downloaded', restartWhenIdle: true })
  await act(async () => delivered.resolve())
  await pass(200)
  expect(restartNow).toHaveBeenCalledOnce()
  expect(updater.getUpdateStatus()).toEqual(waiting)
  expect(nativeUpdater.checkForUpdates).not.toHaveBeenCalled()

  await press('Restart now')
  await pass(200)
  expect(nativeUpdater.checkForUpdates).toHaveBeenCalledOnce()
})
