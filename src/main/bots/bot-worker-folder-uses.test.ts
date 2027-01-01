// A worker's folder can be reached from anywhere: a workspace, project, worktree or group on a link counts
// for where the link leads, in every profile, and one place nobody can follow keeps every folder.
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import type * as FsPromises from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hostWorktreeTarget } from '../../shared/worktree/host-qualified-identity'
import { createLocalKnotportProfile } from '../knotport-profiles/profile-index-store'
import { getKnotportProfileDataFile } from '../knotport-profiles/profile-storage-paths'
import { testState } from '../persistence/persistence-test-harness'
import { tidyWorkerFolders, WORKER_FOLDER_KEPT_MS as WEEK } from './bot-worker-folder-cleanup'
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

/** Where links are followed: every path asked about, and those of a drive that never answers. */
const drives = vi.hoisted(() => ({ asked: new Array<string>(), silent: new Set<string>() }))

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>()
  const realpath = async (path: string): Promise<string> => {
    drives.asked.push(path)
    return drives.silent.has(path) ? new Promise<string>(() => {}) : actual.realpath(path)
  }
  return { ...actual, realpath, default: { ...actual, realpath } }
})

let mine: WorkerFolderFixture
let theirs: WorkerFolderFixture

beforeEach(async () => {
  openTestDataFolder()
  const { first, second } = makeTwoProfiles()
  mine = await createWorkerFolderFixture(profileStore(first))
  theirs = await createWorkerFolderFixture(profileStore(second))
  theirs.store.flushOrThrow()
  drives.asked.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  drives.silent.clear()
  mine.db.close()
  theirs.db.close()
  await closeTestDataFolder()
})

const listProject = ({ store }: WorkerFolderFixture, path: string, connectionId?: string) =>
  store.addRepo({
    id: `repo-${path}`,
    path,
    displayName: 'site',
    badgeColor: '#000000',
    addedAt: 0,
    ...(connectionId ? { connectionId } : {})
  })
const listWorktree = ({ store }: WorkerFolderFixture, path: string, connectionId?: string) =>
  store.setWorktreeMeta(
    hostWorktreeTarget({
      id: `repo-elsewhere::${path}`,
      hostId: connectionId ? `ssh:${connectionId}` : 'local'
    }),
    { comment: 'fix' }
  )
const listGroup = ({ store }: WorkerFolderFixture, path: string, connectionId?: string) =>
  store.createProjectGroup({
    name: 'Sites',
    parentPath: path,
    connectionId: connectionId ?? null,
    parentGroupId: null,
    createdFrom: 'folder-scan'
  })
const listWorkspace = (on: WorkerFolderFixture, path: string) => on.makeWorkspace('Site', path)

/** A link outside the worker folders to a folder in one of them. */
function linkInto(path: string): string {
  mkdirSync(join(path, 'site'), { recursive: true })
  const link = join(testState.dir, 'my-site')
  symlinkSync(join(path, 'site'), link)
  return link
}

async function tidy(at: number, ...weeks: number[]): Promise<void> {
  for (const week of weeks) {
    await tidyWorkerFolders(mine.runtime, at + week * WEEK)
  }
}

type ListPlace = (on: WorkerFolderFixture, path: string) => unknown

describe.each([
  ['this profile', () => mine],
  ['another profile', () => theirs]
])('a link into a worker folder that %s has', (_, whose) => {
  it.each<[string, ListPlace]>([
    ['a workspace', listWorkspace],
    ['a project', listProject],
    ['a worktree', listWorktree],
    ['a project group', listGroup]
  ])('keeps the folder while %s is on it', async (_kind, list) => {
    const { path, at } = await putAwayWorker(mine)
    const link = linkInto(path)
    await list(whose(), link)
    whose().store.flushOrThrow()
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
    expect(existsSync(link)).toBe(true)
  })
})

describe('where a listed place leads', () => {
  it('stops counting once nothing is on it', async () => {
    const { path, at } = await putAwayWorker(mine)
    const group = listGroup(theirs, linkInto(path))
    theirs.store.flushOrThrow()
    await tidy(at, 1)
    expect(keepsReview(path)).toBe(true)
    theirs.store.deleteProjectGroup(group.id)
    theirs.store.flushOrThrow()
    await tidy(at, 2)
    expect(existsSync(path)).toBe(false)
  })

  it.each([
    [
      'another link',
      (path: string) => {
        symlinkSync(linkInto(path), join(testState.dir, 'again'))
        return join(testState.dir, 'again')
      }
    ],
    [
      'a link above it',
      (path: string) => {
        mkdirSync(join(path, 'site'))
        symlinkSync(path, join(testState.dir, 'work'))
        return join(testState.dir, 'work', 'site')
      }
    ],
    [
      'a link written from where it is',
      (path: string) => {
        mkdirSync(join(testState.dir, 'links'))
        const link = join(testState.dir, 'links', 'site')
        symlinkSync(join('..', path.slice(testState.dir.length + 1), 'site'), link)
        return link
      }
    ],
    [
      'a link to what is gone for now',
      (path: string) => {
        const link = linkInto(path)
        rmSync(join(path, 'site'), { recursive: true })
        return join(link, 'pages')
      }
    ]
  ])('is found through %s', async (_, reach) => {
    const { path, at } = await putAwayWorker(mine)
    listProject(theirs, reach(path))
    theirs.store.flushOrThrow()
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
  })

  it('is found for the workspace of the folder itself, once that is on a link into it', async () => {
    const { path, at, folder } = await putAwayWorker(mine)
    mine.store.updateFolderWorkspace(folder.id, { folderPath: linkInto(path) })
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
  })

  it('counts where it is as well, for a link in the folder that leads out of it', async () => {
    const { path, at } = await putAwayWorker(mine)
    mkdirSync(join(testState.dir, 'thesis'))
    symlinkSync(join(testState.dir, 'thesis'), join(path, 'thesis'))
    listProject(theirs, join(path, 'thesis'))
    theirs.store.flushOrThrow()
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
  })

  it('is asked about once for all the folders whose week is over', async () => {
    const elsewhere = join(testState.dir, 'thesis')
    mkdirSync(elsewhere)
    listProject(mine, elsewhere)
    listProject(theirs, elsewhere)
    theirs.store.flushOrThrow()
    const workers = [await putAwayWorker(mine), await putAwayWorker(mine)]
    expect(drives.asked).not.toContain(elsewhere)
    await tidy(workers[1].at, 1)
    expect(drives.asked.filter((path) => path === elsewhere)).toHaveLength(1)
    expect(workers.some(({ path }) => keepsReview(path))).toBe(false)
  })

  it('keeps nothing when it is elsewhere, gone, or on another computer', async () => {
    const at = (name: string) => join(testState.dir, name)
    mkdirSync(at('thesis'))
    symlinkSync(at('thesis'), at('my-thesis'))
    symlinkSync(at('never-made'), at('broken'))
    // Here it leads in circles; what it is over there is no business of this computer.
    symlinkSync(at('circle'), at('circle'))
    listProject(mine, at('my-thesis'))
    listProject(theirs, at('broken'))
    listWorktree(theirs, join(at('unplugged'), 'app', 'fix'))
    listProject(mine, at('circle'), 'box')
    listWorktree(theirs, at('circle'), 'box')
    listGroup(theirs, at('circle'), 'box')
    theirs.store.flushOrThrow()
    const { path, at: since } = await putAwayWorker(mine)
    await tidy(since, 1)
    expect(existsSync(path)).toBe(false)
    expect(drives.asked).not.toContain(at('circle'))
  })
})

describe('a listed place nobody can follow', () => {
  it.each([
    ['this profile', () => mine],
    ['another profile', () => theirs]
  ])('keeps every folder while %s has one', async (_, whose) => {
    const circle = join(testState.dir, 'circle')
    symlinkSync(circle, circle)
    listProject(whose(), circle)
    whose().store.flushOrThrow()
    const workers = [await putAwayWorker(mine), await putAwayWorker(mine)]
    await tidy(workers[1].at, 1, 3)
    expect(workers.every(({ path }) => keepsReview(path))).toBe(true)
    // Asked once each time, however many folders wait for the answer.
    expect(drives.asked.filter((path) => path === circle)).toHaveLength(2)
  })

  it('keeps them too when its drive never answers, without waiting for good', async () => {
    const asleep = join(testState.dir, 'asleep')
    listProject(theirs, asleep)
    theirs.store.flushOrThrow()
    drives.silent.add(asleep)
    const { path, at } = await putAwayWorker(mine)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let isDone = false
      const look = tidy(at, 1).then(() => (isDone = true))
      await vi.waitFor(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
        expect(isDone).toBe(true)
      })
      await look
    } finally {
      vi.useRealTimers()
    }
    expect(drives.asked).toContain(asleep)
    expect(keepsReview(path)).toBe(true)
  })

  it.each([
    ['a project', { repos: [{ id: 'app', path: null }] }],
    ['a workspace', { folderWorkspaces: [{ id: 'notes', folderPath: null }] }]
  ])('is also %s that says none, saved by another profile', async (_, saved) => {
    const third = createLocalKnotportProfile({ name: 'Third' }, testState.dir).profile.id
    writeFileSync(getKnotportProfileDataFile(third, testState.dir), JSON.stringify(saved))
    const { path, at } = await putAwayWorker(mine)
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
  })

  it('is also a project of this profile that says none', async () => {
    const { path, at } = await putAwayWorker(mine)
    listProject(mine, join(testState.dir, 'thesis'))
    const [listed] = mine.store.getRepos()
    vi.spyOn(mine.store, 'getRepos').mockReturnValue([
      Object.assign({ ...listed! }, { path: null })
    ])
    await tidy(at, 1, 3)
    expect(keepsReview(path)).toBe(true)
  })
})

describe('a place listed while the terminals of the folder are ended', () => {
  it.each([
    ['a link into it', (path: string) => linkInto(path)],
    [
      'a folder of its own, which only the next look can tell',
      () => {
        mkdirSync(join(testState.dir, 'thesis'))
        return join(testState.dir, 'thesis')
      }
    ]
  ])('keeps the folder: %s', async (_, make) => {
    const { path, at } = await putAwayWorker(mine)
    mine.duringDeletion.mockImplementationOnce(async () => {
      listProject(mine, make(path))
    })
    await tidy(at, 1)
    expect(mine.duringDeletion).toHaveBeenCalledOnce()
    expect(keepsReview(path)).toBe(true)
  })
})

describe('a place in a Linux distro on Windows', () => {
  it('is never asked about in the distro, only on the drive it is really on', async () => {
    const inDistro = '\\\\wsl.localhost\\Ubuntu\\home\\me\\app'
    const onDrive = '\\\\wsl.localhost\\Ubuntu\\mnt\\c\\work\\app'
    listProject(mine, inDistro)
    listProject(mine, onDrive)
    const { path, at } = await putAwayWorker(mine)
    const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      await tidy(at, 1)
    } finally {
      platform.mockRestore()
    }
    expect(drives.asked).toContain('C:\\work\\app')
    expect(drives.asked.filter((asked) => asked.includes('wsl.localhost'))).toEqual([])
    expect(existsSync(path)).toBe(false)
  })
})
