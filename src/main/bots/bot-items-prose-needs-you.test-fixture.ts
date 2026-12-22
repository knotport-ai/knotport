// Needs you as hosts before `--ask` was required wrote it: a comment alone, or no words at all. Their items
// are still in people's files, so reads keep understanding them though no write makes one now.
import type { BotItemBotActor, BotItemWriteOutcome } from './bot-items-input'
import { mailsItemChat } from './bot-items-input'
import { BotItemsStore } from './bot-items-store'

class OlderHostStore extends BotItemsStore {
  needsYouInProse(
    uid: string,
    comment: string | undefined,
    actor: BotItemBotActor,
    now: number
  ): BotItemWriteOutcome {
    return this.transaction(() => {
      const item = this.requireItem(uid)
      if (item.status === 'needs_you' && comment === undefined) {
        return { uid, eventId: null, unchanged: true }
      }
      const mail = mailsItemChat(item, actor)
      const question =
        comment === undefined
          ? null
          : this.appendEvent(uid, 'commented', actor, { text: comment }, mail, now)
      this.writeStatus(uid, 'needs_you', question, actor, now)
      const moved = { from: item.status, to: 'needs_you' }
      return { uid, eventId: this.appendEvent(uid, 'status', actor, moved, mail, now) }
    })
  }
}

export function setNeedsYouInProse(
  store: BotItemsStore,
  uid: string,
  comment: string | undefined,
  actor: BotItemBotActor,
  now = Date.now()
): BotItemWriteOutcome {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method uses only what BotItemsStore itself has.
  const older = store as OlderHostStore
  return OlderHostStore.prototype.needsYouInProse.call(older, uid, comment, actor, now)
}
