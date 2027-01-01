// A worker folder's record is the proof for deleting it, so a change to it takes effect only over the very
// record it was made for. One that goes, changes or is replaced while the new text is written stays so.
import {
  copyFileSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testState } from '../persistence/persistence-test-harness'
import { tidyWorkerFolders, WORKER_FOLDER_KEPT_MS as WEEK } from './bot-worker-folder-cleanup'
import {
  changeWorkerFolderRecord,
  readWorkerFolderRecord,
  reserveWorkerFolder,
  type WorkerFolderRecord
} from './bot-worker-folder-record'
import {
  closeTestDataFolder,
  createWorkerFolderFixture,
  everythingIn,
  keepsReview,
  openTestDataFolder,
  putAwayWorker,
  type WorkerFolderFixture
} from './bot-worker-folder.test-fixture'

/** What happens once a record's new text is ready in its temp file, and when it is put in place. */
const during = vi.hoisted(() => ({
  afterTemp: (): void => undefined,
  onPublish: (): void => undefined
}))

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  const isTemp = (path: unknown): boolean => /\.json\.[^\\/]+\.tmp$/u.test(String(path))
  const open: typeof actual.open = async (path, ...rest) => {
    const handle = await actual.open(path, ...rest)
    if (isTemp(path)) {
      const close = handle.close.bind(handle)
      handle.close = async () => {
        await close()
        during.afterTemp()
      }
    }
    return handle
  }
  const rename: typeof actual.rename = async (from, to) => {
    if (isTemp(from)) {
      during.onPublish()
    }
    await actual.rename(from, to)
  }
  return { ...actual, open, rename, default: { ...actual, open, rename } }
})

let fixture: WorkerFolderFixture
let record: WorkerFolderRecord
let file: string

beforeEach(async () => {
  openTestDataFolder()
  fixture = await createWorkerFolderFixture()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  record = await reserveWorkerFolder(fixture.root, 'ctx_paper')
  file = join(fixture.root.path, 'ctx_paper.json')
})

afterEach(async () => {
  during.afterTemp = during.onPublish = () => undefined
  fixture.db.close()
  await closeTestDataFolder()
})

const rewrite = (change: Record<string, unknown>) => () =>
  writeFileSync(file, JSON.stringify({ ...record, ...change }))
const aside = () => join(testState.dir, 'aside')

/** Whatever a record can turn into under the hands of whoever changes it. */
const CHANGES: [string, () => void][] = [
  ['gone', () => unlinkSync(file)],
  ['about another workspace', rewrite({ workspaceId: 'made-meanwhile' })],
  ['one with more in it than Knotport writes', rewrite({ note: 'keep this one' })],
  [
    'one with more in it about the directory',
    () => rewrite({ directory: { ...record.directory, volume: 'work' } })()
  ],
  [
    'another file that says the same',
    () => {
      copyFileSync(file, aside())
      renameSync(aside(), file)
    }
  ],
  [
    'a link to itself elsewhere',
    () => {
      renameSync(file, aside())
      symlinkSync(aside(), file)
    }
  ],
  [
    'behind a link, with all the others',
    () => {
      renameSync(fixture.root.path, aside())
      symlinkSync(aside(), fixture.root.path)
    }
  ]
]

const archive = (): Promise<boolean> =>
  changeWorkerFolderRecord(fixture.root, record, { ...record, archivedAt: 7 })

describe('a change to a record', () => {
  it('takes effect while the record is the one it was made for', async () => {
    during.afterTemp = vi.fn()
    expect(await archive()).toBe(true)
    expect(during.afterTemp).toHaveBeenCalledOnce()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ ...record, archivedAt: 7 })
  })

  it.each(CHANGES)(
    'is dropped once its text is written and the record is %s',
    async (_, change) => {
      let before: string[] = []
      during.afterTemp = () => {
        change()
        before = everythingIn(fixture.root.path).filter((entry) => !entry.includes('.tmp"'))
      }
      during.onPublish = vi.fn()
      expect(await archive()).toBe(false)
      expect(before).not.toEqual([])
      expect(during.onPublish).not.toHaveBeenCalled()
      // Neither put back, written over nor left with a temp file beside it.
      expect(everythingIn(fixture.root.path)).toEqual(before)
    }
  )

  it.each(CHANGES)(
    'is dropped between two tries when the record is %s by then',
    async (_, change) => {
      let before: string[] = []
      during.onPublish = vi.fn(() => {
        change()
        before = everythingIn(fixture.root.path).filter((entry) => !entry.includes('.tmp"'))
        throw Object.assign(new Error('a scanner has it open'), { code: 'EBUSY' })
      })
      const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
      try {
        expect(await archive()).toBe(false)
      } finally {
        platform.mockRestore()
      }
      expect(during.onPublish).toHaveBeenCalledOnce()
      expect(everythingIn(fixture.root.path)).toEqual(before)
    }
  )

  it('writes no temp file for a record that is another one already', async () => {
    rewrite({ note: 'keep this one' })()
    during.afterTemp = vi.fn()
    expect(await archive()).toBe(false)
    expect(during.afterTemp).not.toHaveBeenCalled()
  })
})

describe('a finished worker whose record goes while its week is written down', () => {
  it('gets no new one', async () => {
    const worker = await fixture.start()
    fixture.finish(worker)
    const own = join(fixture.root.path, `${worker.dispatchId}.json`)
    during.afterTemp = vi.fn(() => rmSync(own, { force: true }))
    await tidyWorkerFolders(fixture.runtime)
    expect(during.afterTemp).toHaveBeenCalled()
    expect(readdirSync(fixture.root.path).toSorted()).toEqual([
      worker.dispatchId,
      'ctx_paper',
      'ctx_paper.json'
    ])
  })
})

describe('a record with more in it than Knotport writes', () => {
  it('is no proof: its folder stays and it is left as it is', async () => {
    const worker = await putAwayWorker(fixture)
    const own = join(fixture.root.path, `${worker.dispatchId}.json`)
    const text = JSON.stringify({ ...JSON.parse(readFileSync(own, 'utf8')), note: 'keep this one' })
    writeFileSync(own, text)
    expect(await readWorkerFolderRecord(fixture.root, worker.dispatchId)).toBeNull()
    for (const weeks of [1, 3]) {
      await tidyWorkerFolders(fixture.runtime, worker.at + weeks * WEEK)
    }
    expect(keepsReview(worker.path)).toBe(true)
    expect(readFileSync(own, 'utf8')).toBe(text)
  })
})
