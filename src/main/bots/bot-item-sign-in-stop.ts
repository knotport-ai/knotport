// An In progress item whose every live worker stopped because its agent is signed out goes to Needs you: only
// the owner can sign in. It goes back to In progress once a stopped worker runs again. Driven by the chat
// host's status feed, as usage-limit waits are (bot-item-usage-limit-wait.ts); those wait quietly instead.
import type {
  AgentSessionStatusEvent,
  AgentSessionStatusSummary
} from '../../shared/agent-session/agent-session-wire'
import { isLiveBotItemWorker } from '../../shared/bots/bot-items'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { signInAsk } from './bot-item-host-asks'
import type { BotItemLinkJoin } from './bot-items-link-join'
import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemRecord } from './bot-items-schema'

export type BotItemSignInStore = Pick<
  BotItemsRemote,
  'workingDispatchItemUids' | 'viewRows' | 'get' | 'set'
>

export type BotItemSignInDeps = {
  /** The profile's items store, only once it has a file. */
  store: () => BotItemSignInStore | null
  join: Pick<BotItemLinkJoin, 'readLinkedWorkers' | 'linkView'>
  /** A worker's (its newest Dispatch's) chat session root; null for one with no chat. */
  sessionOf: (dispatchId: string) => string | null
  /** A chat session's lineage root, which `sessionOf` answers in. */
  root: (sessionId: string) => string
  /** Items Knotport moved. */
  changed: (items: readonly BotItemRecord[]) => void
}

/** `saved`: read from a snapshot, so it may be from before the item last changed. */
type SignInStop = { agent: string; at: number; saved: boolean }
/** Knotport's question on an item, and the stops it was asked for. */
type Asked = { question: number | null; stops: ReadonlyMap<string, SignInStop> }

const signedOut = (summary: AgentSessionStatusSummary): boolean =>
  summary.turnOutcome === 'failure' && summary.turnFailureKind === 'notSignedIn'

export class BotItemSignInStops {
  /** Each lineage's newest session, which speaks for it. */
  private readonly newest = new Map<string, { sessionId: string; updatedAt: number }>()
  private readonly stops = new Map<string, SignInStop>()
  private readonly asked = new Map<string, Asked>()
  private running: Promise<void> | null = null
  private again = false
  private unwatch: (() => void) | null = null

  constructor(private readonly deps: BotItemSignInDeps) {}

  /** Follows the chat host's status feed, the host it is now and any it becomes. */
  start(): void {
    if (this.unwatch) {
      return
    }
    let unsubscribe: (() => void) | undefined
    const boot = (): void => {
      unsubscribe?.()
      unsubscribe = getStructuredAgentSessionHost()?.subscribeStatus({
        id: 'bot-item-sign-in-stops',
        emit: (event) => this.saw(event)
      })
    }
    const stopHost = onStructuredAgentSessionHostChanged(boot)
    boot()
    this.unwatch = () => {
      stopHost()
      unsubscribe?.()
    }
  }

  stop(): void {
    this.unwatch?.()
    this.unwatch = null
    this.newest.clear()
    this.stops.clear()
    this.asked.clear()
  }

  saw(event: AgentSessionStatusEvent): void {
    let changed = false
    if (event.type === 'snapshot') {
      this.newest.clear()
      const before = new Map(this.stops)
      this.stops.clear()
      event.sessions.forEach((session) => this.read(session, true, before))
      changed = this.stops.size > 0 || before.size > 0
    } else if (event.type === 'status') {
      changed = this.read(event.session, false, this.stops)
    } else if (event.type === 'removed') {
      for (const sessionId of event.sessionIds) {
        const root = this.deps.root(sessionId)
        if (this.newest.get(root)?.sessionId === sessionId) {
          this.newest.delete(root)
          changed = this.stops.delete(root) || changed
        }
      }
    }
    if (changed) {
      this.run()
    }
  }

  /** A worker or an item changed: another worker finishing can leave only signed-out ones. */
  recheck(): void {
    if (this.stops.size > 0) {
      this.run()
    }
  }

  /** Settles once the passes started so far are done. */
  async settled(): Promise<void> {
    await this.running
  }

  /** Whether the session's lineage became signed out, or stopped being so. */
  private read(
    session: AgentSessionStatusSummary,
    saved: boolean,
    known: ReadonlyMap<string, SignInStop>
  ): boolean {
    const root = this.deps.root(session.sessionId)
    const newest = this.newest.get(root)
    if (newest && newest.sessionId !== session.sessionId && newest.updatedAt > session.updatedAt) {
      return false
    }
    this.newest.set(root, { sessionId: session.sessionId, updatedAt: session.updatedAt })
    if (!signedOut(session)) {
      return this.stops.delete(root)
    }
    const at = session.statusStartedAt ?? session.updatedAt
    const before = known.get(root)
    // The same stop again: keep it, so its item is not asked about twice.
    if (before && (before.at === at || session.statusStartedAt === undefined)) {
      this.stops.set(root, before)
      return false
    }
    this.stops.set(root, { agent: session.agent, at, saved })
    return true
  }

  private run(): void {
    this.again = true
    this.running ??= (async () => {
      while (this.again) {
        this.again = false
        const store = this.deps.store()
        if (!store) {
          return
        }
        await this.pass(store).catch((error: unknown) => {
          console.warn('[bots] items: sign-in stop failed', error)
        })
      }
    })().finally(() => {
      this.running = null
    })
  }

  private async pass(store: BotItemSignInStore): Promise<void> {
    const moved: BotItemRecord[] = []
    try {
      await this.resumeSignedIn(store, moved)
      if (this.stops.size > 0) {
        await this.askSignedOut(store, moved)
      }
    } finally {
      if (moved.length > 0) {
        this.deps.changed(moved)
      }
    }
  }

  /** A worker Knotport asked about runs again: its question is withdrawn, unless the item moved on. */
  private async resumeSignedIn(store: BotItemSignInStore, moved: BotItemRecord[]): Promise<void> {
    for (const [uid, { question, stops }] of this.asked) {
      if ([...stops.keys()].every((root) => this.stops.has(root))) {
        continue
      }
      this.asked.delete(uid)
      const item = await store.get(uid)
      if (item?.status === 'needs_you' && question !== null && item.questionEvent === question) {
        await store.set(
          uid,
          {
            expectedVersion: item.version,
            status: 'working',
            comment: 'Withdrawn: the agent is running again.'
          },
          { kind: 'bot', botId: item.ownerBotId, chatId: item.chatId }
        )
        moved.push(item)
      }
    }
  }

  private async askSignedOut(store: BotItemSignInStore, moved: BotItemRecord[]): Promise<void> {
    const uids = await store.workingDispatchItemUids()
    if (uids.length === 0) {
      return
    }
    const { items, links } = await store.viewRows(uids)
    const dispatches = (uid: string) =>
      (links[uid] ?? []).filter((link) => link.kind === 'dispatch')
    const refs = [...new Set(items.flatMap((item) => dispatches(item.uid).map((link) => link.ref)))]
    const workers = await this.deps.join.readLinkedWorkers(refs, { pullRequests: false })
    for (const item of items) {
      const live = dispatches(item.uid).flatMap((link) => {
        const read = workers.get(link.ref)
        const view = this.deps.join.linkView(link, read)
        return view.kind === 'dispatch' && isLiveBotItemWorker(view.state)
          ? [this.deps.sessionOf(read?.worker?.dispatchId ?? link.ref)]
          : []
      })
      const stops = this.stopsToAsk(item, live)
      if (!stops) {
        continue
      }
      await store.set(
        item.uid,
        {
          expectedVersion: item.version,
          status: 'needs_you',
          ask: signInAsk([...stops.values()][0]!.agent)
        },
        { kind: 'bot', botId: item.ownerBotId, chatId: item.chatId }
      )
      const question = (await store.get(item.uid))?.questionEvent ?? null
      this.asked.set(item.uid, { question, stops })
      moved.push(item)
    }
  }

  /** The stops that block the item, when every live worker has one and they were not asked about yet. */
  private stopsToAsk(
    item: BotItemRecord,
    live: readonly (string | null)[]
  ): Map<string, SignInStop> | null {
    const stops = new Map<string, SignInStop>()
    for (const root of live) {
      const stop = root === null ? undefined : this.stops.get(root)
      if (root === null || !stop) {
        return null
      }
      stops.set(root, stop)
    }
    const before = this.asked.get(item.uid)?.stops
    const fresh = [...stops].some(
      ([root, stop]) =>
        before?.get(root) !== stop && !(stop.saved && item.lastActivityAt >= stop.at)
    )
    return item.status === 'working' && fresh ? stops : null
  }
}
