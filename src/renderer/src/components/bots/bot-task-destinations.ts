import { getDeleteStateForWorktreeHost } from '@/components/sidebar/workspace-actions/deletion/worktree-delete-state-host-match'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import {
  getRepoExecutionHostId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Worktree } from '../../../../shared/worktree/types'
import { botChatTreeWorkerOpen } from './BotChatTreeWorkerRow'

export type TaskDestination = {
  key: string
  kind: 'worktree' | 'worker' | 'automation'
  label: string
  hostId?: ExecutionHostId
  detail?: string
  open: () => void
}

/** The tree already assigned each workspace to its task. Only count its direct, actionable rows. */
export function taskDestinations(
  bot: Bot,
  lines: readonly Worktree[],
  workers: readonly BotChatTreeWorker[],
  onOpen: () => void,
  { repos, deleteStateByWorktreeId }: Pick<AppState, 'repos' | 'deleteStateByWorktreeId'>
): TaskDestination[] {
  const targets = new Map<string, TaskDestination>()
  for (const line of lines) {
    const repo = repos.find((candidate) => candidate.id === line.repoId)
    const hostId = line.hostId ?? (repo ? getRepoExecutionHostId(repo) : undefined)
    const workspace = { id: line.id, hostId }
    if (getDeleteStateForWorktreeHost(workspace, deleteStateByWorktreeId)?.isDeleting) {
      continue
    }
    const key = JSON.stringify(['worktree', hostId, line.id])
    targets.set(key, {
      key,
      kind: 'worktree',
      hostId,
      label: line.displayName || line.branch || line.id,
      detail: repo?.displayName,
      open: () => {
        if (
          getDeleteStateForWorktreeHost(workspace, useAppStore.getState().deleteStateByWorktreeId)
            ?.isDeleting
        ) {
          return
        }
        void activateWorktreeFromSidebar(line.id, hostId)
        onOpen()
      }
    })
  }
  for (const worker of workers) {
    const open = botChatTreeWorkerOpen(bot, worker)
    if (!open) {
      continue
    }
    const hostId = worker.run ? bot.hostId : (parseExecutionHostId(worker.hostId)?.id ?? bot.hostId)
    const kind = worker.run
      ? 'automation'
      : worker.dispatchId && !worker.neverStarted
        ? 'worker'
        : 'worktree'
    const key = JSON.stringify([
      kind,
      hostId,
      ...(worker.run
        ? [worker.run.automationId, worker.run.runId]
        : [kind === 'worktree' ? worker.worktreeId : (worker.dispatchId ?? worker.key)])
    ])
    if (
      targets.has(key) ||
      (kind === 'worktree' &&
        worker.worktreeId &&
        getDeleteStateForWorktreeHost({ id: worker.worktreeId, hostId }, deleteStateByWorktreeId)
          ?.isDeleting)
    ) {
      continue
    }
    targets.set(key, {
      key,
      kind,
      hostId,
      label: worker.title,
      detail: worker.branch ?? undefined,
      open: () => {
        open()
        onOpen()
      }
    })
  }
  return [...targets.values()]
}
