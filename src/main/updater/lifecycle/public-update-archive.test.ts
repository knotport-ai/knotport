import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type * as FsPromises from 'node:fs/promises'
import { chmod, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { DownloadedUpdateHelper } from 'electron-updater/out/DownloadedUpdateHelper'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROTOCOL_VERSION } from '../../daemon/protocol/daemon-protocol-version'
import { pinUpdateArchive, type UpdateArchiveFeed } from './public-update-archive'
import { UpdaterSetup } from './updater-setup'

const { jsUpdater, nativeUpdater } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return {
    jsUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: () => {},
      downloadUpdate: vi.fn<() => Promise<unknown>>()
    }),
    nativeUpdater: Object.assign(new EventEmitter(), {
      setFeedURL: vi.fn<(feed: UpdateArchiveFeed) => void>(),
      checkForUpdates: vi.fn<() => void>()
    })
  }
})

/** Runs before a file is deleted, so a test decides when the deletion ends. */
const deletion = vi.hoisted((): { hold: ((path: string) => Promise<void>) | null } => ({
  hold: null
}))
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof FsPromises>()
  return {
    ...actual,
    rm: async (path: string, options?: { force?: boolean; recursive?: boolean }) => {
      await deletion.hold?.(path)
      await actual.rm(path, options)
    }
  }
})

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), {
    isPackaged: true,
    getAppPath: () => '/fixture/ordinary/Resources/app.asar',
    getVersion: () => '0.1.10',
    quit: vi.fn<() => void>()
  }),
  autoUpdater: nativeUpdater,
  powerMonitor: new EventEmitter()
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => jsUpdater }))
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../mac-install/shipit-leftover-recovery', () => ({
  prepareThisProcessShipItStaging: () => null
}))
vi.mock('../mac-install/macos-update-running-instances', () => ({
  getMacUpdateRunningInstances: async () => []
}))
vi.mock('./automatic-install-blocking-work', () => ({
  hasAutomaticInstallBlockingWork: () => false,
  readPublicRestartBlockers: () => ({ inProcessTerminals: 0, sshTerminals: 0, workingChats: 0 })
}))
vi.mock('../../window/renderer-relays/editable-window-saves', () => ({
  saveEditableWindowsForUpdate: async () => ({
    outcome: 'saved',
    windows: { covered: () => true, release: () => {} }
  })
}))
vi.mock('./serve-supervisor-install-park', () => ({
  parkServeSupervisorsForInstall: async () => null,
  commitServeSupervisorPark: async () => {},
  releaseServeSupervisorPark: async () => {}
}))
vi.mock('./public-install-record', () => ({
  recordPublicInstallHandoff: async () => async () => {},
  settlePublicInstallHandoff: async () => {}
}))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

const APPROVED = Buffer.from('the approved archive')
const CHANGED = Buffer.from('not the approved archive')
const sha512 = (bytes: Buffer): string => createHash('sha512').update(bytes).digest('base64')
const NAME = 'Knotport-0.1.11-arm64-mac.zip'
const info = {
  version: '0.1.11',
  files: [{ url: NAME, size: APPROVED.length, sha512: sha512(APPROVED) }],
  path: NAME,
  sha512: sha512(APPROVED),
  releaseDate: '2026-12-28T00:00:00Z'
}
const fileInfo = { url: new URL(`https://downloads.example.test/${NAME}`), info: info.files[0] }

let folder: string
let archive: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'update-archive-'))
  archive = join(folder, 'pending', NAME)
  await mkdir(join(folder, 'pending'))
})

afterEach(async () => {
  deletion.hold = null
  await rm(folder, { recursive: true, force: true })
})

/** Reads a feed the way Squirrel does: the JSON first, then the archive it names. */
async function readFeed({ url, headers }: UpdateArchiveFeed): Promise<Buffer> {
  const offer: unknown = await (await fetch(url, { headers })).json()
  if (typeof offer !== 'object' || offer === null || !('url' in offer)) {
    throw new Error('The feed names no archive.')
  }
  return Buffer.from(await (await fetch(String(offer.url))).arrayBuffer())
}

describe('the archive Squirrel reads', () => {
  const pin = (ended = new AbortController().signal) =>
    pinUpdateArchive(archive, sha512(APPROVED), ended)

  it('stays the checked one while the file changes, moves or disappears, and leaves no copy', async () => {
    await writeFile(archive, APPROVED)
    const feed = await pin()
    expect(await readdir(join(folder, 'pending'))).toEqual([NAME])
    await writeFile(archive, CHANGED)
    expect(await readFeed(feed)).toEqual(APPROVED)
    await rm(archive)
    // A retry of the same install reads it again.
    expect(await readFeed(feed)).toEqual(APPROVED)
    expect((await fetch(feed.url)).status).toBe(401)
    expect((await fetch(`${feed.url}/other.zip`, { headers: feed.headers })).status).toBe(404)
  })

  it('keeps serving when a later attempt is refused or ends', async () => {
    await writeFile(archive, APPROVED)
    const feed = await pin()
    await writeFile(archive, CHANGED)
    await expect(pin()).rejects.toThrow('SHA-512 mismatch')
    await writeFile(archive, APPROVED)
    await expect(pin(AbortSignal.abort())).rejects.toThrow()
    expect(await readFeed(feed)).toEqual(APPROVED)
    const next = await pin()
    expect(await readFeed(next)).toEqual(APPROVED)
    await expect(readFeed(feed)).rejects.toThrow()
    expect(await readdir(join(folder, 'pending'))).toEqual([NAME])
  })
})

class FixtureUpdater extends UpdaterSetup {
  offer(): void {
    this.availableVersion = info.version
    this.publicMacRelease = {
      version: info.version,
      releaseUrl: '',
      installerUrl: '',
      feedUrl: '',
      releasedAt: 0,
      zip: { name: NAME, size: APPROVED.length, sha512: info.sha512 },
      daemonProtocolVersion: PROTOCOL_VERSION
    }
    this.verifiedFeedDigest = info.sha512
    this.sendStatus({ state: 'available', version: info.version, changelog: null })
  }
}

describe('installing a downloaded update', () => {
  let updater: FixtureUpdater
  let fetched: number
  let staged: Promise<Buffer>[]

  beforeEach(() => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin')
    vi.spyOn(process, 'arch', 'get').mockReturnValue('arm64')
    fetched = 0
    staged = []
    // electron-updater's own cache decides whether a download reads the network, or the file at all.
    const cache = new DownloadedUpdateHelper(folder)
    jsUpdater.downloadUpdate.mockImplementation(async () => {
      if (!(await cache.validateDownloadedPath(archive, info, fileInfo, console))) {
        fetched += 1
        await writeFile(archive, APPROVED)
        await cache.setDownloadedFile(archive, null, info, fileInfo, NAME, true)
      }
      jsUpdater.emit('update-downloaded', { ...info, downloadedFile: archive })
    })
    nativeUpdater.checkForUpdates.mockImplementation(() => {
      const feed = nativeUpdater.setFeedURL.mock.lastCall?.[0]
      staged.push(feed ? readFeed(feed) : Promise.reject(new Error('Squirrel has no feed.')))
    })
    updater = new FixtureUpdater()
    updater.setupAutoUpdater(null, { getAutomaticUpdateMode: () => 'off' })
    updater.offer()
  })

  afterEach(() => {
    updater.cancelPublicUpdateRestart()
    for (const emitter of [app, jsUpdater, nativeUpdater]) {
      emitter.removeAllListeners()
    }
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  /** Downloads without the restart, so the test can reach the file first. */
  async function download(): Promise<void> {
    updater.downloadUpdate()
    updater.cancelPublicUpdateRestart()
    await vi.waitFor(() => expect(updater.getUpdateStatus()).toEqual(READY))
  }

  const READY = { state: 'downloaded', version: info.version }

  const refused = () =>
    vi.waitFor(() =>
      expect(updater.getUpdateStatus()).toMatchObject({
        state: 'error',
        message: expect.stringContaining('Download it again.')
      })
    )

  const ways: Record<string, () => Promise<unknown>> = {
    changed: () => writeFile(archive, CHANGED),
    replaced: async () => {
      await writeFile(join(folder, 'other.zip'), CHANGED)
      await rename(join(folder, 'other.zip'), archive)
    },
    missing: () => rm(archive),
    ...(process.getuid?.() === 0 ? {} : { unreadable: () => chmod(archive, 0) })
  }
  it.each(Object.keys(ways))('refuses a %s archive and downloads it anew', async (way) => {
    await download()
    await ways[way]?.()
    updater.quitAndInstall('manual')
    await refused()
    expect(staged).toEqual([])
    expect(updater.isQuittingForUpdate()).toBe(false)
    updater.downloadUpdate()
    await vi.waitFor(() => expect(staged).toHaveLength(1))
    expect(await staged[0]).toEqual(APPROVED)
    expect(fetched).toBe(2)
  })

  it('refuses a changed file that a repeated download reused without reading it', async () => {
    await download()
    updater.quitAndInstall('manual')
    await vi.waitFor(() => expect(staged).toHaveLength(1))
    await staged[0]
    nativeUpdater.emit('error', new Error('could not unpack'))
    await writeFile(archive, CHANGED)
    updater.downloadUpdate()
    await refused()
    expect(fetched).toBe(1)
    expect(staged).toHaveLength(1)
    updater.downloadUpdate()
    await vi.waitFor(() => expect(staged).toHaveLength(2))
    expect(await staged[1]).toEqual(APPROVED)
    expect(fetched).toBe(2)
  })

  const exits: Record<string, () => void> = {
    'Restart to update': () => updater.quitAndInstall('manual'),
    'a held quit': () => app.emit('before-quit', { preventDefault: () => {} }),
    'a held restart': () => updater.installPublicUpdateOnRestart(app.quit)
  }
  it.each(Object.keys(exits))(
    'stays open when Cancel ends %s while the changed archive is being deleted',
    async (exit) => {
      const stayedOpen = vi.fn<() => void>()
      updater.setupAutoUpdater(null, {
        getAutomaticUpdateMode: () => 'off',
        onExitInstallAborted: stayedOpen
      })
      await download()
      await writeFile(archive, CHANGED)
      const reached = Promise.withResolvers<void>()
      const open = Promise.withResolvers<void>()
      deletion.hold = (path) => {
        if (path !== archive) {
          return Promise.resolve()
        }
        reached.resolve()
        return open.promise
      }
      exits[exit]?.()
      await reached.promise
      expect(updater.isQuittingForUpdate()).toBe(true)
      updater.cancelPublicUpdateRestart()
      expect(updater.isQuittingForUpdate()).toBe(false)
      expect(stayedOpen).toHaveBeenCalledTimes(exit === 'Restart to update' ? 0 : 1)
      open.resolve()
      await refused()
      // Longer than a held quit or restart takes to leave.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(app.quit).not.toHaveBeenCalled()
      expect(staged).toEqual([])
      updater.downloadUpdate()
      await vi.waitFor(() => expect(staged).toHaveLength(1))
      expect(await staged[0]).toEqual(APPROVED)
    }
  )

  it('lets a held quit leave without a changed archive', async () => {
    await download()
    await writeFile(archive, CHANGED)
    const preventDefault = vi.fn<() => void>()
    app.emit('before-quit', { preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(app.quit).toHaveBeenCalledOnce())
    app.emit('before-quit', { preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(staged).toEqual([])
  })
})
