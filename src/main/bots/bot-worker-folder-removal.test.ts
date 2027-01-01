// A worker's folder is deleted for good, so what is removed must be the very directory Knotport made:
// whatever changes under the cleanup keeps its files, and gets nothing written over it either.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { testState } from '../persistence/persistence-test-harness'
import { reopenWorkerFolder } from './bot-worker-folder'
import { tidyWorkerFolders, WORKER_FOLDER_KEPT_MS as WEEK } from './bot-worker-folder-cleanup'
import { releaseEmptyWorkerFolder, reserveWorkerFolder } from './bot-worker-folder-record'
import {
  closeTestDataFolder,
  createWorkerFolderFixture,
  everythingIn,
  keepsReview,
  openTestDataFolder,
  putAwayWorker,
  type WorkerFolderFixture
} from './bot-worker-folder.test-fixture'

/** What happens right before and after the folder is moved aside, and before it is removed there. */
const during = vi.hoisted(() => ({
  beforeMove: (): void => undefined,
  afterMove: (): void => undefined,
  beforeRemoval: (): void => undefined
}))

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  const rename: typeof actual.rename = async (from, to) => {
    const isMove = /[\\/]\.removing-[^\\/]+[\\/][^\\/]+$/u.test(String(to))
    if (isMove) {
      during.beforeMove()
    }
    await actual.rename(from, to)
    if (isMove) {
      during.afterMove()
    }
  }
  const rm: typeof actual.rm = async (path, options) => {
    if (String(path).includes('.removing-')) {
      during.beforeRemoval()
    }
    await actual.rm(path, options)
  }
  return { ...actual, rename, rm, default: { ...actual, rename, rm } }
})

let fixture: WorkerFolderFixture
let worker: Awaited<ReturnType<typeof putAwayWorker>>
let recordFile: string

beforeEach(async () => {
  openTestDataFolder()
  fixture = await createWorkerFolderFixture()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  worker = await putAwayWorker(fixture)
  recordFile = join(fixture.root.path, `${worker.dispatchId}.json`)
})

afterEach(async () => {
  during.beforeMove = during.afterMove = during.beforeRemoval = () => undefined
  fixture.db.close()
  await closeTestDataFolder()
})

const tidy = (weeks: number): Promise<boolean> =>
  tidyWorkerFolders(fixture.runtime, worker.at + weeks * WEEK)

describe('a folder someone changes at the last moment', () => {
  const swapFor = (put: (path: string) => void) => () => {
    renameSync(worker.path, join(testState.dir, 'moved-away'))
    put(worker.path)
  }

  it.each([
    [
      'another directory',
      (path: string) => {
        mkdirSync(path)
        writeFileSync(join(path, 'review.md'), 'mine')
      }
    ],
    [
      'a link to one',
      (path: string) => {
        mkdirSync(join(testState.dir, 'mine'))
        writeFileSync(join(testState.dir, 'mine', 'review.md'), 'mine')
        symlinkSync(join(testState.dir, 'mine'), path)
      }
    ]
  ])('is put back once it turns out to be %s', async (_, put) => {
    const record = readFileSync(recordFile, 'utf8')
    // After the last look at its place, and before anything is removed.
    during.beforeMove = swapFor(put)
    await tidy(1)
    during.beforeMove = () => undefined
    await tidy(3)
    expect(readFileSync(join(worker.path, 'review.md'), 'utf8')).toBe('mine')
    expect(keepsReview(join(testState.dir, 'moved-away'))).toBe(true)
    // Nor is anything written for a folder that is somebody else's by now.
    expect(readFileSync(recordFile, 'utf8')).toBe(record)
    expect(readdirSync(fixture.root.path).toSorted()).toEqual([
      worker.dispatchId,
      `${worker.dispatchId}.json`
    ])
  })

  it.each([
    ['a folder with files', ['review.md']],
    ['an empty folder', []]
  ])('is kept beside what was put at its place meanwhile: %s', async (_, files) => {
    let put: string[] = []
    during.afterMove = () => {
      mkdirSync(worker.path)
      files.forEach((name) => writeFileSync(join(worker.path, name), 'mine'))
      put = [String(lstatSync(worker.path).ino), ...everythingIn(worker.path)]
    }
    await tidy(1)
    await tidy(3)
    expect([String(lstatSync(worker.path).ino), ...everythingIn(worker.path)]).toEqual(put)
    const aside = join(fixture.root.path, `.removing-${worker.dispatchId}`, worker.dispatchId)
    expect(keepsReview(aside)).toBe(true)
  })

  it('is put back, with another week, when a worker needs it after all', async () => {
    const needed = (state: string) => () =>
      void fixture.db.db
        .prepare('UPDATE worker_dispatches SET state = ? WHERE dispatch_id = ?')
        .run(state, worker.dispatchId)
    during.afterMove = needed('starting')
    await tidy(1)
    expect(keepsReview(worker.path)).toBe(true)
    during.afterMove = () => undefined
    needed('succeeded')()
    await tidy(1.5)
    expect(keepsReview(worker.path)).toBe(true)
    await tidy(2)
    expect(readdirSync(fixture.root.path)).toEqual([])
  })

  it('is removed by a later look when its removal was cut short', async () => {
    const record = readFileSync(recordFile, 'utf8')
    during.beforeRemoval = () => {
      throw new Error('disk busy')
    }
    expect(await tidy(1)).toBe(true)
    expect(existsSync(worker.path)).toBe(false)
    expect(readFileSync(recordFile, 'utf8')).toBe(record)

    during.beforeRemoval = () => undefined
    expect(await tidy(1)).toBe(false)
    expect(readdirSync(fixture.root.path)).toEqual([])
  })

  it('is left alone while something unknown is where it would be moved', async () => {
    const aside = join(fixture.root.path, `.removing-${worker.dispatchId}`)
    mkdirSync(aside)
    writeFileSync(join(aside, 'notes.md'), 'mine')
    await tidy(1)
    await tidy(3)
    expect(keepsReview(worker.path)).toBe(true)
    expect(readFileSync(join(aside, 'notes.md'), 'utf8')).toBe('mine')
    // An empty one is only what a removal cut short left.
    unlinkSync(join(aside, 'notes.md'))
    await tidy(5)
    expect(readdirSync(fixture.root.path)).toEqual([])
  })
})

describe('what a removal finds beside the folder', () => {
  it('is left alone when a link there leads to the folder somewhere else', async () => {
    const elsewhere = join(testState.dir, 'moved-away')
    mkdirSync(elsewhere)
    renameSync(worker.path, join(elsewhere, worker.dispatchId))
    symlinkSync(elsewhere, join(fixture.root.path, `.removing-${worker.dispatchId}`))
    const before = everythingIn(fixture.root.path)
    await tidy(1)
    await tidy(3)
    expect(keepsReview(join(elsewhere, worker.dispatchId))).toBe(true)
    expect(everythingIn(fixture.root.path)).toEqual(before)
  })

  it('keeps a record that was written anew while the files went', async () => {
    const text = JSON.stringify({ written: 'by somebody else' })
    during.beforeRemoval = () => writeFileSync(recordFile, text)
    await tidy(1)
    expect(existsSync(worker.path)).toBe(false)
    expect(readFileSync(recordFile, 'utf8')).toBe(text)
  })
})

describe('a folder that is another one by the time it is looked at', () => {
  const swap = () => {
    renameSync(worker.path, join(testState.dir, 'moved-away'))
    mkdirSync(worker.path)
    writeFileSync(join(worker.path, 'review.md'), 'mine')
  }

  it('stays listed, with nothing written, when its week has not begun', async () => {
    fixture.store.updateFolderWorkspace(worker.folder.id, { isArchived: false })
    swap()
    const before = everythingIn(fixture.root.path)
    expect(await tidy(0)).toBe(false)
    expect(everythingIn(fixture.root.path)).toEqual(before)
    expect(fixture.folderOf(worker.dispatchId).isArchived).toBe(false)
  })

  it('keeps its workspace too when it was swapped just before that would go', async () => {
    let before: string[] = []
    vi.spyOn(fixture.runtime, 'listTerminals').mockImplementationOnce(async () => {
      swap()
      before = everythingIn(fixture.root.path)
      return { terminals: [], totalCount: 0, truncated: false }
    })
    await tidy(1)
    expect(before).not.toEqual([])
    expect(everythingIn(fixture.root.path)).toEqual(before)
    expect(fixture.duringDeletion).not.toHaveBeenCalled()
    expect(fixture.folderOf(worker.dispatchId).id).toBe(worker.folder.id)
  })
})

describe('a record that changes while the terminals of its workspace are ended', () => {
  const changed = (change: Record<string, unknown>) => () => {
    const record: unknown = JSON.parse(readFileSync(recordFile, 'utf8'))
    writeFileSync(recordFile, JSON.stringify({ ...Object(record), ...change }))
  }

  it.each([
    ['another inode', changed({ directory: { device: '1', inode: '1' } })],
    ['no directory', changed({ directory: undefined })],
    ['another workspace', changed({ workspaceId: 'somebody-elses' })],
    ['another time', changed({ createdAt: 1 })],
    ['nothing Knotport can read', () => writeFileSync(recordFile, '{')],
    ['nothing, for it is gone', () => unlinkSync(recordFile)]
  ])('keeps the folder and what the record says now: %s', async (_, change) => {
    let after: string[] = []
    fixture.duringDeletion.mockImplementationOnce(async () => {
      change()
      after = everythingIn(fixture.root.path)
    })
    await tidy(1)
    expect(fixture.duringDeletion).toHaveBeenCalledOnce()
    expect(keepsReview(worker.path)).toBe(true)
    expect(everythingIn(fixture.root.path)).toEqual(after)
  })
})

describe('worker folders behind a link', () => {
  const archive = () => join(testState.dir, 'archive')
  /** The same directories with the same identities, but now reached through a link. */
  const redirect = (level: string) => () => {
    renameSync(join(testState.dir, level), archive())
    symlinkSync(archive(), join(testState.dir, level))
  }

  it.each(['worker-folders', join('worker-folders', 'local-default')])(
    'are never written to, deleted or made there: %s',
    async (level) => {
      // One not put away yet, whose first look would start its week.
      const running = await fixture.start()
      fixture.finish(running)
      const empty = await reserveWorkerFolder(fixture.root, 'ctx_empty')
      redirect(level)()
      const before = everythingIn(archive())

      await tidy(0)
      await tidy(1)
      await tidy(3)
      await reopenWorkerFolder(fixture.runtime, folderWorkspaceKey(worker.folder.id))
      expect(await releaseEmptyWorkerFolder(fixture.root, empty)).toBe(false)
      await expect(reserveWorkerFolder(fixture.root, 'ctx_new')).rejects.toThrow()
      expect(everythingIn(archive())).toEqual(before)
    }
  )

  it('are left as they are when the link comes while terminals are ended', async () => {
    let after: string[] = []
    fixture.duringDeletion.mockImplementationOnce(async () => {
      redirect('worker-folders')()
      after = everythingIn(archive())
    })
    await tidy(1)
    expect(fixture.duringDeletion).toHaveBeenCalledOnce()
    expect(everythingIn(archive())).toEqual(after)
  })
})

describe('taking back an empty folder', () => {
  it('leaves another empty directory at its place, and one whose record changed', async () => {
    const { root } = fixture
    const swapped = await reserveWorkerFolder(root, 'ctx_swapped')
    renameSync(join(root.path, 'ctx_swapped'), join(testState.dir, 'moved-away'))
    mkdirSync(join(root.path, 'ctx_swapped'))
    const named = await reserveWorkerFolder(root, 'ctx_named')
    const text = JSON.stringify({ ...named, workspaceId: 'made-meanwhile' })
    writeFileSync(join(root.path, 'ctx_named.json'), text)
    const before = everythingIn(root.path)

    expect(await releaseEmptyWorkerFolder(root, swapped)).toBe(false)
    expect(await releaseEmptyWorkerFolder(root, named)).toBe(false)
    expect(everythingIn(root.path)).toEqual(before)
  })
})
