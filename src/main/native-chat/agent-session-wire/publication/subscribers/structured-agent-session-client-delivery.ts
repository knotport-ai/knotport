import type { AgentSessionStatusSummary } from '../../../../../shared/agent-session/agent-session-wire'
import type { AgentChildWorkEvidence } from '../../../../../shared/agent-status/child-work/agent-status-child-work-evidence'
import type { AgentChildWorkView } from '../../../../../shared/agent-status/child-work/agent-status-child-work-view'
import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../../agent-session-journal/journal-sql-store'
import type { StructuredAgentSessionHostDeps } from '../../host/structured-agent-session-host-types'
import '../../operations/structured-agent-session-mutation-admission'
import { structuredAgentSessionConversationFence } from '../../host/structured-agent-session-provider-child'
import type { StructuredAgentSessionStatusFeed } from '../../observations/structured-agent-session-status-feed'
import type { StructuredAgentSessionStatusSubscriber as StatusSubscriber } from '../../observations/structured-agent-session-status-feed-deps'
import type { CapturedChildWorkStops } from '../../observations/structured-agent-session-status-ownership'
import type { StructuredAgentSessionChildWorkProducer } from '../../observations/structured-agent-session-subagent-rows'
import type { StructuredAgentSessionTurnCompletionSubscriber as TurnCompletionSubscriber } from '../../observations/structured-agent-session-turn-completion-feed'
import { StructuredAgentSessionPublicationFeeds } from './structured-agent-session-publication-feeds'

export class StructuredAgentSessionClientDelivery extends StructuredAgentSessionPublicationFeeds {
  watchAtRestCommands(adapter: StructuredAgentSessionHostDeps['adapter']): void {
    this.stopAtRestCommandUpdates =
      adapter.atRestCommands?.onChange((change) =>
        this.subscribers.republishCommands(
          change
            ? (sessionId) => {
                const record = this.deps().store.getRecord(sessionId)
                return record != null && change.retired(record)
              }
            : undefined
        )
      ) ?? (() => undefined)
  }

  readCommandsSettled = (sessionId: string, commandsOnRequest = false) =>
    this.commandReads.settled(sessionId, commandsOnRequest)

  readUsageLimitCut = async (id: string) =>
    (await this.journalProjection(id))?.usageLimitCut ?? null

  drainStatusWrites = (): Promise<void> => this.savedStatus.drain()

  drainChildWork = (sessionId?: string): Promise<void> => this.statusFeed.drainChildWork(sessionId)

  publishSavedStatusGroup = (
    visit: Parameters<StructuredAgentSessionStatusFeed['publishSavedGroup']>[0]
  ): void => this.statusFeed.publishSavedGroup(visit)

  publishStatus = (sessionId: string): void => {
    this.statusFeed.publish(sessionId)
  }

  publishConversationName = (sessionId: string): void =>
    this.statusFeed.publishConversationName(sessionId)

  publishRecordNotes = (sessionId: string): void => this.statusFeed.publishRecordNotes(sessionId)

  publishChildWork = (
    sessionId: string,
    evidence: AgentChildWorkEvidence[],
    producer?: StructuredAgentSessionChildWorkProducer
  ): void => {
    this.statusFeed.publishChildWork(sessionId, evidence, producer, (projection) =>
      this.turnCompletionFeed.observeProjection(sessionId, projection)
    )
    this.sessions.get(sessionId)?.workChanged?.()
  }

  readStopping = async (sessionId: string): Promise<boolean> => {
    const projection = await this.journalProjection(sessionId)
    return projection?.stopping === true && projection.state.summary.status === 'working'
  }

  readChildWork = (sessionId: string): AgentChildWorkView[] | undefined =>
    this.statusFeed.readChildWork(sessionId)

  readCommandDetail = (id: string, child: string) => this.statusFeed.readCommandDetail(id, child)

  childWorkOpen = (sessionId: string): boolean => this.statusFeed.childWorkOpen(sessionId)

  captureChildWorkStops = (id: string, handleIds: readonly string[]): CapturedChildWorkStops =>
    this.statusFeed.captureChildWorkStops(id, handleIds)

  childWorkIncomplete = (id: string): boolean => this.statusFeed.childWorkIncomplete(id)

  publishStatusAndSettlement = (sessionId: string): void => {
    this.publications?.publish(sessionId, 'operational')
    this.statusFeed.publish(sessionId)
    const journal = this.sessions.get(sessionId)?.journal
    if (journal) {
      this.sendSettlement.publish(sessionId, this.settlementReading(sessionId, journal))
      this.queue.onJournalActivity(sessionId, false)
    }
  }

  /** Publish generation-end evidence even without cleanup rows; wake queue without renewing idle time.
   * restate rebaselines readers after fence movement. */
  publishGenerationEnded = (
    sessionId: string,
    options: { restate?: boolean; settled?: boolean } = {}
  ): void => {
    const session = this.sessions.get(sessionId)
    if (!session) {
      return
    }
    try {
      this.requestFailures.generationEnded(sessionId, { settled: options.settled })
    } catch (error) {
      this.deps().logger.warn('observing a request death failed', {
        scope: 'request-outcomes',
        sessionId,
        error
      })
    }
    // Invalidate cached work before every reader re-derives.
    session.operationalRevision = (session.operationalRevision ?? 0) + 1
    const { journal } = session
    this.subscribers.contextUsage.clearIf(sessionId, options.settled)
    this.publications?.publish(sessionId, 'operational')
    if (options.restate) {
      const fence = structuredAgentSessionConversationFence(this.deps().store, sessionId)
      this.subscribers.snapshot(sessionId, journal, fence)
      return
    }
    this.subscribers.deliverFrames(sessionId, journal)
    this.publishJournal(sessionId, journal, false)
  }

  readCurrentWork = async (sessionId: string, options?: { signal?: AbortSignal }) => {
    const journal = this.sessions.get(sessionId)?.journal
    return journal ? this.currentWork(sessionId, journal, options?.signal) : null
  }

  publishRestored = (sessionId: string): void => {
    this.publications?.publish(sessionId, 'reset')
    this.statusFeed.publish(sessionId, undefined, { replay: true }, (projection) =>
      this.turnCompletionFeed.observeProjection(sessionId, projection, { historical: true })
    )
  }

  /** Observe every journal publication, including row-free wakes, without opening a client stream.
   *  `seed` reads the journal as it is now, so an observer comparing publications has a baseline. */
  observeJournalPublications = (
    sessionId: string,
    observer: (journal: AgentSessionJournal) => void,
    seed?: (journal: AgentSessionJournal | undefined) => void
  ): (() => void) => {
    const unsubscribe = this.journalObservers.add(sessionId, observer)
    seed?.(this.sessions.get(sessionId)?.journal)
    return unsubscribe
  }

  subscribeStatus = (subscriber: StatusSubscriber) => this.statusFeed.subscribe(subscriber)
  forgetStatus = (sessionId: string): void => this.statusFeed.forget(sessionId)
  removeStatus: StructuredAgentSessionStatusFeed['remove'] = (sessions) => (
    this.subscribers.contextUsage.clearMany(sessions),
    this.statusFeed.remove(sessions)
  )

  readStatusSummary = (sessionId: string): AgentSessionStatusSummary | undefined =>
    this.statusFeed.readPublished(sessionId)

  /** A live chat's current work as of its last status publish; sync, for bot readers. */
  readPublishedWork = (sessionId: string) => this.statusFeed.readPublishedWork(sessionId)

  subscribeTurnCompletions = (subscriber: TurnCompletionSubscriber): (() => void) =>
    this.turnCompletionFeed.subscribe(subscriber)

  /** Closing handles retains session-list rows; agent-status retains them only while tabs need them. */
  closeSession(sessionId: string, options: { listed: boolean }): void {
    this.subscribers.contextUsage.publish(sessionId, null)
    this.publications?.publish(sessionId, 'detach')
    this.requestFailures.forget(sessionId)
    this.sendSettlement.closeSession(sessionId)
    this.statusFeed[options.listed ? 'revokeLive' : 'close'](sessionId)
    // Reopen rebaselines instead of reannouncing the prior turn.
    this.turnCompletionFeed.forget(sessionId)
    // Readers outlive the conversation: re-derive what they may open now, before the journal
    // closes or anything awaits.
    this.onChildWorkChanged(sessionId)
  }

  async closeAll(): Promise<void> {
    this.publications?.endPublications()
    await this.drainChildWork()
    await this.drainStatusWrites()
    this.requestFailures.clear()
    this.stopAtRestCommandUpdates()
    this.sendSettlement.closeAll()
    this.journalObservers.clear()
  }
}
