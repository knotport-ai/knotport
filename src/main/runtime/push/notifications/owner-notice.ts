import type { AttentionCategory } from '../../../../shared/attention/attention-settings'
import type { TaskNotice } from '../../../../shared/bots/shared-task-approval'
import type { BriefingNews, PhoneKind } from '../../../attention/attention-alert'

/** Host news for its owner with no agent turn behind it; `id` keys its cooldown and its phone notice. */
export type OwnerNotice = {
  /** Names this very news, for a sender that tries again what failed: then only the phones that do not have
   *  it are told. An id alone may come again with other news. */
  tryOf?: string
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
  /** What a phone takes it for, when it is more than plain news: one may show only some kinds. */
  phoneKind?: PhoneKind
  /** What the owner's attention rules go by; without it, it counts as an update. */
  attention?: {
    category: AttentionCategory
    /** When it can no longer be answered. */
    deadlineAt?: number
    /** By when to tell of it, if that is not the usual hour before. */
    tellBy?: number
    /** The owner asked to hear this one even in quiet hours. */
    ownerAsked?: boolean
    botId?: string
    /** The item a bot asks about, and the event that put it to the owner, after the question itself. */
    question?: { uid: string; event: number }
    briefing?: BriefingNews
  }
}
