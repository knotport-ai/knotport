// The folder of its own a bot's worker gets when its work belongs to no project: research, a web check, a
// paper review. It is made in Knotport's app data, one per Dispatch and never inside a bot's home, so the
// worker starts with no SOUL.md, no MEMORY.md and no bot identity, and its files can't land among them.
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import {
  folderWorkspaceKey,
  parseWorkspaceKey,
  type WorkspaceKey
} from '../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { botsRootFolder } from './bot-home'
import { botsProjectGroupId } from './bot-home-workspace'
import {
  changeWorkerFolderRecord,
  readWorkerFolderRecord,
  releaseEmptyWorkerFolder,
  reserveWorkerFolder,
  withWorkerFolder,
  workerFolderDispatch,
  workerFolderPath,
  workerFolderRoot
} from './bot-worker-folder-record'

type WorkerFolderRuntime = Pick<
  KnotportRuntimeService,
  'requireStore' | 'createFolderWorkspace' | 'updateFolderWorkspace' | 'deleteFolderWorkspace'
>

/** Makes the folder and its workspace, a child of the bot's home so it is listed under the chat that
 *  started the worker. A failure leaves nothing behind. */
export async function createWorkerFolder(
  runtime: WorkerFolderRuntime,
  worker: {
    dispatchId: string
    /** The bot's home, which the workspace is listed under. */
    home: WorkspaceKey
    name: string
    agent: TuiAgent
    taskId: string
    orchestrationRunId: string
  }
): Promise<FolderWorkspace> {
  const store = runtime.requireStore()
  const { getProjectGroups, createProjectGroup } = store
  const root = workerFolderRoot(store)
  if (!root || !getProjectGroups || !createProjectGroup || !store.setWorkspaceLineage) {
    throw new Error('runtime_unavailable')
  }
  return withWorkerFolder(root, worker.dispatchId, async () => {
    let record = await reserveWorkerFolder(root, worker.dispatchId)
    let made: FolderWorkspace | undefined
    try {
      const { folderWorkspace } = await runtime.createFolderWorkspace({
        projectGroupId: botsProjectGroupId(
          {
            getProjectGroups: getProjectGroups.bind(store),
            createProjectGroup: createProjectGroup.bind(store)
          },
          botsRootFolder()
        ),
        name: worker.name,
        folderPath: workerFolderPath(root, worker.dispatchId),
        // Its agent's surface is the worker's own, so making it starts no terminal.
        agentLaunchMode: 'structured',
        createdWithAgent: worker.agent
      })
      made = folderWorkspace
      const named = { ...record, workspaceId: folderWorkspace.id }
      if (!(await changeWorkerFolderRecord(root, record, named))) {
        throw new Error('worker_folder_changed')
      }
      record = named
      const home = parseWorkspaceKey(worker.home)
      store.setWorkspaceLineage?.({
        childWorkspaceKey: folderWorkspaceKey(folderWorkspace.id),
        childInstanceId: folderWorkspace.id,
        parentWorkspaceKey: worker.home,
        ...(home?.type === 'folder' ? { parentInstanceId: home.folderWorkspaceId } : {}),
        origin: 'orchestration',
        capture: { source: 'orchestration-context', confidence: 'explicit' },
        taskId: worker.taskId,
        orchestrationRunId: worker.orchestrationRunId,
        createdAt: Date.now()
      })
      return folderWorkspace
    } catch (error) {
      if (made) {
        await runtime.deleteFolderWorkspace(made.id)
      }
      await releaseEmptyWorkerFolder(root, record)
      throw error
    }
  })
}

/** A follow-up to a finished worker brings the folder it worked in back to the sidebar, and its week
 *  starts over once that work is done. One that can't be brought back is only a missing row, so the
 *  worker still starts. */
export async function reopenWorkerFolder(
  runtime: WorkerFolderRuntime,
  workspaceId: string
): Promise<void> {
  const scope = parseWorkspaceKey(workspaceId)
  if (scope?.type !== 'folder') {
    return
  }
  try {
    const store = runtime.requireStore()
    const find = () => store.getFolderWorkspace?.(scope.folderWorkspaceId)
    const root = workerFolderRoot(store)
    const listed = find()
    const dispatchId = root && listed && workerFolderDispatch(listed, root)
    if (!root || !dispatchId) {
      return
    }
    // Behind a cleanup already looking at the folder, which then sees the new work and leaves it.
    await withWorkerFolder(root, dispatchId, async () => {
      const record = await readWorkerFolderRecord(root, dispatchId)
      if (record?.archivedAt !== undefined) {
        const { archivedAt: _, ...needed } = record
        await changeWorkerFolderRecord(root, record, needed)
      }
      if (find()?.isArchived) {
        await runtime.updateFolderWorkspace(scope.folderWorkspaceId, {
          isArchived: false,
          lastActivityAt: Date.now()
        })
      }
    })
  } catch (error) {
    console.warn("[bots] a worker's folder could not be brought back", workspaceId, error)
  }
}
