// The Bot Item of a discussion still open: in progress while the bots talk, and `Needs you` only for the
// owner a paused one waits on. A closed discussion settles through its delegation like any other.
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import { toDiscussionView, type DiscussionView } from '../../../shared/conversations/discussion'
import { isDiscussionOwnerDecisionPending } from '../discussions/discussion-owner-decision'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'

/** Whose move a paused discussion waits for, or null when neither bot's owner can restart it alone. */
function waitsOnBot(view: DiscussionView): string | null {
  switch (view.pauseReason) {
    case 'budget':
      // Either owner may continue; the one who opened it is asked, so one pause never asks twice.
      return view.initiatorBotId
    case 'owner':
    case 'stalled':
      return view.nextSpeakerBotId
    default:
      return null
  }
}

export class DiscussionItemStatus {
  // One question per pause: several events can report the same one.
  private readonly shown = new Map<string, string>()

  constructor(private readonly projector: SharedGroupBotItemProjector) {}

  /** `key` as the bridge writes it, `<delegation>:<bot>`. */
  forget(key: string): void {
    this.shown.delete(key)
  }

  async sync(
    delegation: DelegationSnapshot,
    item: { itemUid: string; botId: BotId; sessionId: string }
  ): Promise<boolean> {
    if (
      !delegation.discussion ||
      (delegation.state !== 'requested' && delegation.state !== 'accepted')
    ) {
      return false
    }
    const { botId } = item
    // The owner is being asked right now; that question stands until they answer it.
    if (isDiscussionOwnerDecisionPending(delegation.delegation_id, botId)) {
      return true
    }
    const view = toDiscussionView(delegation.discussion, true)
    const key = `${delegation.delegation_id}:${botId}`
    const state = view.phase === 'paused' ? `paused:${view.version}` : view.phase
    if (this.shown.get(key) === state) {
      return true
    }
    if (view.phase !== 'paused') {
      await this.projector.markWorking(item)
    } else if (waitsOnBot(view) === botId) {
      await this.projector.markNeedsOwner({
        ...item,
        question: `The discussion is paused after ${view.turnCount} ${view.turnCount === 1 ? 'turn' : 'turns'}`,
        context: `${view.topic}\n\nContinue or end it from its card in the chat.`,
        intent: 'decision'
      })
    } else {
      await this.projector.markWaiting({ ...item, waitNote: 'The discussion is paused' })
    }
    this.shown.set(key, state)
    return true
  }
}
