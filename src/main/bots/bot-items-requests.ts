// A bot's inbox and its items live in different databases. The receipt is the history event itself:
// a retry after the items commit (even before the inbox knows the uid) finds the same item.
import { botItemEventId, BOT_ITEM_LIMITS, isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { BotItemError } from './bot-item-error'
import { BotItemsEdits } from './bot-items-edits'
import { assertBotItemAddable, type BotItemAddInput } from './bot-items-input'
import { itemRecordOf } from './bot-items-rows'
import type { BotRequestPurpose } from './bot-request-policy'

export type ReceivedRequest = Pick<
  BotItemAddInput,
  'ownerBotId' | 'chatId' | 'source' | 'actsForAccounts' | 'actsFor'
> & {
  replyTo?: string
  messageId: string
  purpose: BotRequestPurpose | 'reply'
  sender: string
  subject: string
  body: string
  /** An admitted --item is authoritative, even when its owning chat has since closed. */
  explicit?: string
  choice?: { uid: string | null }
  /** A prior send in this thread, usable only within the same active chat and people scope. */
  threadItem?: string
  legacy?: boolean
  receivedAt: string
}

const normalized = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()
const followUp = /^(?:re|follow[- ]?up|update|question|status)\s*:\s*/i

export class BotItemsRequests extends BotItemsEdits {
  routeRequest(mail: ReceivedRequest, now = Date.now()): string | null {
    return this.transaction(() => {
      const previous = this.db
        .prepare("SELECT item_uid FROM item_events WHERE json_extract(data, '$.botMailId') = ?")
        .get(mail.messageId)
      if (previous) {
        const prior = this.requireItem(String(previous.item_uid))
        if (prior.ownerBotId !== mail.ownerBotId) {
          throw new BotItemError('not_found', 'That task is unavailable.')
        }
        return prior.uid
      }
      const { ownerBotId, chatId, subject, purpose, explicit, choice } = mail
      const accounts = mail.actsForAccounts?.length
        ? JSON.stringify([...new Set(mail.actsForAccounts)].toSorted())
        : null
      let uid = explicit ?? choice?.uid
      if (uid) {
        const item = this.requireItem(uid)
        if (
          item.ownerBotId !== ownerBotId ||
          (item.actsForAccounts ? JSON.stringify(item.actsForAccounts) : null) !== accounts ||
          (!explicit && (item.chatId !== chatId || !isOpenBotItemStatus(item.status)))
        ) {
          throw new BotItemError('not_found', 'That task is unavailable in this chat.')
        }
      } else if (!choice) {
        const candidates = this.db
          .prepare(
            `SELECT * FROM items WHERE owner_bot_id = ? AND chat_id = ?
            AND acts_for_accounts IS ? AND status IN ('working','waiting','needs_you','planned')`
          )
          .all(ownerBotId, chatId, accounts)
          .map(itemRecordOf)
        const topic = normalized(subject).replace(followUp, '')
        const prior = candidates.find((item) => item.uid === mail.threadItem)
        const matches = prior
          ? [prior]
          : candidates.filter((item) => normalized(item.title) === topic)
        if (matches.length === 1) {
          uid = matches[0]!.uid
        } else if (
          !mail.legacy &&
          (matches.length > 1 ||
            followUp.test(subject) ||
            /^(?:handoff|follow[- ]?up|update|question|changes)?$/.test(topic) ||
            (candidates.length && purpose === 'question'))
        ) {
          return null
        }
      }
      if (!uid) {
        if (purpose === 'status' || purpose === 'reply') {
          return null
        }
        const input: BotItemAddInput = {
          ownerBotId,
          chatId,
          source: mail.source,
          actsFor: mail.actsFor,
          actsForAccounts: mail.actsForAccounts,
          title: sliceAtCodeUnitLimit(
            subject.trim() || (purpose === 'question' ? 'Question' : 'Handoff'),
            BOT_ITEM_LIMITS.title
          ),
          status: 'working',
          links: []
        }
        assertBotItemAddable(input)
        uid = this.insertItem(input, { kind: 'bot', botId: ownerBotId, chatId }, now).uid
      }
      const label = { question: 'Question', handoff: 'Handoff', status: 'Status', reply: 'Reply' }[
        purpose
      ]
      const text = `${label} from ${mail.sender}: ${subject}${mail.body ? `\n\n${mail.body}` : ''}`
      const item = this.requireItem(uid)
      const asking =
        purpose === 'question' &&
        isOpenBotItemStatus(item.status) &&
        item.status !== 'needs_you' &&
        this.waitingAsk(item) === null
      const replying =
        mail.replyTo &&
        item.questionEvent !== null &&
        this.db
          .prepare(
            "SELECT id FROM item_events WHERE id=? AND item_uid=? AND json_extract(data, '$.botMailId')=?"
          )
          .get(item.questionEvent, uid, mail.replyTo)
      const actor = { kind: 'knotport' as const, why: `bot-${purpose}` }
      const eventId = this.appendEvent(
        uid,
        'commented',
        asking ? { kind: 'bot', botId: ownerBotId, chatId: item.chatId } : actor,
        {
          text,
          ...(replying && item.questionEvent !== null
            ? { answers: botItemEventId(item.questionEvent) }
            : {}),
          botMailId: mail.messageId,
          purpose,
          receivedAt: mail.receivedAt
        },
        false,
        now
      )
      if (asking || replying) {
        const to = asking ? 'needs_you' : 'working'
        this.writeStatus(uid, to, asking ? eventId : null, actor, now)
        this.appendEvent(uid, 'status', actor, { from: item.status, to }, false, now)
      }
      return uid
    })
  }
}
