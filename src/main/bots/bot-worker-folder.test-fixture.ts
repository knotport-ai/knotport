// A bot with a home folder and a worker it starts from there, over a real profile store and orchestration
// database, for the tests of workers' own folders.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  createLocalKnotportProfile,
  ensureActiveKnotportProfile
} from '../knotport-profiles/profile-index-store'
import { getKnotportProfileDataFile } from '../knotport-profiles/profile-storage-paths'
import { Store } from '../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore,
  createStore,
  testState
} from '../persistence/persistence-test-harness'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import {
  createWorkerReleaseFixture,
  isStartReceipt
} from '../runtime/rpc/methods/orchestration/worker/release/worker-release.test-fixture'
import { tidyWorkerFolders } from './bot-worker-folder-cleanup'
import { workerFolderPath, workerFolderRoot } from './bot-worker-folder-record'

export const SOUL = 'Unique soul marker'

export type StartedWorker = { taskId: string; dispatchId: string }

/** One profile's store with the runtime over it. `openStore` runs once the data folder exists. */
export async function createWorkerFolderFixture(openStore: () => Store = createStore) {
  const store = openStore()
  const home = join(testState.dir, 'bots', 'scout')
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, 'SOUL.md'), `${SOUL}\n`)
  writeFileSync(join(home, 'MEMORY.md'), '- Unique memory marker\n')
  /** Where deleting a workspace waits, for a test to change something meanwhile. */
  const duringDeletion = vi.fn(async (): Promise<void> => undefined)
  const groups = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys: duringDeletion,
    acquireFileWatcherRemoval: vi.fn(async () => ({ finish: async () => undefined })),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  })
  const group = store.createProjectGroup({
    name: 'Bots',
    parentPath: join(testState.dir, 'bots'),
    connectionId: null,
    parentGroupId: null,
    createdFrom: 'manual'
  })
  const makeWorkspace = async (name: string, folderPath: string): Promise<FolderWorkspace> => {
    const made = await groups.createFolderWorkspace({
      projectGroupId: group.id,
      name,
      folderPath,
      agentLaunchMode: 'structured'
    })
    return made.folderWorkspace
  }
  const botHome = await makeWorkspace('Scout', home)
  const bot: Bot = makeTestBot({ id: 'scout', name: 'Scout', folderWorkspaceId: botHome.id })
  const workers = createWorkerReleaseFixture()
  const { runtime, db } = workers
  vi.spyOn(runtime, 'requireStore').mockReturnValue(store)
  vi.spyOn(runtime.bots, 'list').mockReturnValue([bot])
  vi.spyOn(runtime, 'createFolderWorkspace').mockImplementation((...args) =>
    groups.createFolderWorkspace(...args)
  )
  vi.spyOn(runtime, 'updateFolderWorkspace').mockImplementation((...args) =>
    groups.updateFolderWorkspace(...args)
  )
  vi.spyOn(runtime, 'deleteFolderWorkspace').mockImplementation((...args) =>
    groups.deleteFolderWorkspace(...args)
  )
  vi.spyOn(runtime, 'listTerminals').mockResolvedValue({
    terminals: [],
    totalCount: 0,
    truncated: false
  })
  vi.spyOn(runtime, 'showManagedTerminalWorkspace').mockImplementation(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker start reads only the workspace's ids.
    async (selector) => ({ id: selector.replace(/^id:/, ''), repoId: 'folder' }) as never
  )
  vi.spyOn(runtime, 'showTerminal').mockImplementation(async (handle) => {
    const terminal = {
      handle,
      worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
      status: 'running'
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: worker start reads only where the caller's terminal is.
    return terminal as never
  })
  const root = workerFolderRoot(store)!

  /** Starts a worker from the bot's home, as its chat does. */
  const start = async (params: Record<string, unknown> = {}) => {
    const task = db.createTask({
      spec: 'Check the paper against the call for papers',
      runId: workers.activeRunId
    })
    const receipt = await workers.call('orchestration.workerStart', {
      task: task.id,
      from: 'term_coord',
      agent: 'codex',
      ...params
    })
    if (!isStartReceipt(receipt)) {
      throw new Error('worker start returned no receipt')
    }
    return { taskId: task.id, dispatchId: receipt.dispatchId, receipt }
  }

  const folderOf = (dispatchId: string): FolderWorkspace => {
    const path = workerFolderPath(root, dispatchId)
    const workspace = store.getFolderWorkspaces().find((entry) => entry.folderPath === path)
    if (!workspace) {
      throw new Error('the worker got no folder of its own')
    }
    return workspace
  }

  const reportMail = (worker: StartedWorker) =>
    db.insertMessage({
      from: 'term_worker',
      to: `run:${workers.activeRunId}`,
      subject: 'Paper checked',
      body: 'Two sections are too long.',
      type: 'worker_done',
      priority: 'normal',
      payload: JSON.stringify({ ...worker, outcome: 'succeeded' }),
      runId: workers.activeRunId,
      senderDispatchId: worker.dispatchId
    })
  const read = (id: string): void => {
    db.markAsRead([id], { kind: 'terminal', handle: 'term_coord' })
  }

  /** The worker reports, its bot reads the report unless told otherwise, and its terminal closes. */
  const finish = (worker: StartedWorker, isRead = true): string => {
    db.settleWorkerReport({
      taskId: worker.taskId,
      dispatchId: worker.dispatchId,
      outcome: 'succeeded',
      result: 'Two sections are too long.'
    })
    const mail = reportMail(worker)
    if (isRead) {
      read(mail.id)
    }
    db.db
      .prepare(
        `UPDATE worker_terminal_resources SET release_state = 'released' WHERE owner_dispatch_id = ?`
      )
      .run(worker.dispatchId)
    return mail.id
  }

  return {
    store,
    bot,
    home,
    runtime,
    db,
    root,
    workers,
    duringDeletion,
    makeWorkspace,
    start,
    folderOf,
    finish,
    read
  }
}

export type WorkerFolderFixture = Awaited<ReturnType<typeof createWorkerFolderFixture>>

/** Opens a profile's own store, as the app does after a restart into it. */
export const profileStore = (id: string) => (): Store =>
  createSqliteTestStore(Store, { dataFile: getKnotportProfileDataFile(id, testState.dir) }, id)

/** Two profiles of the open data folder: the one there always is, and one made beside it. */
export function makeTwoProfiles(): { first: string; second: string } {
  return {
    first: ensureActiveKnotportProfile(testState.dir).profile.id,
    second: createLocalKnotportProfile({ name: 'Second' }, testState.dir).profile.id
  }
}

/** A finished worker with a file in its folder, put away now. */
export async function putAwayWorker(
  on: WorkerFolderFixture
): Promise<StartedWorker & { folder: FolderWorkspace; path: string; at: number }> {
  const worker = await on.start()
  on.finish(worker)
  const folder = on.folderOf(worker.dispatchId)
  writeFileSync(join(folder.folderPath, 'review.md'), 'Two sections are too long.')
  const at = Date.now()
  await tidyWorkerFolders(on.runtime, at)
  if (!on.folderOf(worker.dispatchId).isArchived) {
    throw new Error('the finished worker was not put away')
  }
  return { ...worker, folder, path: folder.folderPath, at }
}

/** Whether the file the worker left, or whoever took its folder's place, is still there. */
export const keepsReview = (path: string): boolean => existsSync(join(path, 'review.md'))

/** Everything under a folder: names, contents and the files themselves, so a rewrite shows as well. */
export function everythingIn(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .toSorted()
    .map((name) => {
      const path = join(folder, name)
      const { ino, mtimeMs } = lstatSync(path)
      const text = lstatSync(path).isFile() ? readFileSync(path, 'utf8') : ''
      return JSON.stringify([name, ino, mtimeMs, text])
    })
}

export function openTestDataFolder(): void {
  testState.dir = mkdtempSync(join(tmpdir(), 'knotport-worker-folder-'))
}

export async function closeTestDataFolder(): Promise<void> {
  vi.restoreAllMocks()
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
}
