// The Bot Item of a discussion still open: in progress while the bots talk, and `Needs you` only for the
// owner a paused one waits on, or each owner who has yet to approve what the bots agreed on. A closed discussion settles through its delegation like any other.
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import {
  discussionAwaitsAnswerBy,
  discussionAwaitsApprovalBy,
  discussionWaitsOnBot,
  toDiscussionView
} from '../../../shared/conversations/discussion'
import type { AccountId } from '../../../shared/conversations/people'
import { isDiscussionOwnerDecisionPending } from '../discussions/discussion-owner-decision'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'

export class DiscussionItemStatus {
  // One question per pause: several events can report the same one.
  private readonly shown = new Map<string, string>()

  constructor(
    private readonly projector: SharedGroupBotItemProjector,
    private readonly resolveAccountName?: (accountId: AccountId) => string | null
  ) {}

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
    const opened = delegation.from_bot_id === botId
    const [owner, peerOwner] = opened
      ? [delegation.from_account_id, delegation.to_account_id]
      : [delegation.to_account_id, delegation.from_account_id]
    const awaitsOwner = discussionAwaitsApprovalBy(view, owner)
    const awaitsAnswer = discussionAwaitsAnswerBy(view, owner)
    const state =
      view.phase !== 'paused'
        ? view.phase
        : view.pauseReason === 'approval'
          ? // The report on the agreement raises the version too, and must not ask the owner again.
            `approval:${view.turnCount}:${awaitsOwner}`
          : view.pauseReason === 'question'
            ? `question:${view.questionCounts.answered}:${awaitsAnswer}`
            : `paused:${view.version}`
    if (this.shown.get(key) === state) {
      return true
    }
    if (view.phase !== 'paused') {
      await this.projector.markWorking(item)
    } else if (view.pauseReason === 'approval') {
      if (awaitsOwner) {
        await this.projector.markNeedsOwner({
          ...item,
          question: 'Approve what the bots agreed on?',
          context: `${view.topic}\n\nRead it and approve, request changes or decline from the discussion in the chat.`,
          intent: 'decision'
        })
      } else {
        // The owner answered on the card, not on the item, and an item that asks cannot start to wait.
        await this.projector.markWorking(item)
        await this.projector.markWaiting({
          ...item,
          waitNote: `Waiting for ${this.resolveAccountName?.(peerOwner) ?? 'the other owner'} to approve`,
          waitsOn: 'person'
        })
      }
    } else if (view.pauseReason === 'question' && awaitsAnswer) {
      await this.projector.markNeedsOwner({
        ...item,
        question: 'The bots need an answer from you',
        context: `${view.topic}\n\nAnswer it in the discussion's own item in the chat.`,
        intent: 'decision'
      })
    } else if (view.pauseReason === 'question' || view.pauseReason === 'bot_offline') {
      await this.projector.markWaiting({
        ...item,
        waitNote:
          view.pauseReason === 'question'
            ? `Waiting for ${this.resolveAccountName?.(peerOwner) ?? 'the other owner'} to answer`
            : 'Waiting for a bot to come online',
        waitsOn: view.pauseReason === 'question' ? 'person' : 'event'
      })
    } else if (discussionWaitsOnBot(view) === botId) {
      await this.projector.markNeedsOwner({
        ...item,
        question: `The discussion is paused after ${view.turnCount} ${view.turnCount === 1 ? 'turn' : 'turns'}`,
        context: `${view.topic}\n\nContinue or end it from its card in the chat.`,
        intent: 'decision'
      })
    } else {
      await this.projector.markWaiting({
        ...item,
        waitNote: 'The discussion is paused',
        waitsOn: 'person'
      })
    }
    this.shown.set(key, state)
    return true
  }
}
