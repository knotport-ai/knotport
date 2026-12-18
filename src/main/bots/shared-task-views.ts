import { extractBotItemReferenceNumbers } from '../../shared/bots/bot-item-references'
import type {
  SharedTaskView,
  TaskEndpoint,
  TaskQuestionSnapshot
} from '../../shared/bots/shared-task-approval'
import type SyncDatabase from '../sqlite/sync-database'
import { ITEM_DISPLAY_STATUS, itemRecordOf } from './bot-items-rows'
import type { BotItemRecord } from './bot-items-schema'
import { latestTaskQuestion } from './shared-task-links'

export type SharedTaskHandoffSeed = {
  originUid: string
  mirrorBotId: string
  mirrorChatId: string
  mirrorUid?: string
}

export type SharedTaskViewsQuery = {
  localOwnerBotIds: readonly string[]
  handoffs: readonly SharedTaskHandoffSeed[]
  referencedNumbers?: readonly number[]
  coordinatorChat?: { botId: string; chatId: string }
}

function taskEndpoint(item: BotItemRecord): TaskEndpoint {
  return {
    uid: item.uid,
    botId: item.ownerBotId,
    chatId: item.chatId,
    number: item.number,
    name: '',
    title: item.title
  }
}

function chatOnlyEndpoint(botId: string, chatId: string): TaskEndpoint {
  return {
    uid: '',
    botId,
    chatId,
    number: 0,
    name: ''
  }
}

function activeOpenTaskInChat(
  openByBotChat: Map<string, BotItemRecord[]>,
  botId: string,
  chatId: string
): BotItemRecord | undefined {
  const items = openByBotChat.get(`${botId}\u0000${chatId}`)
  return items?.length === 1 ? items[0] : undefined
}

/**
 * Discovers live cross-bot mirrored requests across local owner-only bots from:
 * 1. Host-verified handoffs (`bot_requests.routedItem`)
 * 2. Tasks created for another bot (`items.made_by`)
 * 3. Bot-authored `[title](item:<n>)` references inside open tasks (never owner/quoted text)
 * 4. Optional `referencedNumbers` in an open coordinator chat
 */
export function readSharedTaskViews(
  db: SyncDatabase,
  query: SharedTaskViewsQuery
): SharedTaskView[] {
  const allowed = new Set(query.localOwnerBotIds)
  if (allowed.size < 2) {
    return []
  }

  const openRows = db
    .prepare(
      `SELECT *, ${ITEM_DISPLAY_STATUS} AS display_status FROM items
       WHERE status IN ('planned', 'working', 'waiting', 'needs_you')
         AND acts_for_accounts IS NULL
         AND assignee_kind IS NULL
         AND reassign_event IS NULL
         AND owner_bot_id IN (SELECT value FROM json_each(?))
       ORDER BY last_activity_at DESC, number DESC`
    )
    .all(JSON.stringify([...allowed]))
    .map(itemRecordOf)

  const openByUid = new Map<string, BotItemRecord>()
  const openByNumber = new Map<number, BotItemRecord>()
  const openByBotChat = new Map<string, BotItemRecord[]>()
  for (const item of openRows) {
    openByUid.set(item.uid, item)
    openByNumber.set(item.number, item)
    const key = `${item.ownerBotId}\u0000${item.chatId}`
    const bucket = openByBotChat.get(key)
    if (bucket) {
      bucket.push(item)
    } else {
      openByBotChat.set(key, [item])
    }
  }

  const questionCache = new Map<string, TaskQuestionSnapshot | undefined>()
  const getQuestion = (item: BotItemRecord): TaskQuestionSnapshot | undefined => {
    if (!questionCache.has(item.uid)) {
      questionCache.set(item.uid, latestTaskQuestion(db, item))
    }
    return questionCache.get(item.uid)
  }

  const views = new Map<string, SharedTaskView>()
  const addView = (
    kind: SharedTaskView['kind'],
    origin: BotItemRecord,
    mirror: TaskEndpoint
  ): void => {
    if (origin.ownerBotId === mirror.botId) {
      return
    }
    const id = mirror.uid
      ? `task:${origin.uid}:${mirror.uid}`
      : `chat:${origin.uid}:${mirror.botId}:${mirror.chatId}`
    if (views.has(id)) {
      return
    }
    const question = getQuestion(origin)
    // References without a question don't need a mirror card (markdown link already navigates).
    if (kind === 'reference' && !question) {
      return
    }
    views.set(id, {
      id,
      kind,
      origin: taskEndpoint(origin),
      mirror,
      ...(question ? { question } : {})
    })
  }

  // 1. Host-verified handoffs from orchestration bot_requests
  for (const handoff of query.handoffs) {
    if (!allowed.has(handoff.mirrorBotId)) {
      continue
    }
    const origin = openByUid.get(handoff.originUid)
    if (!origin || origin.ownerBotId === handoff.mirrorBotId) {
      continue
    }
    const mirrorItem = handoff.mirrorUid
      ? openByUid.get(handoff.mirrorUid)
      : activeOpenTaskInChat(openByBotChat, handoff.mirrorBotId, handoff.mirrorChatId)
    if (
      mirrorItem &&
      mirrorItem.ownerBotId === handoff.mirrorBotId &&
      mirrorItem.chatId === handoff.mirrorChatId
    ) {
      addView('handoff', origin, taskEndpoint(mirrorItem))
    } else {
      addView('handoff', origin, chatOnlyEndpoint(handoff.mirrorBotId, handoff.mirrorChatId))
    }
  }

  // 2. Tasks explicitly created by another local owner bot (`bot item add --for`)
  for (const origin of openRows) {
    const maker = origin.madeBy
    if (!maker || maker.botId === origin.ownerBotId || !allowed.has(maker.botId)) {
      continue
    }
    const mirrorItem = activeOpenTaskInChat(openByBotChat, maker.botId, maker.chatId)
    if (mirrorItem) {
      addView('handoff', origin, taskEndpoint(mirrorItem))
    } else {
      addView('handoff', origin, chatOnlyEndpoint(maker.botId, maker.chatId))
    }
  }

  // 3. Bot-authored `[title](item:<n>)` links inside open tasks (description or bot comments only)
  const openUids = openRows.map((item) => item.uid)
  const botCommentsByItem = new Map<string, string[]>()
  if (openUids.length > 0) {
    const commentRows = db
      .prepare(
        `SELECT item_uid, actor, json_extract(data, '$.text') AS text
         FROM item_events
         WHERE item_uid IN (SELECT value FROM json_each(?))
           AND kind = 'commented'
           AND json_extract(actor, '$.kind') = 'bot'
           AND instr(COALESCE(json_extract(data, '$.text'), ''), 'item:') > 0`
      )
      .all(JSON.stringify(openUids))
    for (const row of commentRows) {
      const uid = String(row.item_uid)
      const mirror = openByUid.get(uid)
      if (!mirror) {
        continue
      }
      let actorBotId: string | undefined
      try {
        const parsed: unknown = JSON.parse(String(row.actor))
        if (typeof parsed === 'object' && parsed !== null && 'botId' in parsed) {
          actorBotId = typeof parsed.botId === 'string' ? parsed.botId : undefined
        }
      } catch {
        continue
      }
      // Strictly authored by the mirroring task's own bot (never quoted owner/third-party comments).
      if (actorBotId !== mirror.ownerBotId) {
        continue
      }
      const text = typeof row.text === 'string' ? row.text : ''
      if (!text) {
        continue
      }
      const list = botCommentsByItem.get(uid)
      if (list) {
        list.push(text)
      } else {
        botCommentsByItem.set(uid, [text])
      }
    }
  }

  for (const mirror of openRows) {
    const texts = [
      ...(mirror.description ? [mirror.description] : []),
      ...(botCommentsByItem.get(mirror.uid) ?? [])
    ]
    for (const text of texts) {
      for (const number of extractBotItemReferenceNumbers(text)) {
        const origin = openByNumber.get(number)
        if (origin && origin.ownerBotId !== mirror.ownerBotId) {
          addView('reference', origin, taskEndpoint(mirror))
        }
      }
    }
  }

  // 4. Bot-authored `[title](item:<n>)` links referenced in an active coordinator chat
  if (
    query.coordinatorChat &&
    allowed.has(query.coordinatorChat.botId) &&
    query.referencedNumbers?.length
  ) {
    for (const number of query.referencedNumbers) {
      const origin = openByNumber.get(number)
      if (origin && origin.ownerBotId !== query.coordinatorChat.botId) {
        addView(
          'reference',
          origin,
          chatOnlyEndpoint(query.coordinatorChat.botId, query.coordinatorChat.chatId)
        )
      }
    }
  }

  return [...views.values()]
}
