import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../shared/agent-session/agent-session-attachments'
import {
  botItemEventId,
  isOpenBotItemStatus,
  type BotItemCommentImage,
  type BotItemCommentSkill
} from '../../shared/bots/bot-items'
import { validateSharedQuestionAnswer } from './shared-task-question'
import { botItemAnswerEffect } from '../../shared/bots/bot-item-delivery'
import { botItemDeliveryRevisionMarkOf } from '../../shared/bots/bot-item-delivery-revision'
import { BotItemError } from './bot-item-error'
import { BotItemsWrites } from './bot-items-writes'
import {
  assertBotItemText,
  type BotItemOwnerActor,
  type BotItemWriteOutcome
} from './bot-items-input'
import { eventRecordOf } from './bot-items-rows'
import { assertAnswerTarget, skippedQuestionsOf } from './bot-item-waiting-ask-keep'
import type { BotItemEventRecord, BotItemRecord } from './bot-items-schema'

/** An answer to one line of a question that other surfaces show too. */
export type SharedQuestionAnswer = Parameters<typeof validateSharedQuestionAnswer>[2] & {
  requestId?: string
}
export type SharedAnswerRead =
  | { kind: 'already_answered'; eventId: number | null }
  | { kind: 'answer'; text: string; questionLine?: number }

export abstract class BotItemOwnerComments extends BotItemsWrites {
  /** `images` were admitted and claimed on the host first; attachments alone make a comment.
   *  `requestId`: the sender's id for this comment; sent again (a retry after a lost answer), it
   *  returns the comment it already made instead of a second one. */
  ownerComment(
    uid: string,
    commentText: string,
    actor: BotItemOwnerActor,
    images: readonly BotItemCommentImage[] = [],
    now = Date.now(),
    requestId?: string,
    /** The question event a quick reply answers: refused once the agent is asking another. */
    questionEventId?: number,
    /** A comment of its own: it answers no question, so a Needs you item keeps waiting on an open ask. */
    plain = false,
    skills: readonly BotItemCommentSkill[] = [],
    /** The answered ask's lines, by index, this answer skips: they close unanswered. */
    skipped: readonly number[] = [],
    questionLine?: number
  ): BotItemWriteOutcome {
    assertBotItemText('text', commentText)
    if (!commentText.trim() && images.length === 0) {
      throw new BotItemError('invalid_argument', 'A comment needs its text.')
    }
    return this.transaction(() => {
      this.assertNotHeld(uid, requestId)
      return this.commitOwnerComment(
        uid,
        commentText,
        actor,
        images,
        now,
        requestId,
        questionEventId,
        plain,
        skills,
        skipped,
        questionLine
      )
    })
  }

  /** What an answer to a shared question comes to, all of it checked, writing nothing: its words and the
   *  line they answer, or the answer that is there already. */
  readSharedAnswer(uid: string, input: SharedQuestionAnswer): SharedAnswerRead {
    const item = this.requireItem(uid)
    const made =
      input.requestId === undefined ? null : this.ownerCommentByRequest(uid, input.requestId)
    const checked = made === null ? validateSharedQuestionAnswer(this.db, item, input) : null
    if (checked?.kind !== 'answer') {
      return { kind: 'already_answered', eventId: made }
    }
    if (checked.text.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME)) {
      throw new BotItemError('invalid_argument', 'Attach files in the original task.')
    }
    assertBotItemText('text', checked.text)
    return {
      kind: 'answer',
      text: checked.text,
      ...(checked.plainQuestion ? {} : { questionLine: input.line })
    }
  }

  /**
   * Atomically answers one canonical question line on a local owner-only task from any surface.
   * Concurrent or duplicate answers to the same already-answered line succeed idempotently without
   * writing a second comment or triggering a second wake.
   */
  answerSharedQuestion(
    uid: string,
    input: SharedQuestionAnswer,
    actor: BotItemOwnerActor,
    now = Date.now()
  ): {
    status: 'answered' | 'already_answered'
    uid: string
    ownerBotId: string
    eventId: number | null
  } {
    return this.transaction(() => {
      const item = this.requireItem(uid)
      const checked = this.readSharedAnswer(uid, input)
      if (checked.kind === 'already_answered') {
        return {
          status: 'already_answered' as const,
          uid: item.uid,
          ownerBotId: item.ownerBotId,
          eventId: checked.eventId
        }
      }
      this.assertNotHeld(uid, input.requestId)
      const outcome = this.commitOwnerComment(
        item.uid,
        checked.text,
        actor,
        [],
        now,
        input.requestId,
        input.event,
        false,
        [],
        [],
        checked.questionLine
      )
      return {
        status: 'answered' as const,
        uid: item.uid,
        ownerBotId: item.ownerBotId,
        eventId: outcome.eventId
      }
    })
  }

  /** One comment of the owner's, inside its caller's transaction. */
  protected commitOwnerComment(
    uid: string,
    commentText: string,
    actor: BotItemOwnerActor,
    images: readonly BotItemCommentImage[] = [],
    now = Date.now(),
    requestId?: string,
    questionEventId?: number,
    plain = false,
    skills: readonly BotItemCommentSkill[] = [],
    skipped: readonly number[] = [],
    questionLine?: number
  ): BotItemWriteOutcome {
    const item = this.requireItem(uid)
    const made = requestId === undefined ? null : this.ownerCommentByRequest(uid, requestId)
    if (made !== null) {
      return { uid, eventId: made }
    }
    const question =
      item.status === 'needs_you' && item.questionEvent !== null
        ? this.botQuestion(item.questionEvent)
        : null
    // The latest ask waits even when a later Needs you comment asks nothing, or an answer moved the
    // item on with a line still open: replies go to it.
    const waitingAsk = isOpenBotItemStatus(item.status) ? this.waitingAsk(item) : null
    const asking = question !== null || waitingAsk !== null
    assertAnswerTarget(this.db, item, question?.id, waitingAsk, {
      questionEventId,
      questionLine,
      plain,
      skipped
    })
    // While the bot asks, a comment not sent as plain is the answer: it names the question (a quick
    // reply's own, else the ask waiting), and the move it makes says so. A plain one answers nothing,
    // and leaves the item waiting while an ask is open.
    const answeringId =
      asking && !plain ? (questionEventId ?? waitingAsk ?? question?.id ?? null) : null
    const answering =
      answeringId === null
        ? null
        : answeringId === question?.id
          ? question
          : this.botQuestion(answeringId)
    const answers = answering ? botItemEventId(answering.id) : undefined
    // A delivery's quick replies carry what they do: Accept closes the item as the owner's acceptance,
    // Request changes hands it back. The owner's own words answer as before.
    const effect = answering ? botItemAnswerEffect(answering.data, questionLine, commentText) : null
    // A question a conversation's turn asked is answered there too (bots-items-mail.ts reads it).
    const askedIn = answering?.data.askedInConversation
    const eventId = this.writeOwnerComment(
      item,
      commentText,
      actor,
      now,
      images,
      requestId,
      answers,
      plain,
      skills,
      typeof askedIn === 'string' ? askedIn : undefined,
      // Only an answer naming its ask skips: a delayed one never closes a newer ask.
      answering && answers && questionEventId !== undefined && skipped.length > 0
        ? skippedQuestionsOf(this.db, uid, answering.id, skipped, {
            text: commentText,
            answers
          })
        : [],
      questionLine
    )
    this.endSnooze(uid, actor, now)
    // Pair again inside the write transaction, after this answer and any explicit skips.
    // Leave the original question event in place until the last line is answered.
    const settled = this.waitingAsk(item) === null
    // The delivery and its revision the answer decides, named on the move (bot-item-delivery-ledger.ts).
    const rev = answering ? botItemDeliveryRevisionMarkOf(answering.data)?.rev : undefined
    const decided = { delivery: answers, ...(rev === undefined ? {} : { rev }) }
    if (effect === 'accept' && settled && isOpenBotItemStatus(item.status) && answers) {
      // The owner accepted the delivery: the item is Done as their decision, naming what they accepted,
      // so a later hand-over needs a fresh acceptance (bot-item-acceptance.ts).
      this.writeStatus(uid, 'done', null, actor, now)
      const moved = { from: item.status, to: 'done', cause: 'accept', ...decided }
      this.appendEvent(uid, 'status', actor, moved, true, now)
    } else if (
      (item.status === 'needs_you' && settled) ||
      // The comment's mail wakes the bot: it is In progress while the bot answers, and the bot's turn
      // sets Waiting again, with a fresh note, if that is still true. An item on the owner stays put,
      // and so does a shared conversation's, whose run alone moves it and takes no item mail.
      (item.status === 'waiting' && item.assigneeKind !== 'owner' && !this.people)
    ) {
      this.writeStatus(uid, 'working', null, actor, now)
      const moved = {
        from: item.status,
        to: 'working',
        ...(answers ? { cause: 'answer' } : {}),
        ...(effect === 'request_changes' && answers ? { effect, ...decided } : {})
      }
      this.appendEvent(uid, 'status', actor, moved, true, now)
    }
    return { uid, eventId }
  }

  /** The bot's question event; the owner's own Needs you note is no question to answer. */
  protected botQuestion(eventId: number): BotItemEventRecord | null {
    const row = this.db.prepare('SELECT * FROM item_events WHERE id = ?').get(eventId)
    const event = row === undefined ? null : eventRecordOf(row)
    return event?.actor.kind === 'bot' && !event.data.botMailId ? event : null
  }

  /** Not one kept as a yes that could not start: sent again, that one may start now. */
  ownerCommentByRequest(uid: string, requestId: string): number | null {
    const row: unknown = this.db
      .prepare(
        `SELECT id FROM item_events WHERE item_uid = ? AND kind = 'commented'
           AND json_extract(data, '$.requestId') = ? AND json_extract(data, '$.held') IS NULL
         LIMIT 1`
      )
      .get(uid, requestId)
    return typeof row === 'object' && row !== null && 'id' in row && typeof row.id === 'number'
      ? row.id
      : null
  }

  /** A yes kept because it could not start is only ever that yes. Sent again where the item asks for it no
   *  more, it answers nothing else that is asked there by now. */
  private assertNotHeld(uid: string, requestId: string | undefined): void {
    if (
      requestId !== undefined &&
      this.ownerCommentByRequest(uid, requestId) === null &&
      this.heldAnswerByRequest(uid, requestId) !== null
    ) {
      throw new BotItemError('item_changed', 'This item no longer asks what you said yes to.')
    }
  }

  protected heldAnswerByRequest(uid: string, requestId: string): number | null {
    const row = this.db
      .prepare(
        `SELECT id FROM item_events WHERE item_uid = ? AND kind = 'commented'
           AND json_extract(data, '$.requestId') = ? AND json_extract(data, '$.held') LIMIT 1`
      )
      .get(uid, requestId)
    return row ? Number(row.id) : null
  }

  protected writeOwnerComment(
    item: BotItemRecord,
    commentText: string,
    actor: BotItemOwnerActor,
    now: number,
    images: readonly BotItemCommentImage[] = [],
    requestId?: string,
    answers?: string,
    plain = false,
    skills: readonly BotItemCommentSkill[] = [],
    askedInConversation?: string,
    skipped: readonly string[] = [],
    questionLine?: number
  ): number {
    const data = {
      text: commentText,
      ...(images.length > 0 ? { images } : {}),
      ...(requestId === undefined ? {} : { requestId }),
      ...(answers === undefined ? {} : { answers }),
      ...(questionLine === undefined ? {} : { questionLine }),
      ...(plain ? { plain: true } : {}),
      ...(skills.length > 0 ? { skills } : {}),
      ...(askedInConversation === undefined ? {} : { askedInConversation }),
      ...(skipped.length > 0 ? { skipped } : {})
    }
    return this.appendEvent(item.uid, 'commented', actor, data, true, now)
  }
}
