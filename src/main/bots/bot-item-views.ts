// Bot items as the wire shows them: a store's view rows joined with their links' workers and owners.
import { pendingItemReview } from './bot-item-review'
import type { Bot } from '../../shared/bot-types'
import { botItemEventId, type BotItem } from '../../shared/bots/bot-items'
import { botItemQuestionView } from '../../shared/bots/bot-item-ask'
import { parseBotItemWaitsOn } from '../../shared/bots/bot-item-waits-on'
import type { BotItemLinkJoin } from './bot-items-link-join'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemRecord } from './bot-items-schema'

export type BotItemViewDeps = {
  join: Pick<BotItemLinkJoin, 'readLinkedWorkers' | 'linkView'>
  bots: () => readonly Bot[]
  owningChat: (
    item: Pick<BotItemRecord, 'chatId' | 'ownerBotId' | 'source'>,
    startedIn?: string
  ) => BotItem['chat']
  /** The owning bot is on the owner's latest comment, as the host tracks its turns. */
  handling?: (item: BotItemRecord, bots: readonly Bot[]) => BotItem['handling']
}

export async function botItemViewsFromRows(
  deps: BotItemViewDeps,
  items: readonly BotItemRecord[],
  rows: Awaited<ReturnType<BotItemsRemote['viewRows']>>,
  summary: boolean
): Promise<BotItem[]> {
  const refs = Object.values(rows.links)
    .flat()
    .flatMap((link) => (link.kind === 'dispatch' ? [link.ref] : []))
  const workers = await deps.join.readLinkedWorkers(refs)
  const byUid = new Map(rows.items.map((item) => [item.uid, item]))
  const dismissed = new Set(rows.dismissed)
  const bots = deps.bots()
  const names = new Map<string, string | null>()
  const nameOf = (id: string) =>
    names.has(id)
      ? (names.get(id) ?? null)
      : (names.set(id, bots.find((b) => b.id === id)?.name ?? null).get(id) ?? null)
  return items.map((given): BotItem => {
    const item = byUid.get(given.uid) ?? given
    const question = rows.questions[item.uid]
    const wait = rows.waits[item.uid]
    const waitText = typeof wait?.data.note === 'string' ? wait.data.note : null
    const waitsOn = parseBotItemWaitsOn(wait?.data.waitsOn)
    const links = (rows.links[item.uid] ?? []).map((link) =>
      deps.join.linkView(link, workers.get(link.ref))
    )
    const review =
      item.status === 'working' && !item.assigneeKind
        ? pendingItemReview(rows.reviews?.[item.uid], links)
        : undefined
    const { madeBy } = item
    const ownerName = nameOf(item.ownerBotId)
    const handling = deps.handling?.(item, bots)
    return {
      uid: item.uid,
      number: item.number,
      owner: { botId: item.ownerBotId, name: ownerName },
      assignee:
        item.assigneeKind === 'owner'
          ? { kind: 'owner' }
          : { kind: 'bot', botId: item.ownerBotId, name: ownerName },
      title: item.title,
      description: summary ? null : item.description,
      doneMeans: summary ? null : item.doneMeans,
      status: item.status,
      chat: deps.owningChat(item, rows.startedIns?.[item.uid]),
      madeBy: madeBy
        ? { botId: madeBy.botId, name: nameOf(madeBy.botId), chatId: madeBy.chatId }
        : null,
      question: question
        ? botItemQuestionView(botItemEventId(question.id), question.data, question.openLines)
        : null,
      ...(rows.waitingAsks[item.uid] ? { waitingAsk: rows.waitingAsks[item.uid] } : {}),
      closeNote: summary ? null : item.closeNote,
      wait:
        wait && waitText !== null
          ? { text: waitText, at: wait.createdAt, ...(waitsOn ? { waitsOn } : {}) }
          : null,
      links,
      ...(review ? { review } : {}),
      ...(dismissed.has(item.uid) && !item.assigneeKind ? { dismissed: true as const } : {}),
      version: item.version,
      lastEventId: botItemEventId(item.lastEventId),
      othersLastEventId: botItemEventId(rows.othersLast[item.uid] ?? 0),
      snoozedUntil: item.snoozedUntil,
      lastActivityAt: item.lastActivityAt,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      closedAt: item.closedAt,
      ...(handling ? { handling } : {}),
      ...rows.lineage?.[item.uid]
    }
  })
}
