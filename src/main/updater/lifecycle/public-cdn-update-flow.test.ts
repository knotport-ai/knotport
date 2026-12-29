import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stringify } from 'yaml'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import type { UpdateStatus } from '../../../shared/updater/update-status-types'
import { UpdaterSetup } from './updater-setup'

const { autoUpdater, nativeUpdater, netFetch } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    autoUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn<() => Promise<unknown>>(),
      downloadUpdate: vi.fn<() => Promise<unknown>>(),
      quitAndInstall: vi.fn(),
      disableDifferentialDownload: true
    }),
    nativeUpdater: new EventEmitter(),
    netFetch: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()
  }
})

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), {
    isPackaged: true,
    getAppPath: () => '/fixture/ordinary/Resources/app.asar',
    getVersion: () => '0.1.10'
  }),
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter(),
  net: { fetch: netFetch }
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../mac-install/shipit-leftover-recovery', () => ({
  prepareThisProcessShipItStaging: () => null
}))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('./automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../../window/renderer-relays/editable-window-saves', () => ({
  saveEditableWindowsForUpdate: async () => ({
    outcome: 'saved',
    windows: { covered: () => true, release: () => {} }
  })
}))
vi.mock('./serve-supervisor-install-park', () => ({
  commitServeSupervisorPark: async () => {},
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))
vi.mock('../../cli/appimage/appimage-copy-pre-extraction', () => ({
  preExtractDownloadedAppImageUpdate: async () => false
}))

const CDN = 'https://downloads.example.test/releases/desktop'
const GITHUB_FEED = 'https://github.com/knotport-ai/knotport/releases/download/v0.1.11'
const GITHUB_LATEST = 'https://api.github.com/repos/knotport-ai/knotport/releases/latest'
const ZIP = 'Knotport-0.1.11-arm64-mac.zip'
const SIZE = 279_310_874
const SHA512 = `${'A'.repeat(85)}Q==`
const info = {
  version: '0.1.11',
  files: [{ url: ZIP, size: SIZE, sha512: SHA512 }],
  path: ZIP,
  sha512: SHA512,
  vendor: { daemonProtocolVersion: PROTOCOL_VERSION }
}

const OTHER_SHA512 = `${'B'.repeat(85)}Q==`
const OTHER_ARCHIVE = {
  updateInfo: {
    ...info,
    files: [{ ...info.files[0], sha512: OTHER_SHA512 }],
    sha512: OTHER_SHA512
  },
  isUpdateAvailable: true
}

function githubRelease(): Response {
  const asset = (name: string, size = SIZE) => ({
    name,
    size,
    state: 'uploaded',
    browser_download_url: `${GITHUB_FEED}/${name}`
  })
  return Response.json({
    tag_name: 'v0.1.11',
    html_url: 'https://github.com/knotport-ai/knotport/releases/tag/v0.1.11',
    draft: false,
    prerelease: false,
    published_at: '2026-12-25T08:00:00Z',
    assets: [asset('Knotport-0.1.11-arm64.dmg'), asset(ZIP), asset('latest-mac.yml', 400)]
  })
}

function serve(cdn: () => Response | Promise<Response>): void {
  netFetch.mockImplementation(async (url) => {
    if (url === `${CDN}/latest-mac.yml`) {
      return cdn()
    }
    if (url === GITHUB_LATEST) {
      return githubRelease()
    }
    throw new TypeError(`unexpected request ${url}`)
  })
}

const statuses: string[] = []

/** Records every status the updater publishes, including ones a later status replaces. */
class WatchedUpdaterSetup extends UpdaterSetup {
  protected override sendStatus(status: UpdateStatus, options?: { force?: boolean }): void {
    statuses.push(status.state)
    super.sendStatus(status, options)
  }
}

const feedUrls = (): string[] => autoUpdater.setFeedURL.mock.calls.map(([options]) => options.url)

/** Fails the way electron-updater does: the event first, then the rejected download. */
function failDownload(message: string): void {
  autoUpdater.downloadUpdate.mockImplementationOnce(async () => {
    autoUpdater.emit('error', new Error(message))
    throw new Error(message)
  })
}

async function offer(updater: UpdaterSetup): Promise<void> {
  updater.checkForUpdatesFromMenu()
  await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('available'))
}

describe('public Mac updates through the CDN', () => {
  let updater: UpdaterSetup

  beforeEach(() => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64')
    vi.stubEnv('KNOTPORT_UPDATE_CDN_URL', CDN)
    autoUpdater.removeAllListeners()
    nativeUpdater.removeAllListeners()
    autoUpdater.setFeedURL.mockClear()
    autoUpdater.downloadUpdate.mockReset()
    autoUpdater.checkForUpdates
      .mockReset()
      .mockResolvedValue({ updateInfo: info, isUpdateAvailable: true })
    netFetch.mockReset()
    statuses.length = 0
    updater = new WatchedUpdaterSetup()
    updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'off' })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('offers the CDN copy with differential downloads on', async () => {
    serve(() => new Response(stringify(info)))
    await offer(updater)
    expect(feedUrls()).toEqual([CDN])
    expect(autoUpdater.disableDifferentialDownload).toBe(false)
    expect(updater.getUpdateStatus()).toMatchObject({
      version: '0.1.11',
      publicRelease: { installerUrl: `${CDN}/Knotport-0.1.11-arm64.dmg`, canInstall: true }
    })
    expect(netFetch.mock.calls.map(([url]) => url)).toEqual([`${CDN}/latest-mac.yml`])
  })

  it('falls back to GitHub Releases when the CDN is down', async () => {
    serve(() => new Response('unavailable', { status: 503 }))
    await offer(updater)
    expect(feedUrls()).toEqual([GITHUB_FEED])
    expect(updater.getUpdateStatus()).toMatchObject({
      publicRelease: { installerUrl: `${GITHUB_FEED}/Knotport-0.1.11-arm64.dmg`, canInstall: true }
    })
  })

  it('falls back to GitHub Releases when electron-updater cannot read the CDN feed', async () => {
    serve(() => new Response(stringify(info)))
    autoUpdater.checkForUpdates
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_RESET'))
      .mockResolvedValue({ updateInfo: info, isUpdateAvailable: true })
    await offer(updater)
    expect(feedUrls()).toEqual([CDN, GITHUB_FEED])
    expect(updater.getUpdateStatus()).toMatchObject({ publicRelease: { canInstall: true } })
  })

  it('moves a failed CDN download to GitHub without showing an error', async () => {
    serve(() => new Response(stringify(info)))
    await offer(updater)
    autoUpdater.downloadUpdate
      .mockImplementationOnce(async () => {
        autoUpdater.emit('error', new Error('HTTP 502 from the CDN'))
        throw new Error('HTTP 502 from the CDN')
      })
      .mockImplementationOnce(async () => {
        autoUpdater.emit('download-progress', {
          percent: 13.4,
          transferred: 35 * 1024 * 1024,
          total: SIZE,
          bytesPerSecond: 420 * 1024
        })
        return []
      })
    updater.downloadUpdate()
    await vi.waitFor(() => expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2))
    expect(feedUrls()).toEqual([CDN, GITHUB_FEED])
    expect(statuses).not.toContain('error')
    expect(updater.getUpdateStatus()).toEqual({
      state: 'downloading',
      version: '0.1.11',
      percent: 13,
      transferred: 35 * 1024 * 1024,
      total: SIZE,
      bytesPerSecond: 420 * 1024
    })
  })

  it('reports the download failure when GitHub does not hold the same archive', async () => {
    serve(() => new Response(stringify(info)))
    await offer(updater)
    autoUpdater.downloadUpdate.mockImplementationOnce(async () => {
      autoUpdater.emit('error', new Error('HTTP 502 from the CDN'))
      throw new Error('HTTP 502 from the CDN')
    })
    autoUpdater.checkForUpdates.mockResolvedValue(OTHER_ARCHIVE)
    updater.downloadUpdate()
    await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('error'))
    expect(updater.getUpdateStatus()).toMatchObject({ message: 'HTTP 502 from the CDN' })
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('checks again before a retry when GitHub offered another archive', async () => {
    serve(() => new Response(stringify(info)))
    await offer(updater)
    failDownload('HTTP 502 from the CDN')
    autoUpdater.checkForUpdates.mockResolvedValue(OTHER_ARCHIVE)
    updater.downloadUpdate()
    await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('error'))
    autoUpdater.downloadUpdate.mockResolvedValue([])
    const checks = autoUpdater.checkForUpdates.mock.calls.length
    updater.downloadUpdate()
    // electron-updater still holds the refused manifest and would fetch its archive.
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2))
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(checks + 1)
    expect(updater.getUpdateStatus().state).toBe('downloading')
  })

  it('reports a failed GitHub download once, without trying another origin', async () => {
    serve(() => new Response('missing', { status: 404 }))
    await offer(updater)
    autoUpdater.downloadUpdate.mockImplementationOnce(async () => {
      autoUpdater.emit('error', new Error('HTTP 500 from GitHub'))
      throw new Error('HTTP 500 from GitHub')
    })
    updater.downloadUpdate()
    await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('error'))
    expect(feedUrls()).toEqual([GITHUB_FEED])
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  describe('in the background', () => {
    const timers: ReturnType<typeof setTimeout>[] = []

    beforeEach(() => {
      const start = globalThis.setTimeout
      // The routine checks a background updater arms must not outlive the test.
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers use only the plain callback form, not util.promisify.
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
        run: () => void,
        ms?: number,
        ...args: []
      ) => {
        const timer = start(run, ms, ...args)
        timers.push(timer)
        return timer
      }) as typeof setTimeout)
      autoUpdater.removeAllListeners()
      updater = new WatchedUpdaterSetup()
    })

    afterEach(() => {
      timers.splice(0).forEach((timer) => clearTimeout(timer))
    })

    function startAutomatic(mode: () => 'auto' | 'off' = () => 'auto'): void {
      updater.setupAutoUpdater(null, {
        getAutomaticUpdateMode: mode,
        signedStableBuild: true
      })
    }

    it('moves a failed CDN download to GitHub once and stays ready without a restart', async () => {
      serve(() => new Response(stringify(info)))
      failDownload('net::ERR_CONNECTION_RESET')
      autoUpdater.downloadUpdate.mockImplementationOnce(async () => {
        autoUpdater.emit('update-downloaded', { ...info, downloadedFile: '/fixture/update.zip' })
        return []
      })
      startAutomatic()
      await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('downloaded'))
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
      expect(feedUrls()).toEqual([CDN, GITHUB_FEED])
      expect(statuses).not.toContain('error')
      expect(updater.getUpdateStatus()).toEqual({
        state: 'downloaded',
        version: '0.1.11',
        automaticDownload: true
      })
      expect(autoUpdater.quitAndInstall).not.toHaveBeenCalled()
    })

    it('never downloads from a refused GitHub manifest, even after updates turn off and on', async () => {
      let mode: 'auto' | 'off' = 'auto'
      serve(() => new Response(stringify(info)))
      autoUpdater.checkForUpdates
        .mockResolvedValueOnce({ updateInfo: info, isUpdateAvailable: true })
        .mockResolvedValue(OTHER_ARCHIVE)
      failDownload('net::ERR_CONNECTION_RESET')
      autoUpdater.downloadUpdate.mockResolvedValue([])
      startAutomatic(() => mode)
      await vi.waitFor(() => expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('available'))
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
      for (mode of ['off', 'auto'] as const) {
        updater.applyAutomaticUpdatesSetting()
      }
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2))
      expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3)
    })

    it('returns to a quiet offer when both origins fail', async () => {
      serve(() => new Response(stringify(info)))
      failDownload('net::ERR_CONNECTION_RESET')
      failDownload('net::ERR_INTERNET_DISCONNECTED')
      startAutomatic()
      await vi.waitFor(() => expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('available'))
      expect(updater.getUpdateStatus()).toMatchObject({ automaticDownload: true })
      expect(statuses).not.toContain('error')
    })

    it('reports an archive that fails its checksum on both origins', async () => {
      serve(() => new Response(stringify(info)))
      failDownload('sha512 checksum mismatch, expected A, got B')
      failDownload('sha512 checksum mismatch, expected A, got B')
      startAutomatic()
      await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('error'))
      expect(updater.getUpdateStatus()).toMatchObject({
        automaticDownload: true,
        failurePhase: 'download'
      })
      expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(2)
    })
  })
})
