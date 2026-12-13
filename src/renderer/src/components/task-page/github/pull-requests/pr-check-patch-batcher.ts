import type { GitHubWorkItem } from '../../../../../../shared/github/work-items/work-item-types'
import { sameOptionalGitHubOwnerRepo } from './task-page-github-review-model'

export type QueuedPRCheckPatch = {
  readonly itemKey: { readonly id: string; readonly repoId: string }
  readonly patch: Partial<GitHubWorkItem>
  readonly shouldPatch?: (item: GitHubWorkItem) => boolean
}

export function shouldApplyPRCheckPatch(
  currentItem: GitHubWorkItem,
  item: GitHubWorkItem,
  patch: Partial<GitHubWorkItem>,
  complete: boolean
): boolean {
  return (
    currentItem.type === 'pr' &&
    (!complete || currentItem.checksSummary === item.checksSummary) &&
    currentItem.headSha === item.headSha &&
    sameOptionalGitHubOwnerRepo(currentItem.prRepo, item.prRepo ?? null) &&
    (currentItem.checksSummary?.cancelled === undefined ||
      currentItem.checksSummary.state !== patch.checksSummary?.state ||
      complete)
  )
}

export type PRCheckPatchBatcher = {
  enqueue: (entry: QueuedPRCheckPatch) => void
  flush: () => void
  cancel: () => void
}

type FrameHandle = { cancel: () => void }

function defaultScheduleFrame(callback: () => void): FrameHandle {
  if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback)
    return { cancel: () => cancelAnimationFrame(id) }
  }
  const timer = setTimeout(callback, 16)
  return { cancel: () => clearTimeout(timer) }
}

export function createPRCheckPatchBatcher(
  applyBatch: (batch: readonly QueuedPRCheckPatch[]) => void,
  scheduleFrame: (callback: () => void) => FrameHandle = defaultScheduleFrame
): PRCheckPatchBatcher {
  const pendingByKey = new Map<string, QueuedPRCheckPatch>()
  let scheduled: FrameHandle | null = null

  const flush = (): void => {
    if (scheduled) {
      scheduled.cancel()
      scheduled = null
    }
    if (pendingByKey.size === 0) {
      return
    }
    const batch = Array.from(pendingByKey.values())
    pendingByKey.clear()
    applyBatch(batch)
  }

  return {
    enqueue(entry) {
      pendingByKey.set(`${entry.itemKey.repoId}\u0000${entry.itemKey.id}`, entry)
      if (!scheduled) {
        scheduled = scheduleFrame(() => {
          scheduled = null
          flush()
        })
      }
    },
    flush,
    cancel() {
      if (scheduled) {
        scheduled.cancel()
        scheduled = null
      }
      pendingByKey.clear()
    }
  }
}
