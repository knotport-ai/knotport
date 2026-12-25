// The owner's comment on a Needs you or Waiting item moves it to In progress in the same write
// (bot-item-owner-comments.ts): its mail says why once, instead of listing that move as its own change.
import { statusOf } from './bot-items-rows'
import type { BotItemEventRecord, BotItemRecord } from './bot-items-schema'

type MailLine = { event: BotItemEventRecord; item: Pick<BotItemRecord, 'uid'> }

/** The owner's comment naming the question it replies to: written while the bot asked. */
export function isAnswer(event: BotItemEventRecord): boolean {
  return event.kind === 'commented' && typeof event.data.answers === 'string'
}

/** Which status lines the owner's comments in a mail moved; `replied` when a comment that answers no
 *  question moved a Needs you item, `woke` when any comment moved a Waiting one. */
export function ownerCommentMoves(lines: readonly MailLine[]): {
  movedByReply: (line: MailLine) => boolean
  replied: boolean
  woke: boolean
} {
  const commentedOn = (answers: boolean) =>
    new Set(
      lines.flatMap(({ event, item }) =>
        event.kind === 'commented' && isAnswer(event) === answers ? [item.uid] : []
      )
    )
  const repliedOn = commentedOn(false)
  const answeredOn = commentedOn(true)
  const movedWith = (on: Set<string>, { event, item }: MailLine) =>
    event.actor.kind === 'owner' &&
    on.has(item.uid) &&
    event.kind === 'status' &&
    (statusOf(event.data.from) === 'needs_you' || statusOf(event.data.from) === 'waiting') &&
    statusOf(event.data.to) === 'working'
  const movedByReply = (line: MailLine) => movedWith(repliedOn, line) || movedWith(answeredOn, line)
  const fromWaiting = ({ event }: MailLine) => statusOf(event.data.from) === 'waiting'
  return {
    movedByReply,
    replied: lines.some((line) => movedWith(repliedOn, line) && !fromWaiting(line)),
    woke: lines.some((line) => movedByReply(line) && fromWaiting(line))
  }
}
