// Reads an ended owner-chat turn and the bot's items, and when the turn left something only its owner's
// attention would find, sends Knotport's note as item mail into the same chat: one follow-up turn, for
// any agent. Automation runs, commands, follow-ups themselves, compactions and turns with another already
// queued behind them are left alone, and one reply gets at most one follow-up, even read twice at once or
// again after a restart. A turn the provider resumed on its own (a background task finished: its row names
// itself as its opener) continues the chat's last opened turn, so it is checked when that one would be.
import { createHash } from 'node:crypto'
import { agentJournalTurnOpener } from '../../shared/agent-session/journal/agent-session-journal-turn-opener'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { BOT_ITEM_MAIL_SENDER } from '../../shared/bots/bot-item-mail-sender'
import { BOT_ITEM_MAIL_ID_PREFIX } from '../../shared/bots/bot-item-note-runs'
import { normalizeBotItemOwner } from '../../shared/bots/bot-item-owner'
import { BoundedMap } from '../../shared/collections/bounded-map'
import type { TurnEndedRows } from '../native-chat/agent-session-wire/structured-agent-session-turn-context'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemRecord } from './bot-items-schema'
import { turnOpenedAt, turnRows } from './bot-turn-rows'
import {
  botTurnSelfCheckNote,
  botTurnUncoveredAsks,
  type BotTurnSelfCheckItem
} from './bot-turn-self-check'
import { noteBotUnansweredQuestion } from './bot-unanswered-question-note'

/** The ids of Knotport's follow-up mail, so the turn it starts is known as one. */
export const BOT_TURN_FOLLOW_UP_MAIL_PREFIX = `${BOT_ITEM_MAIL_ID_PREFIX}turn_`

type SelfCheckRuntime = Pick<
  KnotportRuntimeService,
  'botItems' | 'bots' | 'getOrchestrationDb' | 'notifyMessageArrived'
>

/** Why a chat's opened turn is not one to check; null when it is. */
type SkipReason = 'no opener' | 'automation or command' | 'follow-up' | null

const followedUp = new BoundedMap<string, true>({ maxEntries: 2_000 })
/** Replies being checked now: a second read of the same reply while the first awaits is a repeat. */
const checking = new Set<string>()
/** Each chat's last opened turn's verdict, for the turns the provider resumes after it. */
const lastOpened = new BoundedMap<string, SkipReason>({ maxEntries: 2_000 })

function replyText(item: AgentJournalRenderItem | undefined): string | null {
  if (item?.body.kind !== 'message') {
    return null
  }
  const text = item.body.blocks
    .flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
    .join('\n')
    .trim()
  return text || null
}

function openerSkip(opener: AgentJournalRenderItem['body'] | undefined): SkipReason {
  if (opener?.kind !== 'message') {
    return 'no opener'
  }
  if (opener.origin === 'automation-run' || opener.command) {
    return 'automation or command'
  }
  const mail = opener.from?.orchestration
  if (
    mail?.message === 'mail-notice' &&
    mail.messages.some(({ messageId }) => messageId.startsWith(BOT_TURN_FOLLOW_UP_MAIL_PREFIX))
  ) {
    return 'follow-up'
  }
  return null
}

/** Why this turn is not one to check: null when it is. The caller has checked the chat is the owner's. */
function skipReason(sessionId: string, journal: TurnEndedRows, turnId: string): SkipReason {
  const turn = journal.items.findLast(({ body }) => body.kind === 'turn' && body.turnId === turnId)
  const openerId = turn?.body.kind === 'turn' ? turn.body.userItemId : undefined
  if (!turn || !openerId) {
    return 'no opener'
  }
  const opener = agentJournalTurnOpener(journal, openerId)
  if (opener?.itemId === turn.itemId) {
    // Resumed by the provider: as the turn it continues, or the chat's own when Knotport hasn't seen one.
    return lastOpened.get(sessionId) ?? null
  }
  const reason = openerSkip(opener?.body)
  lastOpened.set(sessionId, reason)
  return reason
}

async function closingText(store: BotItemsRemote, record: BotItemRecord): Promise<string | null> {
  const events = await store.eventsBefore(record.uid, 0, 6)
  const said = events.findLast((event) => event.kind === 'commented' && event.actor.kind === 'bot')
  const text = typeof said?.data.text === 'string' ? said.data.text : ''
  return [record.closeNote ?? '', text].filter(Boolean).join('\n') || null
}

async function readItems(
  runtime: SelfCheckRuntime,
  botId: string,
  since: number
): Promise<BotTurnSelfCheckItem[]> {
  const store = runtime.botItems.openedStore()
  if (!store) {
    return []
  }
  const statuses = ['needs_you', 'working', 'waiting'] as const
  const [open, done] = await Promise.all([
    store.list({ botId, statuses, limit: 100 }),
    store.list({ botId, statuses: ['done'], limit: 10 })
  ])
  const closed = done.items.filter((record) => (record.closedAt ?? 0) >= since)
  const views = await runtime.botItems.views([...open.items, ...closed])
  const texts = new Map(
    await Promise.all(
      closed.map(async (record) => [record.uid, await closingText(store, record)] as const)
    )
  )
  return views.map((view) => ({
    ...view,
    chatId: view.chat.id,
    question: [view.question?.text, ...(view.question?.decisions ?? []).map((d) => d.question)]
      .filter(Boolean)
      .join('\n'),
    closingText: texts.get(view.uid)
  }))
}

/** One mail id per reply, so the same reply checked after a restart finds its follow-up sent. */
function followUpMailId(key: string): string {
  return `${BOT_TURN_FOLLOW_UP_MAIL_PREFIX}${createHash('sha256').update(key).digest('hex').slice(0, 20)}`
}

/** Checks the ended turn and sends its follow-up; true when one went. */
export async function selfCheckBotTurn(
  runtime: SelfCheckRuntime,
  input: {
    sessionId: string
    turnId: string
    botId: string
    /** The ended turn's rows and every row after it. */
    journal: TurnEndedRows
  }
): Promise<boolean> {
  const { sessionId, turnId, botId } = input
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot || !runtime.bots.enabled()) {
    return false
  }
  const { journal } = input
  if (skipReason(sessionId, journal, turnId) !== null) {
    return false
  }
  const rows = turnRows(journal, turnId, journal.items)
  const reply = rows.findLast(({ body }) => body.kind === 'message' && body.role === 'assistant')
  const key = `${sessionId}:${reply?.itemId ?? turnId}`
  // Another message already waits behind this turn: its own turn ends with its own check.
  const after = reply?.sequence ?? Number.POSITIVE_INFINITY
  const queued = journal.items.some(
    ({ body, sequence }) => sequence > after && body.kind === 'message' && body.role === 'user'
  )
  // Taken before the first await, so a second read of this reply meanwhile sends nothing.
  if (followedUp.has(key) || checking.has(key) || queued) {
    return false
  }
  checking.add(key)
  try {
    return await followUp(runtime, { sessionId, bot, key, journal, turnId, rows, reply })
  } catch (error) {
    console.warn('[bots] turn self-check could not send its follow-up', error)
    return false
  } finally {
    checking.delete(key)
  }
}

async function followUp(
  runtime: SelfCheckRuntime,
  turn: {
    sessionId: string
    bot: { id: string; name: string }
    key: string
    journal: TurnEndedRows
    turnId: string
    rows: readonly AgentJournalRenderItem[]
    reply: AgentJournalRenderItem | undefined
  }
): Promise<boolean> {
  const { sessionId, bot, key, journal, turnId, rows, reply } = turn
  const db = runtime.getOrchestrationDb()
  const id = followUpMailId(key)
  if (db.getMessageById(id)) {
    followedUp.set(key, true)
    return false
  }
  const startedAt = turnOpenedAt(journal.items, turnId) ?? rows[0]?.observedAt ?? Date.now()
  const chatId = runtime.botItems.chatRootOf(sessionId)
  const items = await readItems(runtime, bot.id, startedAt)
  const checked = { chatId, turnStartedAt: startedAt, reply: replyText(reply), items }
  const note = botTurnSelfCheckNote(checked)
  if (!note) {
    return false
  }
  const to = `knotport_session_id:${sessionId}`
  const itemOwner = normalizeBotItemOwner(bot.id, bot.name)
  db.insertMessage({
    id,
    from: BOT_ITEM_MAIL_SENDER,
    to,
    type: 'status',
    subject: 'Knotport checked your last turn',
    body: note,
    payload: JSON.stringify({ botItems: [], ...(itemOwner ? { itemOwner } : {}) }),
    knotportAuthored: 'item-mail'
  })
  followedUp.set(key, true)
  // Still unasked on an item after the follow-up, the owner's next turn hears of them again.
  const asks = botTurnUncoveredAsks(checked).filter((ask) => !ask.startPermission)
  if (asks.length > 0) {
    noteBotUnansweredQuestion(sessionId, asks)
  }
  runtime.notifyMessageArrived(to, 'status')
  return true
}
