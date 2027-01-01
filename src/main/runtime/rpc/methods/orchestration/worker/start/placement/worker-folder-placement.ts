import type { TuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent'
import { botOfHomeWorkspace } from '../../../../../../../../shared/bots/bot-homes'
import { buildOrchestrationTaskDisplayMetadata } from '../../../../../../../../shared/orchestration/orchestration-task-display'
import {
  folderWorkspaceKey,
  type WorkspaceKey
} from '../../../../../../../../shared/workspace/identity/workspace-scope'
import { createWorkerFolder } from '../../../../../../../bots/bot-worker-folder'
import type { KnotportRuntimeService } from '../../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../../orchestration/db/orchestration-db'
import type { WorkerStartInput } from '../worker-start-input'
import type { WorkerEffect } from './worker-placement-topology'

/** A start whose worker gets a folder of its own, once its Dispatch exists to name it. */
export type WorkerFolderTarget = {
  /** The bot home it was started from, where the agent and its host are checked before anything is made. */
  home: WorkspaceKey
}

const HOME_PLACEMENTS: readonly string[] = ['current', 'new-child', 'new-top-level']

/** A bot's home is the bot's own: a worker there would load its SOUL.md and MEMORY.md and answer as it.
 *  So a start from one that names no project, terminal or other workspace gets a folder outside it. A
 *  teammate's own workspace in a shared bot's home is theirs, and their worker stays in it. */
export function workerFolderTarget(
  runtime: Pick<KnotportRuntimeService, 'bots'>,
  start: {
    params: Pick<WorkerStartInput, 'repo' | 'terminal' | 'crossStoreParent'>
    requestedWorktree: string
    callerWorktreeId: string
  }
): WorkerFolderTarget | undefined {
  const { params, requestedWorktree, callerWorktreeId } = start
  if (params.repo || params.terminal || params.crossStoreParent) {
    return undefined
  }
  const bot = botOfHomeWorkspace(runtime.bots.list(), callerWorktreeId)
  if (!bot) {
    return undefined
  }
  const home = folderWorkspaceKey(bot.folderWorkspaceId)
  return [...HOME_PLACEMENTS, home, `id:${home}`].includes(requestedWorktree) ? { home } : undefined
}

/** Makes the folder and records it on the Dispatch as the workspace this start created. */
export async function placeWorkerFolder(args: {
  runtime: KnotportRuntimeService
  db: OrchestrationDb
  dispatchId: string
  taskId: string
  orchestrationRunId: string
  params: Pick<WorkerStartInput, 'name' | 'displayName'>
  target: WorkerFolderTarget
  agent: TuiAgent
  effects: WorkerEffect[]
}): Promise<{ id: string; repoId: string }> {
  const { runtime, db, dispatchId, taskId, params, target, effects } = args
  db.recordWorkerStage({ dispatchId, stage: 'worktree_creating', effects })
  const task = db.getTask(taskId)
  const workspace = await createWorkerFolder(runtime, {
    dispatchId,
    taskId,
    orchestrationRunId: args.orchestrationRunId,
    home: target.home,
    agent: args.agent,
    name:
      params.displayName ??
      params.name ??
      buildOrchestrationTaskDisplayMetadata({
        spec: task?.spec ?? '',
        taskTitle: task?.task_title,
        displayName: task?.display_name
      }).displayName
  })
  const id = folderWorkspaceKey(workspace.id)
  effects.push(
    { kind: 'worktree', action: 'created_child', id, name: workspace.name },
    { kind: 'setup', action: 'not_applicable', state: 'not_applicable' }
  )
  db.recordWorkerStage({
    dispatchId,
    stage: 'worktree_created',
    worktreeId: id,
    effects,
    residualResources: effects
  })
  return runtime.showManagedTerminalWorkspace(`id:${id}`)
}
