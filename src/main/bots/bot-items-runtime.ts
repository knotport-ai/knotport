// Bot items as this host serves them: per-profile store, wire views and linked workers; startup sends any owed mail.
import type { Bot } from '../../shared/bot-types'
import { sanitizeChatDisplayTitle } from '../../shared/agent-status/presentation/internal-turn-xml'
import type { BotItem, BotItemEvent } from '../../shared/bots/bot-items'
import {
  botItemsChangeScope,
  type BotChangeScope,
  type BotNeedsYouCounts
} from '../../shared/bots/bot-change-scope'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { retainedItemAttachmentUploads } from './bot-item-attachment-retention'
import { botItemViewsFromRows, type BotItemViewDeps } from './bot-item-views'
import { BotItemWorkerLinks } from './bot-item-worker-links'
import { trackDispatchLinks, type TrackedBotItems } from './bot-item-dispatch-link-refs'
import { dispatchStarter, dispatchStarterBotId } from './bot-item-dispatch-facts'
import { botItemsFileExists, botItemsStoreFile } from './bot-items-input'
import {
  BotItemLinkJoin,
  type BotItemAutomations,
  type BotItemGitHubCache
} from './bot-items-link-join'
import {
  readBotNeedsYouCounts,
  type BotItemsRemote,
  type BotNeedsYouCountOptions
} from './bot-items-ops'
import type { ItemWaitEnded } from '../../shared/automations/item-wait-events'
import { eventViewOf } from './bot-items-rows'
import type { BotItemMail, BotItemRecord, BotItemSource } from './bot-items-schema'
import type { BotWorkRuntime } from './bot-work-runtime'
import type { BotsDbWorkerClient } from './db-worker/bots-db-worker-client'
import { BotItemUsageLimitWaits } from './bot-item-usage-limit-wait'
import { BotItemOwnerWatch, sendOwedBotItemMailOnce } from './bot-item-owed-mail'
import { BotItemWriteRevisions } from './bot-item-write-revisions'
import { BotItemsPeopleHost } from './bot-items-people-scope'

export type BotItemsHostDeps = {
  workRuntime: BotWorkRuntime
  /** The bots DB worker the store's SQL runs in. */
  db: Pick<BotsDbWorkerClient, 'items' | 'dispose'>
  bots: () => readonly Bot[]
  /** The host's GitHub PR and issue caches: the desktop's, read on use, never a GitHub call. */
  githubCache: BotItemGitHubCache
  automations: BotItemAutomations
  chatTitle: (chatId: string) => string | null
  /** False only when the chat records were read and this chat's is gone; unread is not gone. */
  chatExists: (chatId: string) => boolean
  /** A chat's lineage root: the id `bot chats` lists, which a /clear keeps. */
  chatRoot: (sessionId: string) => string
  /** Connector threads' chats, by the session each link names. */
  threadChats: () => readonly { sessionId: string; title: string | null }[]
  /** Automation runs' chats. */
  automationRunChats: () => readonly string[]
  notify: (scope: BotChangeScope) => void
  /** Stores a write's mail for its items' chat; true once nothing is owed. */
  sendMail: (mail: BotItemMail) => Promise<boolean>
}

function isHomeChat(
  bot: Pick<Bot, 'chatSessionId'> | undefined,
  chatId: string,
  root: (id: string) => string
): boolean {
  const home = bot?.chatSessionId
  return home ? root(home) === chatId : false
}

export class BotItemsHost {
  private activityRevision = 0
  get workRevision(): number {
    return this.activityRevision
  }

  private readonly stores = new Map<string, TrackedBotItems>()
  readonly itemWrites = new BotItemWriteRevisions()
  readonly join: BotItemLinkJoin
  private readonly workerLinks: BotItemWorkerLinks
  private mailing: Promise<void> | null = null
  private readonly usageLimitWaits: BotItemUsageLimitWaits
  private mailAgain = false
  readonly ownerWatch = new BotItemOwnerWatch()
  readonly people: BotItemsPeopleHost

  constructor(private readonly deps: BotItemsHostDeps) {
    this.people = new BotItemsPeopleHost(deps.db)
    this.join = new BotItemLinkJoin(deps.workRuntime, deps.githubCache, deps.automations)
    const db = () => deps.workRuntime.getOrchestrationDb()
    this.workerLinks = new BotItemWorkerLinks({
      store: () => this.openedTracked(),
      db,
      starter: (dispatchId) => dispatchStarter(db(), dispatchId, deps.chatRoot),
      starterBotId: (dispatchId) => dispatchStarterBotId(db(), dispatchId, deps.bots()),
      linksOf: async (item) => (await this.views([item]))[0]?.links,
      sendOwedMail: () => this.sendOwedMail(),
      changed: (store, uids) => this.changedItems(store, uids),
      warn
    })
    this.usageLimitWaits = new BotItemUsageLimitWaits({
      store: () => this.openedStore(),
      join: this.join,
      sessionOf: (dispatchId) => {
        const session = db()?.getDispatchContextById(dispatchId)?.assignee_knotport_session_id
        return session ? deps.chatRoot(session) : null
      },
      root: deps.chatRoot,
      changed: (items) => this.notifyChanged(items)
    })
  }

  /** Per profile: a profile switch reads that profile's items. */
  store(startUsageLimitWaits = true): BotItemsRemote {
    const path = botItemsStoreFile(getProfileUserDataPath())
    let store = this.stores.get(path)
    if (!store) {
      store = trackDispatchLinks((around) => this.deps.db.items(path, around), this.itemWrites)
      this.stores.set(path, store)
    }
    if (startUsageLimitWaits) {
      // With items to move: workers stopping on a usage limit move theirs to Waiting.
      this.usageLimitWaits.start()
    }
    return store.remote
  }

  /** The store only when this profile already has an items file: nothing links work before one. */
  openedStore(): BotItemsRemote | null {
    return this.openedTracked()?.remote ?? null
  }

  private openedTracked(): TrackedBotItems | null {
    return this.stores.get(botItemsStoreFile(getProfileUserDataPath())) ?? null
  }

  async owedCommentAttachmentUploads(
    stateDirectory: string,
    root: string
  ): Promise<ReadonlySet<string> | null> {
    const path = botItemsStoreFile(stateDirectory)
    return retainedItemAttachmentUploads({
      path,
      root,
      tracked: () => this.stores.get(path),
      current: () => stateDirectory === getProfileUserDataPath(),
      open: () => this.store(false),
      warn
    })
  }

  /** Once the runtime has its bot hooks: an existing items file sends what a crash left owed and
   *  catches up worker and PR evidence, scheduler or not. */
  startRecovery(): void {
    void this.recover().catch(warn)
  }

  private async recover(): Promise<void> {
    const store = await this.existingStore()
    if (store) {
      await this.sendOwedMail()
      const uids = await store.workingDispatchItemUids()
      for (let index = 0; index < uids.length; index += 64) {
        if (this.openedStore() !== store) {
          break
        }
        await this.changedItems(store, uids.slice(index, index + 64))
      }
    }
  }

  /** This profile's store, opened only when its items file exists. */
  async existingStore(startUsageLimitWaits = true): Promise<BotItemsRemote | null> {
    const path = botItemsStoreFile(getProfileUserDataPath())
    if (!this.stores.has(path) && !(await botItemsFileExists(path))) {
      return null
    }
    return this.store(startUsageLimitWaits)
  }

  /** Leaves the bots DB worker client alone: the runtime owns it, shared with the work record. */
  dispose(): void {
    this.itemWrites.closed()
    this.usageLimitWaits.stop()
    this.stores.clear()
    this.ownerWatch.clear()
    this.people.ownerWatch.clear()
  }

  /** Where a chat came from: the bot's Home Chat, a connector thread, an automation run, a side chat. */
  chatSource(
    bot: Pick<Bot, 'chatSessionId'>,
    chatId: string,
    root: (id: string) => string,
    title: string | null
  ): BotItemSource {
    if (isHomeChat(bot, chatId, root)) {
      return { kind: 'home', title: 'Home Chat' }
    }
    const thread = this.deps.threadChats().find((entry) => root(entry.sessionId) === chatId)
    if (thread) {
      return { kind: 'thread', title: thread.title || title }
    }
    if (this.deps.automationRunChats().some((sessionId) => root(sessionId) === chatId)) {
      return { kind: 'automation', title }
    }
    return { kind: 'chat', title }
  }

  chatRootOf(sessionId: string): string {
    return this.deps.chatRoot(sessionId)
  }

  chatTitleOf(chatId: string): string | null {
    return sanitizeChatDisplayTitle(this.deps.chatTitle(chatId))
  }

  /** The chat that owns an item, as the item view shows it. */
  owningChat(
    { chatId: id, ownerBotId, source }: Pick<BotItemRecord, 'chatId' | 'ownerBotId' | 'source'>,
    startedIn?: string
  ): BotItem['chat'] {
    const gone = this.deps.chatExists(id) ? {} : { gone: true as const }
    const { kind, title } = this.currentSource(ownerBotId, id, source)
    const cleanChatTitle = sanitizeChatDisplayTitle(this.deps.chatTitle(id))
    const cleanSourceTitle = sanitizeChatDisplayTitle(title)
    const fallbackTitle = startedIn?.startsWith('dm:')
      ? 'Direct message'
      : startedIn?.startsWith('group:')
        ? 'Group chat'
        : null
    return {
      id,
      kind,
      title: cleanChatTitle ?? cleanSourceTitle ?? fallbackTitle,
      ...(startedIn ? { startedIn } : {}),
      ...gone
    }
  }

  /** `bot new-chat` leaves items made in the old Home Chat recording `home`; that chat is a plain
   *  chat now, so it goes by its own title, not "Home Chat". */
  private currentSource(ownerBotId: string, chatId: string, source: BotItemSource): BotItemSource {
    if (source.kind !== 'home') {
      return source
    }
    const owner = this.deps.bots().find((bot) => bot.id === ownerBotId)
    return isHomeChat(owner, chatId, this.deps.chatRoot) ? source : { kind: 'chat', title: null }
  }

  /** These items changed: their bots' lists re-read just them, and one that is now In progress with
   *  a worker already stopped on its usage limit waits. */
  changed(items: readonly Pick<BotItemRecord, 'uid' | 'ownerBotId'>[]): void {
    this.notifyChanged(items)
    if (items.length > 0) {
      this.usageLimitWaits.recheck()
      this.ownerWatch.notify(items)
    }
  }

  private notifyChanged(items: readonly Pick<BotItemRecord, 'uid' | 'ownerBotId'>[]): void {
    this.activityRevision++
    const scope = botItemsChangeScope(items)
    if (scope) {
      this.deps.notify(scope)
    }
  }

  /** A linked automation ended: each item linking it records how. Never fails what ended it; with no
   *  items file yet, nothing links it. */
  async waitEnded(ended: ItemWaitEnded): Promise<void> {
    try {
      const items = await (await this.existingStore())?.waitEnded(ended)
      if (items?.length) {
        this.changed(items)
      }
    } catch (error) {
      warn(error)
    }
  }

  /** The scheduler's minute: a usage-limit stop whose time passed unannounced ends. */
  usageLimitTick(now: number): void {
    this.usageLimitWaits.tick(now)
  }

  /** Mail every change still owed. One pass at a time; a call during one makes it run again,
   *  so a change written meanwhile is not left owed. */
  async sendOwedMail(): Promise<void> {
    const store = this.openedStore()
    if (!store) {
      return
    }
    this.mailAgain = true
    this.mailing ??= (async () => {
      while (this.mailAgain) {
        this.mailAgain = false
        await sendOwedBotItemMailOnce(store, this.deps.sendMail, warn)
      }
    })().finally(() => {
      this.mailing = null
    })
    return this.mailing
  }

  /** Visible Needs you items for the owner or for a teammate on their shared bot. */
  async needsYouCounts(
    now: number,
    options: BotNeedsYouCountOptions = {}
  ): Promise<BotNeedsYouCounts | null> {
    const bots = this.deps.bots()
    const read = (store: BotItemsRemote | null) => readBotNeedsYouCounts(store, bots, now, options)
    return bots.length ? this.existingStore().then(read).catch(warn) : read(null)
  }

  /** Items as the wire shows them, links joined in one batch; `summary` leaves out the long texts a
   *  list doesn't show. */
  async views(
    items: readonly BotItemRecord[],
    summary = false,
    /** Each Needs you item's waiting ask too: for the item's own view. */
    withWaitingAsks = false,
    /** Whose unseen marks `othersLastEventId` carries (`botItemAuthorViewer`): the owner's by default. */
    viewer?: string,
    store?: BotItemsRemote
  ): Promise<BotItem[]> {
    if (items.length === 0) {
      return []
    }
    const rows = await (store ?? this.store()).viewRows(
      items.map((item) => item.uid),
      withWaitingAsks,
      viewer
    )
    return botItemViewsFromRows(this.viewDeps(), items, rows, summary)
  }

  async showView(
    item: BotItemRecord,
    afterId: number,
    limit: number
  ): Promise<{ item: BotItem; events: BotItemEvent[] }> {
    const { rows, events } = await this.store().showRows(item.uid, afterId, limit)
    const [view] = await botItemViewsFromRows(this.viewDeps(), [item], rows, false)
    return { item: view!, events: events.map(eventViewOf) }
  }

  private viewDeps(): BotItemViewDeps {
    return {
      join: this.join,
      bots: () => this.deps.bots(),
      owningChat: (item, startedIn) => this.owningChat(item, startedIn)
    }
  }

  /** A write to any Dispatch's rows (the database's notice), or a paired server's verdict on one. */
  workersWritten(dispatchIds: readonly string[] = [], deleted = false): void {
    this.join.workersWritten(dispatchIds, deleted)
  }

  /** A Dispatch row changed: a start for an item is linked, and linked items re-read. */
  dispatchChanged(dispatchId: string | null): void {
    if (dispatchId !== null) {
      this.workerLinks.dispatchChanged(dispatchId)
      // A worker that finished can leave only stopped ones on its item.
      this.usageLimitWaits.recheck()
    }
  }

  private async changedItems(store: BotItemsRemote, uids: readonly string[]): Promise<void> {
    if (uids.length > 0) {
      const rows = await store.viewRows([...new Set(uids)])
      const links = rows.items
        .filter((item) => item.status === 'working')
        .flatMap((item) => rows.links[item.uid] ?? [])
        .filter((link) => link.kind === 'dispatch')
      if (links.length) {
        try {
          const workers = await this.join.readLinkedWorkers(
            links.map((link) => link.ref),
            {
              pullRequests: false,
              includeReports: false
            }
          )
          const reviews = links.flatMap((link) => {
            const view = this.join.linkView(link, workers.get(link.ref))
            if (
              view.kind !== 'dispatch' ||
              view.settledAt === null ||
              !['completed', 'failed', 'stopped'].includes(view.state)
            ) {
              return []
            }
            return [
              {
                uid: link.itemUid,
                ref: link.ref,
                dispatch: view.latest ?? view.ref,
                at: view.settledAt
              }
            ]
          })
          if (reviews.length) {
            await store.recordWorkerReviews(reviews)
          }
        } catch (error) {
          warn(error)
        }
      }
      this.changed(rows.items)
    }
  }
}

/** Null so a failed read can `.catch(warn)` to "unknown". */
export function warn(error: unknown): null {
  console.warn('[bots] items', error)
  return null
}
