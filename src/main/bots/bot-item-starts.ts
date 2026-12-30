// The item a yes on a proposal is worked under: made for it, or the one that asked. Whether something open
// already does the same is asked in the write that starts it, as a bot may have made its own item since
// anybody looked.
import {
  isOpenBotItemStatus,
  type BotItemCommentImage,
  type BotItemCommentSkill
} from '../../shared/bots/bot-items'
import { BotItemUntouched } from './bot-item-untouched'
import {
  assertBotItemAddable,
  linkWords,
  type BotItemAddInput,
  type BotItemBotActor,
  type BotItemLinkInput,
  type BotItemOwnerActor
} from './bot-items-input'
import type { WorkAbout } from './goals/goal-open-item'

export type BotItemStart = {
  uid: string
  /** The bot the yes was for. */
  botId: string
  about: WorkAbout
  /** Items known to be other work on the same thing. */
  apart?: readonly string[]
  /** What to make under `uid`; unset for an item that is there and asks. */
  make?: Omit<BotItemAddInput, 'uid' | 'ownerBotId' | 'links'>
  links: readonly BotItemLinkInput[]
  answer: BotItemStartAnswer
}

/** The owner's yes, as they gave it. */
export type BotItemStartAnswer = {
  text: string
  by: BotItemOwnerActor
  requestId: string
  images?: readonly BotItemCommentImage[]
  skills?: readonly BotItemCommentSkill[]
  /** The question it answers, and which of its lines: refused once the item asks another. */
  questionEventId?: number
  questionLine?: number
  skipped?: readonly number[]
}

export type BotItemStarted =
  | { state: 'started' }
  /** Another open item already does it, so nothing was started. */
  | { state: 'covered'; uid: string }
  /** It is another bot's by now. */
  | { state: 'moved' }
  /** It closed, or was never made. */
  | { state: 'closed' }

export abstract class BotItemStarts extends BotItemUntouched {
  /** Done twice, it changes nothing: the answer is found by its request. */
  startFor(
    { uid, botId, about, apart = [], make, links, answer }: BotItemStart,
    now = Date.now()
  ): BotItemStarted {
    if (make) {
      assertBotItemAddable({ ...make, links })
    }
    return this.transaction((): BotItemStarted => {
      const item = this.get(uid)
      if (item && this.ownerCommentByRequest(uid, answer.requestId) !== null) {
        return { state: 'started' }
      }
      if (item && item.ownerBotId !== botId) {
        return { state: 'moved' }
      }
      if (item ? !isOpenBotItemStatus(item.status) : !make) {
        return { state: 'closed' }
      }
      const other = this.ownerItemOn([uid, ...apart], about, ['same'])
      if (other) {
        return { state: 'covered', uid: other.uid }
      }
      if (item) {
        this.linkAbout(uid, links, { kind: 'bot', botId, chatId: item.chatId }, now)
      } else if (make) {
        const actor = { kind: 'bot', botId, chatId: make.chatId } as const
        this.insertItem({ ...make, uid, ownerBotId: botId, links: [...links] }, actor, now)
      }
      this.commitOwnerComment(
        uid,
        answer.text,
        answer.by,
        answer.images,
        now,
        answer.requestId,
        answer.questionEventId ?? item?.questionEvent ?? undefined,
        false,
        answer.skills,
        answer.skipped,
        answer.questionLine
      )
      return { state: 'started' }
    })
  }

  /** Keeps a yes that can't start, as its owner wrote it. It answers nothing: the item still asks, stays
   *  where it is, and no mail is owed for it. Sent again, it is the same one. */
  holdOwnerAnswer(
    uid: string,
    { text, by, requestId, images = [], skills = [] }: BotItemStartAnswer,
    now = Date.now()
  ): number {
    return this.transaction(() => {
      this.requireItem(uid)
      const data = {
        text,
        requestId,
        ...(images.length > 0 ? { images } : {}),
        ...(skills.length > 0 ? { skills } : {}),
        plain: true,
        held: true
      }
      return (
        this.heldAnswerByRequest(uid, requestId) ??
        this.appendEvent(uid, 'commented', by, data, false, now)
      )
    })
  }

  /** So the item is found again by what it is about, and told when that is merged or closed. */
  private linkAbout(
    uid: string,
    links: readonly BotItemLinkInput[],
    actor: BotItemBotActor,
    now: number
  ): void {
    const held = new Set(this.links(uid).map(linkWords))
    const fresh = links.filter((link) => !held.has(linkWords(link)))
    if (fresh.length > 0) {
      const data = { links: fresh.map(linkWords) }
      this.insertLinks(uid, fresh, this.appendEvent(uid, 'linked', actor, data, false, now))
    }
  }
}
