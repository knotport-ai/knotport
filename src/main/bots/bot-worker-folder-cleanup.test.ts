// A finished worker's folder leaves the sidebar once its report was read and is deleted a week after, but
// only while it is still the very folder Knotport made and nobody has another use for it.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { hostWorktreeTarget } from '../../shared/worktree/host-qualified-identity'
import { readOtherProfilePlaces } from '../knotport-profiles/catalog/other-profile-places'
import {
  getKnotportProfileDataFile,
  getKnotportProfileIndexPath,
  getKnotportProfileStateDatabaseFile
} from '../knotport-profiles/profile-storage-paths'
import { testState } from '../persistence/persistence-test-harness'
import { reopenWorkerFolder } from './bot-worker-folder'
import {
  startWorkerFolderCleanup,
  tidyWorkerFolders,
  tidyWorkerFoldersAfterTurn,
  WORKER_FOLDER_KEPT_MS,
  WORKER_FOLDER_SWEEP_MS
} from './bot-worker-folder-cleanup'
import { readWorkerFolderRecord } from './bot-worker-folder-record'
import {
  closeTestDataFolder,
  createWorkerFolderFixture,
  keepsReview,
  makeTwoProfiles,
  openTestDataFolder,
  profileStore,
  putAwayWorker,
  type WorkerFolderFixture
} from './bot-worker-folder.test-fixture'

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../knotport-profiles/catalog/other-profile-places', { spy: true })

const DAY = 24 * 60 * 60 * 1000
const WEEK = WORKER_FOLDER_KEPT_MS
let fixture: WorkerFolderFixture
const databases: { close(): void }[] = []

async function open(...args: Parameters<typeof createWorkerFolderFixture>) {
  const made = await createWorkerFolderFixture(...args)
  databases.push(made.db)
  return made
}

beforeEach(async () => {
  openTestDataFolder()
  fixture = await open()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  databases.splice(0).forEach((db) => db.close())
  await closeTestDataFolder()
})

const putAway = (on: WorkerFolderFixture = fixture) => putAwayWorker(on)

describe("a finished worker's folder", () => {
  it('stays while the worker runs and until its report was read, then leaves the sidebar', async () => {
    const { runtime, folderOf } = fixture
    const worker = await fixture.start()
    await tidyWorkerFolders(runtime)
    expect(folderOf(worker.dispatchId).isArchived).toBe(false)

    const report = fixture.finish(worker, false)
    await tidyWorkerFolders(runtime)
    expect(folderOf(worker.dispatchId).isArchived).toBe(false)

    fixture.read(report)
    await tidyWorkerFolders(runtime)
    const folder = folderOf(worker.dispatchId)
    expect(folder.isArchived).toBe(true)
    // A file the report names still opens.
    expect(existsSync(folder.folderPath)).toBe(true)

    await reopenWorkerFolder(runtime, folderWorkspaceKey(folder.id))
    expect(folderOf(worker.dispatchId).isArchived).toBe(false)
  })

  it('is deleted with its workspace and record a week after it was put away', async () => {
    const { runtime, store, root, home, bot } = fixture
    const { folder, path, at } = await putAway()
    await tidyWorkerFolders(runtime, at + WEEK - 1)
    expect(keepsReview(path)).toBe(true)

    expect(await tidyWorkerFolders(runtime, at + WEEK)).toBe(false)
    expect(store.getFolderWorkspace(folder.id)).toBeUndefined()
    expect(readdirSync(root.path)).toEqual([])
    // The bot's own home is no worker folder.
    expect(existsSync(join(home, 'SOUL.md'))).toBe(true)
    expect(store.getFolderWorkspace(bot.folderWorkspaceId)).toBeDefined()
  })

  it('gets its whole week from when a report read long after was read', async () => {
    const { runtime } = fixture
    const worker = await fixture.start()
    const report = fixture.finish(worker, false)
    const { folderPath } = fixture.folderOf(worker.dispatchId)
    writeFileSync(join(folderPath, 'review.md'), 'Two sections are too long.')
    const later = Date.now() + 30 * DAY
    await tidyWorkerFolders(runtime, later)
    expect(fixture.folderOf(worker.dispatchId).isArchived).toBe(false)

    fixture.read(report)
    await tidyWorkerFolders(runtime, later)
    expect(fixture.folderOf(worker.dispatchId).isArchived).toBe(true)
    await tidyWorkerFolders(runtime, later + WEEK - 1)
    expect(keepsReview(folderPath)).toBe(true)
    await tidyWorkerFolders(runtime, later + WEEK)
    expect(existsSync(folderPath)).toBe(false)
  })

  it('starts its week over once a follow-up brought it back', async () => {
    const { runtime, root } = fixture
    const { dispatchId, folder, path, at } = await putAway()
    await reopenWorkerFolder(runtime, folderWorkspaceKey(folder.id))
    expect((await readWorkerFolderRecord(root, dispatchId))?.archivedAt).toBeUndefined()

    await tidyWorkerFolders(runtime, at + WEEK)
    expect(fixture.folderOf(dispatchId).isArchived).toBe(true)
    await tidyWorkerFolders(runtime, at + 2 * WEEK - 1)
    expect(keepsReview(path)).toBe(true)
    await tidyWorkerFolders(runtime, at + 2 * WEEK)
    expect(existsSync(path)).toBe(false)
  })

  it('stays for as long as its owner pins it, and gets a week after', async () => {
    const { runtime, store } = fixture
    const { folder, path, at } = await putAway()
    store.updateFolderWorkspace(folder.id, { isPinned: true })
    await tidyWorkerFolders(runtime, at + 10 * WEEK)
    expect(keepsReview(path)).toBe(true)

    store.updateFolderWorkspace(folder.id, { isPinned: false })
    await tidyWorkerFolders(runtime, at + 10 * WEEK)
    await tidyWorkerFolders(runtime, at + 11 * WEEK - 1)
    expect(keepsReview(path)).toBe(true)
    await tidyWorkerFolders(runtime, at + 11 * WEEK)
    expect(existsSync(path)).toBe(false)
  })

  it('stays while a worker of a paired computer runs in it', async () => {
    const { runtime, db } = fixture
    const { folder, path, at } = await putAway()
    db.db
      .prepare(
        `INSERT INTO remote_dispatch_attachments
           (dispatch_id, task_id, home_peer_fingerprint, runtime_epoch, state, worktree_id)
         VALUES ('ctx_paired', 'task_paired', 'peer', 'epoch', 'ready', ?)`
      )
      .run(folderWorkspaceKey(folder.id))
    await tidyWorkerFolders(runtime, at + WEEK)
    expect(keepsReview(path)).toBe(true)
  })

  it('stays while a terminal is open in it', async () => {
    const { runtime } = fixture
    const { path, at } = await putAway()
    vi.mocked(runtime.listTerminals).mockResolvedValue({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only how many there are is read.
      terminals: [{ handle: 'term_owner' } as never],
      totalCount: 1,
      truncated: false
    })
    await tidyWorkerFolders(runtime, at + WEEK)
    expect(keepsReview(path)).toBe(true)
  })

  it.each([
    ['a turn whose worker closes later', tidyWorkerFoldersAfterTurn],
    ['a restart', startWorkerFolderCleanup]
  ])('leaves the sidebar after %s, and nothing looks again once none is left', async (_, begin) => {
    const { runtime } = fixture
    const worker = await fixture.start()
    const clock = vi.spyOn(Date, 'now')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await begin(runtime)
      await vi.advanceTimersByTimeAsync(WORKER_FOLDER_SWEEP_MS)
      // It still ran at the first look, so a later one takes it.
      expect(fixture.folderOf(worker.dispatchId).isArchived).toBe(false)
      fixture.finish(worker)
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(2 * WORKER_FOLDER_SWEEP_MS)
        expect(fixture.folderOf(worker.dispatchId).isArchived).toBe(true)
      })

      clock.mockReturnValue(Date.now() + WEEK)
      expect(await tidyWorkerFolders(runtime)).toBe(false)
      const looks = vi.mocked(runtime.requireStore)
      await vi.waitFor(async () => {
        looks.mockClear()
        await vi.advanceTimersByTimeAsync(WEEK)
        expect(looks).not.toHaveBeenCalled()
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('goes too when its workspace was deleted by hand, after the same week', async () => {
    const { runtime } = fixture
    const worker = await fixture.start()
    fixture.finish(worker)
    const { id, folderPath } = fixture.folderOf(worker.dispatchId)
    writeFileSync(join(folderPath, 'review.md'), 'Two sections are too long.')
    await runtime.deleteFolderWorkspace(id)
    const at = Date.now()
    await tidyWorkerFolders(runtime, at)
    await tidyWorkerFolders(runtime, at + WEEK - 1)
    expect(keepsReview(folderPath)).toBe(true)
    await tidyWorkerFolders(runtime, at + WEEK)
    expect(existsSync(folderPath)).toBe(false)
  })
})

describe('a worker folder that changed while it was being deleted', () => {
  /** Runs `change` while the workspace's terminals are being ended, a week after it was put away. */
  async function deleteWhile(
    worker: Awaited<ReturnType<typeof putAway>>,
    change: () => unknown
  ): Promise<void> {
    fixture.duringDeletion.mockImplementationOnce(async () => {
      await change()
    })
    await tidyWorkerFolders(fixture.runtime, worker.at + WEEK)
    expect(fixture.duringDeletion).toHaveBeenCalledOnce()
  }

  it('keeps both the folder and the one its workspace was pointed at', async () => {
    const { store } = fixture
    const worker = await putAway()
    const other = join(testState.dir, 'thesis')
    mkdirSync(other)
    writeFileSync(join(other, 'review.md'), 'mine')
    await deleteWhile(worker, () =>
      store.updateFolderWorkspace(worker.folder.id, { folderPath: other })
    )
    expect(keepsReview(other)).toBe(true)
    expect(keepsReview(worker.path)).toBe(true)
    expect(store.getFolderWorkspace(worker.folder.id)?.folderPath).toBe(other)

    // What it left behind goes a week later; the folder it has now never does.
    await tidyWorkerFolders(fixture.runtime, worker.at + 2 * WEEK)
    expect(existsSync(worker.path)).toBe(false)
    expect(keepsReview(other)).toBe(true)
  })

  it('keeps one its owner pinned meanwhile', async () => {
    const { store } = fixture
    const worker = await putAway()
    await deleteWhile(worker, () =>
      store.updateFolderWorkspace(worker.folder.id, { isPinned: true })
    )
    expect(keepsReview(worker.path)).toBe(true)
    expect(store.getFolderWorkspace(worker.folder.id)?.isPinned).toBe(true)
  })

  it('gives way to a follow-up that came meanwhile', async () => {
    const { runtime, store, db } = fixture
    const worker = await putAway()
    let reopened: Promise<void> | undefined
    await deleteWhile(worker, async () => {
      // The follow-up's Dispatch names the workspace before anything is placed in it.
      db.db
        .prepare(`UPDATE worker_dispatches SET state = 'starting' WHERE dispatch_id = ?`)
        .run(worker.dispatchId)
      reopened = reopenWorkerFolder(runtime, folderWorkspaceKey(worker.folder.id))
      // It waits for the cleanup, whose last write would otherwise start the folder's week again: many
      // times the reads it needs go by, and it has changed nothing.
      for (let reads = 0; reads < 50; reads++) {
        await readWorkerFolderRecord(fixture.root, worker.dispatchId)
      }
      expect(store.getFolderWorkspace(worker.folder.id)?.isArchived).toBe(true)
    })
    await reopened
    expect(keepsReview(worker.path)).toBe(true)
    expect(store.getFolderWorkspace(worker.folder.id)?.isArchived).toBe(false)
    expect(
      (await readWorkerFolderRecord(fixture.root, worker.dispatchId))?.archivedAt
    ).toBeUndefined()
  })

  it('keeps one another workspace was made in meanwhile', async () => {
    const { store } = fixture
    const worker = await putAway()
    await deleteWhile(worker, () => fixture.makeWorkspace('Twin', worker.path))
    expect(keepsReview(worker.path)).toBe(true)
    expect(store.getFolderWorkspace(worker.folder.id)).toBeDefined()
  })

  it('leaves a directory someone put in its place', async () => {
    const worker = await putAway()
    await deleteWhile(worker, () => {
      renameSync(worker.path, join(testState.dir, 'moved-away'))
      mkdirSync(worker.path)
      writeFileSync(join(worker.path, 'review.md'), 'mine')
    })
    await tidyWorkerFolders(fixture.runtime, worker.at + 3 * WEEK)
    expect(keepsReview(worker.path)).toBe(true)
    expect(keepsReview(join(testState.dir, 'moved-away'))).toBe(true)
  })
})

describe('what is never deleted', () => {
  it.each([
    ['a second workspace on it', (path: string) => fixture.makeWorkspace('Twin', path)],
    [
      'a workspace on a folder in it',
      (path: string) => {
        mkdirSync(join(path, 'site'))
        return fixture.makeWorkspace('Site', join(path, 'site'))
      }
    ],
    [
      'a project in it',
      (path: string) =>
        fixture.store.addRepo({
          id: 'repo-in-folder',
          path: join(path, 'site'),
          displayName: 'site',
          badgeColor: '#000000',
          addedAt: 0
        })
    ]
  ])('a worker folder with %s', async (_, use) => {
    const { path, at } = await putAway()
    await use(path)
    await tidyWorkerFolders(fixture.runtime, at + WEEK)
    await tidyWorkerFolders(fixture.runtime, at + 3 * WEEK)
    expect(keepsReview(path)).toBe(true)
  })

  it('anything among the worker folders that has no record of its own', async () => {
    const { root, runtime } = fixture
    const { path, at } = await putAway()
    const strangers = ['notes', 'ctx_unknown', 'ctx_foreign', 'ctx_broken']
    for (const name of strangers) {
      mkdirSync(join(root.path, name))
      writeFileSync(join(root.path, name, 'review.md'), 'mine')
    }
    const record = { version: 1, profileId: 'local-other', dispatchId: 'ctx_foreign', createdAt: 0 }
    writeFileSync(join(root.path, 'ctx_foreign.json'), JSON.stringify({ ...record, archivedAt: 1 }))
    writeFileSync(join(root.path, 'ctx_broken.json'), '{"version":1,')
    await tidyWorkerFolders(runtime, at + WEEK)
    await tidyWorkerFolders(runtime, at + 3 * WEEK)
    expect(existsSync(path)).toBe(false)
    for (const name of strangers) {
      expect(keepsReview(join(root.path, name))).toBe(true)
    }
  })

  it('a folder reached through a link', async () => {
    const { root, runtime } = fixture
    const { path, at } = await putAway()
    // The same directory with the same identity, but the root now leads somewhere else.
    renameSync(root.path, join(testState.dir, 'archive'))
    symlinkSync(join(testState.dir, 'archive'), root.path)
    await tidyWorkerFolders(runtime, at + WEEK)
    await tidyWorkerFolders(runtime, at + 3 * WEEK)
    expect(keepsReview(path)).toBe(true)
  })

  it('a folder whose record never learned which directory was made, unless it is empty', async () => {
    const { root, runtime } = fixture
    for (const [id, filled] of Object.entries({ ctx_filled: true, ctx_empty: false })) {
      mkdirSync(join(root.path, id), { recursive: true })
      if (filled) {
        writeFileSync(join(root.path, id, 'review.md'), 'mine')
      }
      const record = { version: 1, profileId: root.profileId, dispatchId: id, createdAt: 0 }
      writeFileSync(join(root.path, `${id}.json`), JSON.stringify(record))
    }
    const at = Date.now()
    await tidyWorkerFolders(runtime, at)
    await tidyWorkerFolders(runtime, at + WEEK)
    expect(keepsReview(join(root.path, 'ctx_filled'))).toBe(true)
    expect(existsSync(join(root.path, 'ctx_empty'))).toBe(false)
  })
})

describe("another profile's worker folders", () => {
  /** Two profiles of one data folder, each opened as the app does after a restart into it. */
  async function openTwoProfiles() {
    const { first, second } = makeTwoProfiles()
    const a = await open(profileStore(first))
    const b = await open(profileStore(second))
    return { first, second, a, b }
  }

  it('are left alone, pinned, unread or neither, however long this one runs', async () => {
    const { a, b, first, second } = await openTwoProfiles()
    expect([a.root.profileId, b.root.profileId]).toEqual([first, second])
    const pinned = await putAway(a)
    a.store.updateFolderWorkspace(pinned.folder.id, { isPinned: true })
    const plain = await putAway(a)
    const unread = await a.start()
    a.finish(unread, false)
    const unreadPath = a.folderOf(unread.dispatchId).folderPath
    writeFileSync(join(unreadPath, 'review.md'), 'Two sections are too long.')
    const own = await putAway(b)
    a.store.flushOrThrow()

    for (const wait of [1, 2, 3]) {
      await tidyWorkerFolders(b.runtime, own.at + wait * WEEK)
    }
    expect(existsSync(own.path)).toBe(false)
    expect([pinned.path, plain.path, unreadPath].map(keepsReview)).toEqual([true, true, true])

    // Back in the first one, only what is its own to delete goes.
    b.store.flushOrThrow()
    await tidyWorkerFolders(a.runtime, plain.at + WEEK)
    expect([pinned.path, plain.path, unreadPath].map(keepsReview)).toEqual([true, false, true])
  })

  it('keep a folder one of their workspaces is on', async () => {
    const { a, b } = await openTwoProfiles()
    const shared = await putAway(b)
    const guest = await a.makeWorkspace('Guest', shared.path)
    a.store.flushOrThrow()
    await tidyWorkerFolders(b.runtime, shared.at + WEEK)
    expect(keepsReview(shared.path)).toBe(true)

    a.store.removeFolderWorkspace(guest.id)
    a.store.flushOrThrow()
    await tidyWorkerFolders(b.runtime, shared.at + 2 * WEEK)
    expect(existsSync(shared.path)).toBe(false)
  })

  it.each([
    [
      'a project',
      ({ store }: WorkerFolderFixture, path: string) =>
        store.addRepo({
          id: 'repo-in-folder',
          path: join(path, 'site'),
          displayName: 'site',
          badgeColor: '#000000',
          addedAt: 0
        })
    ],
    [
      'a worktree',
      ({ store }: WorkerFolderFixture, path: string) =>
        store.setWorktreeMeta(
          hostWorktreeTarget({ id: `repo-elsewhere::${join(path, 'site-fix')}`, hostId: 'local' }),
          { comment: 'fix' }
        )
    ],
    [
      'a project group',
      ({ store }: WorkerFolderFixture, path: string) =>
        store.createProjectGroup({
          name: 'Sites',
          parentPath: join(path, 'sites'),
          connectionId: null,
          parentGroupId: null,
          createdFrom: 'manual'
        })
    ],
    [
      'a project named by where the folder really is',
      ({ store }: WorkerFolderFixture, path: string) =>
        store.addRepo({
          id: 'repo-in-folder',
          path: join(realpathSync(path), 'site'),
          displayName: 'site',
          badgeColor: '#000000',
          addedAt: 0
        })
    ]
  ])('keep a folder one of them has %s in', async (_, open) => {
    const { a, b } = await openTwoProfiles()
    const shared = await putAway(b)
    open(a, shared.path)
    a.store.flushOrThrow()
    await tidyWorkerFolders(b.runtime, shared.at + WEEK)
    await tidyWorkerFolders(b.runtime, shared.at + 3 * WEEK)
    expect(keepsReview(shared.path)).toBe(true)
  })

  it('are read once for all the folders whose week is over', async () => {
    const { a, b } = await openTwoProfiles()
    a.store.flushOrThrow()
    const paths = [(await putAway(b)).path, (await putAway(b)).path]
    vi.mocked(readOtherProfilePlaces).mockClear()
    // None is read before one is over.
    await tidyWorkerFolders(b.runtime)
    expect(readOtherProfilePlaces).not.toHaveBeenCalled()
    await tidyWorkerFolders(b.runtime, Date.now() + WEEK)
    expect(readOtherProfilePlaces).toHaveBeenCalledOnce()
    expect(paths.some(keepsReview)).toBe(false)
  })

  it.each([
    [
      "one's saved state",
      (id: string) =>
        writeFileSync(getKnotportProfileStateDatabaseFile(id, testState.dir), 'not a database')
    ],
    [
      'the folder workspaces one saved before it had a database',
      (id: string) =>
        writeFileSync(
          getKnotportProfileDataFile(id, testState.dir),
          JSON.stringify({ repos: [], folderWorkspaces: { shared: 'damaged' } })
        )
    ],
    [
      'the list of profiles',
      () => {
        const index = getKnotportProfileIndexPath(testState.dir)
        writeFileSync(index, '{')
        writeFileSync(`${index}.bak`, '{')
      }
    ],
    [
      'the list of profiles, though its backup from before the second one can,',
      () => {
        const index = getKnotportProfileIndexPath(testState.dir)
        const listed: { profiles: unknown[] } = JSON.parse(readFileSync(index, 'utf8'))
        writeFileSync(
          `${index}.bak`,
          JSON.stringify({ ...listed, profiles: listed.profiles.slice(0, 1) })
        )
        writeFileSync(index, '{')
      }
    ]
  ])('keep every folder while %s cannot be read', async (_, damage) => {
    const { first, second } = makeTwoProfiles()
    const own = await open(profileStore(first))
    const { path, at } = await putAway(own)
    damage(second)
    await tidyWorkerFolders(own.runtime, at + WEEK)
    await tidyWorkerFolders(own.runtime, at + 3 * WEEK)
    expect(keepsReview(path)).toBe(true)
  })
})
