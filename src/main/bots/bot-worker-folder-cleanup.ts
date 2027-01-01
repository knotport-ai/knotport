// What happens to a worker's own folder once its work is done. When the report was read and the worker
// closed, its workspace leaves the sidebar and the folder's week starts: a file the bot pointed its owner
// to still opens and a follow-up can bring the worker back. Then both are deleted. Whatever turns up in
// the meantime (a pin, new work, another profile, a folder that isn't the one Knotport made) keeps it.
import { join } from 'node:path'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'
import { workspacesWorkersHold } from '../runtime/orchestration/db/worker-dispatch/worker-workspace-rest'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  changeWorkerFolderRecord,
  listWorkerFolderRecords,
  readWorkerFolderRecord,
  realWorkerFolderRoot,
  releaseEmptyWorkerFolder,
  withWorkerFolder,
  workerFolderPath,
  workerFolderRoot,
  type WorkerFolderRoot
} from './bot-worker-folder-record'
import { findWorkerFolder, removeWorkerFolder } from './bot-worker-folder-removal'
import { workerFolderUses, type UsedFolder, type WorkerFolderUses } from './bot-worker-folder-uses'

const DAY_MS = 24 * 60 * 60 * 1000
export const WORKER_FOLDER_KEPT_MS = 7 * DAY_MS
/** Just past the two minutes a finished worker stays open for a follow-up. */
export const WORKER_FOLDER_SWEEP_MS = 3 * 60 * 1000

type CleanupRuntime = Pick<
  KnotportRuntimeService,
  | 'requireStore'
  | 'getOrchestrationDb'
  | 'updateFolderWorkspace'
  | 'deleteFolderWorkspace'
  | 'listTerminals'
>

/** One folder as this look found it. Where it is never changes, whatever its workspace is pointed at. */
type WorkerFolder = UsedFolder & {
  root: WorkerFolderRoot
  /** What every profile lists, looked up at most once per look at all the folders. */
  uses: WorkerFolderUses
}

/** The folder's own workspace, wherever it points now. */
const workspaceOf = (store: RuntimeStore, { record }: WorkerFolder): FolderWorkspace | undefined =>
  store.getFolderWorkspaces?.().find(({ id }) => id === record.workspaceId)

function isHeld(runtime: CleanupRuntime, { record }: WorkerFolder): boolean {
  const key = record.workspaceId && folderWorkspaceKey(record.workspaceId)
  return Boolean(key) && workspacesWorkersHold(runtime.getOrchestrationDb(), [key!]).size > 0
}

/** Whether nobody has a use for the folder, its own workspace aside. */
const isUnused = (runtime: CleanupRuntime, folder: WorkerFolder): boolean =>
  !folder.uses.isListed(folder) && !isHeld(runtime, folder)

async function hasTerminals(runtime: CleanupRuntime, workspace: FolderWorkspace): Promise<boolean> {
  const { terminals } = await runtime.listTerminals(`id:${folderWorkspaceKey(workspace.id)}`, 1, {
    requireFreshPtyLiveness: true
  })
  return terminals.length > 0
}

/** Deletes the workspace and then the folder, asking again after every wait. False once anything about
 *  the folder is no longer as it was when its week ran out. */
async function deleteWorkerFolder(
  runtime: CleanupRuntime,
  folder: WorkerFolder,
  workspace: FolderWorkspace | undefined
): Promise<boolean> {
  const { root, path, record } = folder
  const store = runtime.requireStore()
  if (!record.directory) {
    return releaseEmptyWorkerFolder(root, record)
  }
  await folder.uses.lookUp()
  if (
    !isUnused(runtime, folder) ||
    (workspace && (await hasTerminals(runtime, workspace))) ||
    // Before anything of its workspace goes.
    (await findWorkerFolder(root, record)) === null
  ) {
    return false
  }
  if (workspace) {
    const { deleted } = await runtime.deleteFolderWorkspace(workspace.id, {
      assertStillRemovable: () => {
        const now = workspaceOf(store, folder)
        const same = now?.folderPath === path && now.isArchived === true && !now.isPinned
        if (!same || !isUnused(runtime, folder)) {
          throw new Error('worker_folder_in_use')
        }
      }
    })
    if (!deleted) {
      return false
    }
  }
  return removeWorkerFolder(
    root,
    record,
    () => workspaceOf(store, folder)?.folderPath !== path && isUnused(runtime, folder)
  )
}

/** One folder's turn: kept, put away with its week running, or deleted. True while a later look has
 *  something to do. One that isn't provably the folder Knotport made is left with nothing written. */
async function tidyWorkerFolder(
  runtime: CleanupRuntime,
  folder: WorkerFolder,
  now: number
): Promise<boolean> {
  const { root, path, record } = folder
  // A record that never learned which directory was made is only ever good for an empty one.
  if (record.directory && (await findWorkerFolder(root, record)) === null) {
    return false
  }
  const listed = workspaceOf(runtime.requireStore(), folder)
  const since = async (archivedAt: number | undefined): Promise<void> => {
    if (archivedAt !== record.archivedAt) {
      const { archivedAt: _, ...rest } = record
      await changeWorkerFolderRecord(
        root,
        record,
        archivedAt === undefined ? rest : { ...rest, archivedAt }
      )
    }
  }
  // One its owner pinned is theirs to keep, and its week starts over should they unpin it.
  if (listed?.isPinned || isHeld(runtime, folder)) {
    await since(undefined)
    return !listed?.isPinned
  }
  // A workspace pointed somewhere else is no longer this folder's.
  const workspace = listed?.folderPath === path ? listed : undefined
  const shown = workspace !== undefined && workspace.isArchived !== true
  if (record.archivedAt === undefined || shown) {
    if (shown) {
      await runtime.updateFolderWorkspace(workspace.id, { isArchived: true })
    }
    await since(now)
    return true
  }
  const unusedSince = Math.max(record.archivedAt, workspace?.lastActivityAt ?? 0)
  if (now - unusedSince < WORKER_FOLDER_KEPT_MS) {
    return true
  }
  // Something is in the way, so it gets another whole week. One that changed under the look is somebody
  // else's by now, and one half removed goes on from there.
  const restart = async (): Promise<boolean> => {
    const place = await findWorkerFolder(root, record)
    if (place === 'there') {
      await since(now)
    }
    return place !== null
  }
  try {
    return !(await deleteWorkerFolder(runtime, folder, workspace)) && (await restart())
  } catch (error) {
    await restart()
    throw error
  }
}

/** Looks at every folder a worker of this profile got. True while a later look has something to do. */
export async function tidyWorkerFolders(
  runtime: CleanupRuntime,
  now: number = Date.now()
): Promise<boolean> {
  const root = workerFolderRoot(runtime.requireStore())
  const real = root && (await realWorkerFolderRoot(root))
  if (!root || !real) {
    return false
  }
  const uses = workerFolderUses(runtime.requireStore(), root)
  let left = false
  for (const { dispatchId } of await listWorkerFolderRecords(root)) {
    const path = workerFolderPath(root, dispatchId)
    const realPath = join(real, dispatchId)
    left =
      (await withWorkerFolder(root, dispatchId, async () => {
        const record = await readWorkerFolderRecord(root, dispatchId)
        return (
          record !== null &&
          (await tidyWorkerFolder(runtime, { root, path, realPath, record, uses }, now))
        )
      }).catch((error: unknown) => {
        // Unsaved text open in it, say: a later look asks again.
        console.warn('[bots] a worker folder could not be tidied', dispatchId, error)
        return true
      })) || left
  }
  return left
}

/** The next look of each runtime. */
const planned = new WeakMap<CleanupRuntime, ReturnType<typeof setTimeout>>()

/** Looks once `wait` is over and then ever less often, for as long as a folder is left to go. */
function lookLater(runtime: CleanupRuntime, wait: number): void {
  const look = async (): Promise<void> => {
    if (await tidyWorkerFolders(runtime)) {
      lookLater(runtime, Math.min(wait * 2, DAY_MS))
    }
  }
  clearTimeout(planned.get(runtime))
  const timer = setTimeout(() => {
    look().catch((error: unknown) => console.warn('[bots] worker folders were not tidied', error))
  }, wait)
  timer.unref?.()
  planned.set(runtime, timer)
}

/** Looks soon after start, for what an earlier run left. */
export function startWorkerFolderCleanup(runtime: CleanupRuntime): void {
  lookLater(runtime, WORKER_FOLDER_SWEEP_MS)
}

/** After a bot's turn read its reports: what nothing holds goes now, the rest once its worker closed. */
export async function tidyWorkerFoldersAfterTurn(runtime: CleanupRuntime): Promise<void> {
  if (await tidyWorkerFolders(runtime)) {
    lookLater(runtime, WORKER_FOLDER_SWEEP_MS)
  }
}
