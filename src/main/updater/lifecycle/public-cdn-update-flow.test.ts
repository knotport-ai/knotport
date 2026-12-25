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
  getLinuxPackageType: () => null,
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('./automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../../window/renderer-relays/native-unload-coordinator', () => ({
  prepareRendererForUpdate: async () => () => {}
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
    autoUpdater.checkForUpdates.mockResolvedValue({
      updateInfo: { ...info, files: [{ ...info.files[0], sha512: `${'B'.repeat(85)}Q==` }] },
      isUpdateAvailable: true
    })
    updater.downloadUpdate()
    await vi.waitFor(() => expect(updater.getUpdateStatus().state).toBe('error'))
    expect(updater.getUpdateStatus()).toMatchObject({ message: 'HTTP 502 from the CDN' })
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledTimes(1)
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
})
