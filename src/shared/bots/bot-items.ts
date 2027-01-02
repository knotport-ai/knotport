// Bot items: what a bot is doing for its owner and what it needs from them. One list per host; each
// item belongs to one bot and one of its chats. The host's store is the truth; this is the wire shape.
import type { AutomationWake } from '../automations/automation-wait-label'
import type { BotItemQuestionView } from './bot-item-ask'
import type { BotItemLineage } from './bot-item-lineage'
import type { BotItemWaitsOn } from './bot-item-waits-on'
import type { BotItemDeliveryRevision } from './bot-item-delivery-revision'
import type { BotChatPerson } from './bot-chat-tree'
export {
  formatBotItemNumber,
  botItemEventId,
  parseBotItemEventId,
  parseBotItemPrRef,
  botItemPrUrl,
  botItemPrRefOfUrl,
  parseGitHubPrRefOrLink
} from './bot-item-reference'

/** Waiting: its work waits on something outside the bot and its owner; Needs you waits on the owner. */
export const BOT_ITEM_STATUSES = [
  'planned',
  'working',
  'waiting',
  'needs_you',
  'done',
  'canceled'
] as const
export type BotItemStatus = (typeof BOT_ITEM_STATUSES)[number]

export const BOT_ITEM_OPEN_STATUSES: readonly BotItemStatus[] = [
  'planned',
  'working',
  'waiting',
  'needs_you'
]

/** What the owner's status pickers offer: Waiting only where the item's host has it. */
export function botItemPickerStatuses(waiting: boolean): readonly BotItemStatus[] {
  return waiting ? BOT_ITEM_STATUSES : BOT_ITEM_STATUSES.filter((status) => status !== 'waiting')
}

export function isOpenBotItemStatus(status: BotItemStatus): boolean {
  return BOT_ITEM_OPEN_STATUSES.includes(status)
}

/** Refused writes, by code: an item that isn't there, a closed item's fields, a field write from a bot
 *  that doesn't own it, a file a newer Knotport changed, and a snooze from a view the bot has since changed. */
export const BOT_ITEM_ERROR_CODES = [
  'not_found',
  'item_closed',
  'not_owner',
  'items_read_only',
  'items_unavailable',
  'item_changed',
  'item_has_open_work',
  /** A bot closing a deliverable item its owner has not accepted (see bot-item-acceptance.ts). */
  'owner_acceptance_required',
  // From hosts that recorded answers (v1.4.265); this host no longer refuses with it.
  'question_closed'
] as const
export type BotItemErrorCode = (typeof BOT_ITEM_ERROR_CODES)[number] | 'invalid_argument'

/** Item writes act as the calling bot chat, so the CLI sends its session and the host verifies it. */
export const BOT_ITEM_WRITE_METHOD_NAMES = [
  'bots.items.add',
  'bots.items.set',
  'bots.items.comment',
  'bots.items.deliver',
  'bots.items.done',
  'bots.items.cancel',
  'bots.items.link',
  'bots.items.reassign'
] as const

/** Item reads see only what the calling chat or worker may reach, so the CLI names its caller too. */
export const BOT_ITEM_READ_METHOD_NAMES = ['bots.items.list', 'bots.items.show'] as const

/** Longer text is refused, so details go in a file the item links. */
export const BOT_ITEM_LIMITS = {
  title: 200,
  description: 20_000,
  doneMeans: 2_000,
  text: 8_000,
  /** What a Waiting item waits on: one line. */
  wait: 200,
  /** A sanity bound, not a budget: a busy item gathers hundreds of workers. */
  links: 1_000,
  /** Items one write replaces (`--supersedes`). */
  supersedes: 20,
  listPage: 50,
  /** Also the most items one list read names by uid. */
  listPageMax: 100,
  eventsPage: 50
} as const

export const BOT_ITEM_LINK_KINDS = [
  'dispatch',
  'pr',
  'url',
  'file',
  'automation',
  'delegation',
  'ucp_negotiation',
  'ucp_order'
] as const
export type BotItemLinkKind = (typeof BOT_ITEM_LINK_KINDS)[number]

export type BotItemChatKind = 'home' | 'chat' | 'thread' | 'automation'

/** A worker's state as the item sees it: `unknown` when orchestration can't be read, `missing` when its
 *  records are gone; neither is evidence of success or failure. */
export type BotItemWorkerState =
  | 'working'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'unknown'
  | 'missing'

/** A linked worker that may still be working: running, or unreadable. */
export function isLiveBotItemWorker(state: BotItemWorkerState): boolean {
  return state === 'working' || state === 'unknown'
}

/** An item with a linked worker that may still be working: mobile's In progress glyph spins. */
export function isBotItemLive(item: Pick<BotItem, 'links'>): boolean {
  return item.links.some((link) => link.kind === 'dispatch' && isLiveBotItemWorker(link.state))
}

export type BotItemPullRequest =
  | {
      shown: true
      ref: string
      number: number
      url: string
      state: 'open' | 'draft' | 'merged' | 'closed'
      checks: string | null
      review: string | null
      /** The cache's title; absent from hosts before titles were passed. */
      title?: string | null
      /** When the host's PR cache read it: never passed off as live. */
      checkedAt: number | null
      /** The host's worktree the PR is read for (a local worker's), so a desktop showing it can
       *  re-read it once it is stale; absent for a PR linked on its own. */
      worktreeId?: string | null
    }
  /** Server-hosted work: no remote PR read yet. */
  | { shown: false; reason: 'server' }

export type BotItemIssue = { title: string; state: 'open' | 'closed' }

export type BotItemLinkView =
  | {
      kind: 'dispatch'
      ref: string
      /** The lineage's newest Dispatch, when a follow-up continued the linked one. */
      latest: string | null
      title: string | null
      state: BotItemWorkerState
      /** Only a verified worker start identifies the initiator. A manual link does not. */
      starterBotId?: string
      /** The worker's agent, when the host knows it. */
      agent?: string
      /** Its start failed before an agent ran, so there is no worker to open. Absent from older hosts. */
      neverStarted?: true
      host: string | null
      /** Activity read from orchestration's own records, never copied onto the item. */
      startedAt: number | null
      settledAt: number | null
      /** The report the worker ended with: its result. */
      report: { subject: string; body: string | null } | null
      /** Why it ended, as the chat's worker strip shows it. Absent from older hosts. */
      reason?: string | null
      pr: BotItemPullRequest | null
    }
  | { kind: 'pr'; ref: string; pr: BotItemPullRequest | null }
  /** `issue`: a GitHub issue link the host's issue cache has read. */
  | { kind: 'url'; ref: string; issue?: BotItemIssue }
  | { kind: 'file'; ref: string }
  /** Linked chat delegation or UCP negotiation/order ref for right-panel deduplication. */
  | { kind: 'delegation' | 'ucp_negotiation' | 'ucp_order'; ref: string }
  /** `automations create --item`: a wait or schedule that will wake the bot for it. `active`: it still
   *  exists and is on. */
  | ({
      kind: 'automation'
      ref: string
      name: string | null
      active: boolean
    } & AutomationWake)

/** One link per worker: a bot can link several steps of one follow-up chain, and each step reads as the
 *  chain's newest Dispatch, so all but the first are the same worker again. */
export function botItemLinksOnePerChain(links: readonly BotItemLinkView[]): BotItemLinkView[] {
  const chains = new Set<string>()
  return links.filter((link) => {
    if (link.kind !== 'dispatch') {
      return true
    }
    const chain = link.latest ?? link.ref
    if (chains.has(chain)) {
      return false
    }
    chains.add(chain)
    return true
  })
}

export type BotItemActor =
  | { kind: 'bot'; botId: string; chatId: string }
  /** The owner, or with `person` a teammate on a shared agent acting from their own panel as the owner
   *  does. Events from before teammates name no one: the owner's. */
  | { kind: 'owner'; device?: string; person?: BotChatPerson }
  | { kind: 'knotport'; why: string }

/** Who acts on an item: its owning bot or the human owner; never an ephemeral worker. */
export type BotItemAssignee =
  | { kind: 'bot'; botId: string; name: string | null }
  | { kind: 'owner' }
export function botItemAssignee(item: Pick<BotItem, 'owner' | 'assignee'>): BotItemAssignee {
  return item.assignee ?? { kind: 'bot', botId: item.owner.botId, name: item.owner.name }
}

export const BOT_ITEM_EVENT_KINDS = [
  'made',
  'edited',
  'status',
  'commented',
  'linked',
  'reassigned',
  'snoozed',
  'unsnoozed',
  /** A linked automation ended: ran on its event or deadline, expired, or was cancelled. */
  'wait_ended'
] as const
export type BotItemEventKind = (typeof BOT_ITEM_EVENT_KINDS)[number]

/** Files besides images on one comment, as `bot reply --file` takes. */
export const BOT_ITEM_COMMENT_FILE_MAX_COUNT = 10

/** An image on a comment: a committed chat attachment on the bot's host, named and sized there. */
export type BotItemCommentImage = { path: string; name: string; bytes: number }

/** A `commented` event's images, dropping any entry a newer or damaged record shaped otherwise. */
export function botItemCommentImages(data: Record<string, unknown>): BotItemCommentImage[] {
  return Array.isArray(data.images)
    ? data.images.flatMap((image: unknown) =>
        typeof image === 'object' &&
        image !== null &&
        'path' in image &&
        typeof image.path === 'string' &&
        'name' in image &&
        typeof image.name === 'string' &&
        'bytes' in image &&
        typeof image.bytes === 'number'
          ? [{ path: image.path, name: image.name, bytes: image.bytes }]
          : []
      )
    : []
}

/** A skill the owner picked in a comment, by the file on the bot's host its agent loads it from. */
export type BotItemCommentSkill = { name: string; path: string }

export function botItemCommentSkills(data: Record<string, unknown>): BotItemCommentSkill[] {
  return Array.isArray(data.skills)
    ? data.skills.flatMap((skill: unknown) =>
        typeof skill === 'object' &&
        skill !== null &&
        'name' in skill &&
        typeof skill.name === 'string' &&
        'path' in skill &&
        typeof skill.path === 'string'
          ? [{ name: skill.name, path: skill.path }]
          : []
      )
    : []
}

// Host-recorded display attribution only. It never grants the sender item access.
export type BotItemMailSender = { botId: string; name: string; fromWorker: boolean }

export type BotItemEvent = {
  /** The first event of this write. Older hosts omit this. */
  actionId?: string
  sender?: BotItemMailSender
  id: string
  kind: BotItemEventKind
  actor: BotItemActor
  data: Record<string, unknown>
  at: number
}

export type BotItem = {
  uid: string
  number: number
  owner: { botId: string; name: string | null }
  /** Who is assigned to act on this item: the owning bot (default) or the human owner. Absent from older hosts. */
  assignee?: BotItemAssignee
  title: string
  description: string | null
  doneMeans: string | null
  status: BotItemStatus
  /** `gone`: the host read its chats and this one's record is deleted, so its comments take no attachments.
   *  `startedIn`: originating shared conversation (`dm:<id>` / `group:<id>`) when recorded on the item's `made` event. */
  chat: { id: string; kind: BotItemChatKind; title: string | null; gone?: true; startedIn?: string }
  madeBy: { botId: string; name: string | null; chatId: string } | null
  /** The teammates it is for, on the owner's list; absent for the owner's own and from older hosts. */
  people?: BotChatPerson[]
  /** Needs you: the agent's comment asking the owner. `gist`: its body's first line; `decisions`: its
   *  question lines (`--ask`) and their quick replies (`--option`); `intent`: explicit owner action. */
  question: BotItemQuestionView | null
  /** The ask waiting on the owner, which can be older than `question` when a later question left it
   *  open, and can outlast the Needs you another ask's answer ended; the item's view reads back to it.
   *  Absent from older hosts and from lists. */
  waitingAsk?: string
  /** The owning bot still owes a decision about this revision. */
  review?: { kind: 'answer' | 'worker'; revision: string }
  /** In progress since the owner dismissed its question unanswered, with no status change after it. */
  dismissed?: true
  /** The bot closes this item itself once its work clears: the owner's word on the item, else the bot's
   *  delivery policy; on single-item views only. */
  autoClose?: true
  /** The bot declared it a lookup with nothing to hand over, and no worker, PR or attachment says
   *  otherwise; on single-item views only. */
  selfClosing?: true
  /** The delivery and acceptance ledger: every revision handed over, oldest first, with where the owner's
   *  answer left it; on single-item views from hosts with `bots.item-acceptance.v2`. */
  deliveries?: BotItemDeliveryRevision[]
  closeNote: string | null
  /** Waiting: what it waits on, and when that was set. `waitsOn`: its kind, when whoever set it said so;
   *  absent from the owner's own waits, older ones and older hosts. */
  wait: { text: string; at: number; waitsOn?: BotItemWaitsOn } | null
  links: BotItemLinkView[]
  version: number
  lastEventId: string
  /** The newest event anyone but the owner made: what the Items tab's unseen mark compares. */
  othersLastEventId: string
  /** Hidden from its group until then, keeping its status; past, it is back. Null: not snoozed. */
  snoozedUntil: number | null
  lastActivityAt: number
  createdAt: number
  updatedAt: number
  closedAt: number | null
  /** The owning bot is on the owner's latest comment: a turn it woke is queued or running.
   *  Absent from older hosts. */
  handling?: BotItemHandling
} & BotItemLineage

/** `eventId`: the owner's comment whose mail woke the bot; `since`: when it was stored. */
export type BotItemHandling = { since: number; eventId: string }

export const BOT_ITEM_STALE_DAY_CHOICES = [3, 5, 7, 14] as const
export const BOT_ITEM_DEFAULT_STALE_DAYS = 5
/** Planned items wait this many times longer before they are stale. */
export const BOT_ITEM_PLANNED_STALE_FACTOR = 3

const DAY_MS = 24 * 60 * 60_000

/** Snoozed is derived, never a status: an open item whose wake time hasn't come. */
export function isBotItemSnoozed(
  item: Pick<BotItem, 'status' | 'snoozedUntil'>,
  now: number
): boolean {
  return isOpenBotItemStatus(item.status) && item.snoozedUntil !== null && item.snoozedUntil > now
}

/** What the row's age, its order and the stale clock count from: its last activity, or the time it
 *  came back from a snooze when that is later. */
export function botItemActivityAt(
  item: Pick<BotItem, 'lastActivityAt' | 'snoozedUntil'>,
  now: number
): number {
  return item.snoozedUntil !== null && item.snoozedUntil <= now
    ? Math.max(item.lastActivityAt, item.snoozedUntil)
    : item.lastActivityAt
}

/**
 * Stale is derived, never a status: In progress or Waiting with no live linked worker,
 * untouched for the bot's stale days; Planned for three times that. `null` days: never. A snoozed item is not stale.
 */
export function isBotItemStale(
  item: Pick<BotItem, 'status' | 'lastActivityAt' | 'snoozedUntil' | 'links'>,
  staleDays: number | null,
  now: number
): boolean {
  if (staleDays === null || isBotItemSnoozed(item, now)) {
    return false
  }
  const idle = now - botItemActivityAt(item, now)
  switch (item.status) {
    case 'working':
    case 'waiting':
      return (
        idle >= staleDays * DAY_MS &&
        !item.links.some((link) => link.kind === 'dispatch' && isLiveBotItemWorker(link.state))
      )
    case 'planned':
      return idle >= staleDays * BOT_ITEM_PLANNED_STALE_FACTOR * DAY_MS
    case 'needs_you':
    case 'done':
    case 'canceled':
      return false
  }
}
