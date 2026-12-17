import type { TaskNotice } from '../../../../shared/bots/shared-task-approval'

/** Host news for its owner with no agent turn behind it; `id` keys its cooldown and its phone notice. */
export type OwnerNotice = {
  task?: TaskNotice
  signal?: AbortSignal
  id: string
  title: string
  body: string
  /** Where a phone opens on tap. */
  worktreeId?: string
  paneKey?: string
  /** False when the phone already hears it another way, like a failed turn's own push. */
  phone?: false
  /** False when this host's windows already show it, like an access request's toast. */
  desktop?: false
}
