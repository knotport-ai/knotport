import type { LiveTextReaders } from '../../journal-ingress/structured-agent-session-event-sink'
import type { HostUsageLimitCut } from '../../recovery/structured-agent-session-usage-limit-chain'
import { readForkMarker } from '../history/agent-session-fork-marker'
import { StructuredAgentSessionJournalObservers } from '../../observations/structured-agent-session-journal-observers'
import type { StructuredAgentSessionConversations } from '../../host/structured-agent-session-conversations'
import { StructuredAgentSessionSavedStatus } from '../../observations/structured-agent-session-saved-status'
import { createStructuredAgentSessionHostRequestFailures } from '../../observations/structured-agent-session-host-request-failures'
import { createStructuredAgentSessionCommandReads } from '../../options/structured-agent-session-command-reads'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionStatusSummary } from '../../../../../shared/agent-session/agent-session-wire'
import { AgentSessionRefusalError } from '../../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { SqlAgentSessionJournal as AgentSessionJournal } from '../../../agent-session-journal/journal-sql-store'
import type { SubscriberFieldHooks } from './agent-session-subscriber-frame-fields'
import { AgentSessionSubscribers } from './structured-agent-session-subscribers'
import {
  structuredQueueSendGate,
  tryReadQueuePublication
} from '../../delivery/structured-agent-session-queued-publication'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../../host/structured-agent-session-host-types'
import { AGENT_SESSION_NOT_ATTACHED } from '../../operations/structured-agent-session-mutation-refusals'
import {
  StructuredAgentSessionSendSettlement,
  sendSettlementReading
} from '../../delivery/structured-agent-session-send-settlement'
import { readHostStructuredAgentSessionWork } from '../../observations/structured-agent-session-read-work'
import { createStructuredAgentSessionHostStatusFeed } from '../../observations/structured-agent-session-host-status-feed'
import { StructuredAgentSessionTurnCompletionFeed } from '../../observations/structured-agent-session-turn-completion-feed'

export abstract class StructuredAgentSessionPublicationFeeds {
  readonly subscribers: AgentSessionSubscribers
  readonly waitForSendSettlement: StructuredAgentSessionSendSettlement['wait']
  protected stopAtRestCommandUpdates: () => void = () => undefined
  protected readonly savedStatus
  protected readonly statusFeed
  protected readonly turnCompletionFeed
  readonly requestFailures
  protected readonly sendSettlement
  protected readonly commandReads = createStructuredAgentSessionCommandReads(() => this.deps())
  protected readonly journalObservers = new StructuredAgentSessionJournalObservers(
    (sessionId, error) =>
      this.deps().logger.warn('observing a journal publication failed', {
        scope: 'journal-delivery',
        sessionId,
        error
      })
  )

  constructor(
    protected readonly sessions: Map<string, StructuredAgentSessionHostSession>,
    now: () => number,
    protected readonly deps: () => StructuredAgentSessionHostDeps,
    /** Wake queue on every publish; only journal activity renews idle time, not generation end. */
    protected readonly queue: {
      onJournalActivity: (sessionId: string, activity?: boolean, inputChanged?: boolean) => void
    },
    onAgentStarted: (sessionId: string) => void,
    protected readonly onChildWorkChanged: (sessionId: string) => void,
    // Current clients interpret an absent opening roster as no tasks.
    readBackgroundTasks: NonNullable<SubscriberFieldHooks['readBackgroundTasks']>,
    starting?: (sessionId: string) => boolean,
    protected readonly publications?: Pick<
      StructuredAgentSessionConversations,
      'publish' | 'endPublications'
    >,
    readUsageLimitContinue?: (
      id: string,
      cut: HostUsageLimitCut | null
    ) => AgentSessionStatusSummary['usageLimitContinue'],
    readLiveText?: (id: string, readers?: LiveTextReaders) => readonly AgentJournalRenderItem[]
  ) {
    this.requestFailures = createStructuredAgentSessionHostRequestFailures(sessions, deps)
    this.savedStatus = new StructuredAgentSessionSavedStatus(deps)
    this.statusFeed = createStructuredAgentSessionHostStatusFeed({
      onPublished: this.savedStatus.observe,
      sessions,
      starting,
      now,
      currentWork: (sessionId, journal) => this.currentWork(sessionId, journal),
      deps,
      onAgentStarted,
      onChildWorkChanged,
      readUsageLimitContinue
    })
    this.turnCompletionFeed = new StructuredAgentSessionTurnCompletionFeed({
      sessions,
      now,
      readStatusState: async (sessionId, journal) =>
        (await this.journalProjection(sessionId, journal))?.state ?? null,
      readChildWork: (sessionId) => this.statusFeed.readChildWork(sessionId),
      readAsyncQuestionsSkippedThrough: (sessionId) =>
        this.deps().store.getRecord(sessionId)?.asyncQuestionsSkippedThrough
    })
    this.sendSettlement = new StructuredAgentSessionSendSettlement((sessionId) =>
      this.settlementReading(sessionId, this.requireJournal(sessionId))
    )
    this.waitForSendSettlement = this.sendSettlement.wait
    this.subscribers = new AgentSessionSubscribers({
      ...(readLiveText ? { readLiveText } : {}),
      readForkJournal: (id) => this.sessions.get(id)?.journal,
      readSessionJournal: (id) => this.sessions.get(id)?.journal,
      readForkMarker: (sessionId) => readForkMarker(this.deps().store, sessionId),
      readCommands: (sessionId, commandsOnRequest) =>
        this.readCommands(sessionId, commandsOnRequest),
      readQueuePublication: (sessionId, work, inLane) =>
        tryReadQueuePublication(
          sessions.get(sessionId)?.journal,
          structuredQueueSendGate(
            { store: this.deps().store, sessions, adapter: this.deps().adapter },
            sessionId,
            now,
            work
          ),
          inLane
        ),
      readBackgroundTasks,
      onJournalPublished: (sessionId, journal) => this.publishJournal(sessionId, journal),
      readCurrentWork: (sessionId, journal) => this.currentWork(sessionId, journal),
      readWorkFrame: (sessionId, journal, rows) =>
        this.statusFeed.journalProjection.workFrame(sessionId, journal, rows),
      onPromptSuggestionInterest: (sessionId, wanted) =>
        this.deps().adapter.promptSuggestionInterestChanged?.(sessionId, wanted)
    })
  }

  readCommands = (sessionId: string, commandsOnRequest = false) =>
    this.commandReads.read(sessionId, commandsOnRequest)

  publishJournal(
    sessionId: string,
    journal: AgentSessionJournal,
    activity = true,
    inputChanged = true
  ): void {
    this.statusFeed.publish(sessionId, journal, undefined, (projection) =>
      this.turnCompletionFeed.observeProjection(sessionId, projection)
    )
    this.sendSettlement.publish(sessionId, this.settlementReading(sessionId, journal))
    this.queue.onJournalActivity(sessionId, activity, inputChanged)
    this.journalObservers.publish(sessionId, journal)
  }

  protected journalProjection(sessionId: string, journal?: AgentSessionJournal) {
    const source = journal ?? this.sessions.get(sessionId)?.journal
    return source ? this.statusFeed.journalProjection(sessionId, source) : null
  }

  // Called inside queue admission too: misses must use direct readers, never admit/readInOrder.
  protected currentWork(sessionId: string, journal: AgentSessionJournal, signal?: AbortSignal) {
    return this.statusFeed.journalProjection.work(sessionId, journal, signal)
  }

  protected settlementReading(sessionId: string, journal: AgentSessionJournal) {
    const host = { store: this.deps().store, sessions: this.sessions }
    return sendSettlementReading(journal, (operation) =>
      readHostStructuredAgentSessionWork(host, sessionId, operation)
    )
  }

  private requireJournal(sessionId: string): AgentSessionJournal {
    const journal = this.sessions.get(sessionId)?.journal
    if (!journal) {
      throw new AgentSessionRefusalError(AGENT_SESSION_NOT_ATTACHED)
    }
    return journal
  }
}
