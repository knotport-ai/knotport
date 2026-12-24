// The runs this computer knows of in each chat, one record a run, and when each was last heard of.
// What a chat shows as live and as recently ended are two views of these records.
import type {
  ActiveAgentRunView,
  ConversationId,
  EndedAgentRunView
} from '../../../shared/conversations/chat-view'
import type { ActiveAgentRunListEntry } from '../../../shared/conversations/agent-run-wire'
import {
  agentRunEvidenceCounts,
  agentRunPhaseOf,
  isOlderRunVersion,
  type AgentRunEvidence,
  type AgentRunPhase
} from '../../../shared/conversations/agent-run-lifecycle'
import { AgentRunSilenceWatch } from './agent-run-silence-watch'
import { toListedRunView } from './agent-run-views'

const MAX_ENDED_RUNS_PER_CONVERSATION = 16
/** Far more runs than can change while one list is being read. */
const MAX_TRACKED_CHANGES = 500

type AgentRunRecord = {
  phase: AgentRunPhase
  /** The server's latest version of the run heard of; older servers count none. */
  version: number | undefined
} & ({ active: ActiveAgentRunView; ended: null } | { active: null; ended: EndedAgentRunView })

export class AgentRunBook {
  private readonly records = new Map<ConversationId, Map<string, AgentRunRecord>>()
  /** Runs this computer works on. */
  private readonly localRunIds = new Set<string>()
  /** Counts changes to what is known of runs, so a list read before a change cannot undo it. */
  private changes = 0
  private readonly changedAt = new Map<string, number>()
  private readonly silence = new AgentRunSilenceWatch((run) => this.settleSilentRun(run))

  constructor(private readonly onSettled: (conversationId: ConversationId) => void) {}

  get(conversationId: ConversationId, runId: string): ActiveAgentRunView | undefined {
    return this.records.get(conversationId)?.get(runId)?.active ?? undefined
  }

  /** The conversation's open runs, in the order they were first heard of. */
  activeIn(conversationId: ConversationId): ActiveAgentRunView[] {
    return [...(this.records.get(conversationId)?.values() ?? [])].flatMap(({ active }) =>
      active ? [active] : []
    )
  }

  /** The conversation's runs that ended lately, the last one last. */
  endedIn(conversationId: ConversationId): EndedAgentRunView[] {
    return [...(this.records.get(conversationId)?.values() ?? [])].flatMap(({ ended }) =>
      ended ? [ended] : []
    )
  }

  conversations(): ConversationId[] {
    return [...this.records.keys()]
  }

  conversationsWithActiveRuns(): ConversationId[] {
    return this.conversations().filter((id) => this.activeIn(id).length > 0)
  }

  changeMark(): number {
    return this.changes
  }

  markLocal(runId: string): void {
    this.localRunIds.add(runId)
  }

  isLocal(runId: string): boolean {
    return this.localRunIds.has(runId)
  }

  clear(): void {
    this.silence.clear()
    this.records.clear()
    this.localRunIds.clear()
    this.changedAt.clear()
  }

  /** Takes the server's list of the conversation's open runs as they stood at `askedAt`: one it leaves
   *  out has ended. What changed since then is newer than the list. Says whether anything changed. */
  replaceActiveRuns(
    conversationId: ConversationId,
    listed: readonly ActiveAgentRunListEntry[],
    askedAt: number
  ): boolean {
    const changedSince = (runId: string): boolean => (this.changedAt.get(runId) ?? 0) > askedAt
    const listedIds = new Set(listed.map((entry) => entry.run_id))
    const missing = this.activeIn(conversationId).filter(
      ({ runId }) => !listedIds.has(runId) && !changedSince(runId)
    )
    const fresh = listed.filter(({ run_id }) => !changedSince(run_id))
    for (const { runId, botId, triggerMessageId = null } of missing) {
      // How it ended is not known, so nothing is said of it; its reply still names it if one came.
      this.recordEndedRun(
        conversationId,
        { runId, botId, outcome: 'quiet', replyMessageId: null, triggerMessageId },
        'inferred_end'
      )
    }
    for (const entry of fresh) {
      const view = toListedRunView(entry, this.get(conversationId, entry.run_id))
      this.upsertRun(view, 'listed', entry.version)
    }
    return missing.length > 0 || fresh.length > 0
  }

  /** Records news of an open run. Null when the run is known to have ended, and the news is older. */
  upsertRun(
    run: ActiveAgentRunView,
    evidence: Extract<AgentRunEvidence, 'queued' | 'listed' | 'claimed' | 'progress'>,
    version?: number
  ): ConversationId | null {
    const bucket = this.records.get(run.conversationId) ?? new Map<string, AgentRunRecord>()
    const known = bucket.get(run.runId)
    if (
      isOlderRunVersion(known?.version, version) ||
      !agentRunEvidenceCounts(known?.phase ?? null, evidence)
    ) {
      return null
    }
    this.records.set(run.conversationId, bucket)
    if (known?.ended) {
      bucket.delete(run.runId)
    }
    bucket.set(run.runId, {
      phase: agentRunPhaseOf(run.state, run.stepLabel),
      version: version ?? known?.version,
      active: run,
      ended: null
    })
    this.noteChange(run.runId)
    this.silence.heard(run)
    return run.conversationId
  }

  /** Changes how an open run is shown without counting as news of it. */
  amendRun(run: ActiveAgentRunView): void {
    const bucket = this.records.get(run.conversationId)
    const known = bucket?.get(run.runId)
    if (bucket && known?.active) {
      bucket.set(run.runId, {
        phase: agentRunPhaseOf(run.state, run.stepLabel),
        version: known.version,
        active: run,
        ended: null
      })
    }
  }

  /** Forgets an open run without saying that it ended. */
  dropActiveRun(conversationId: ConversationId, runId: string): void {
    const bucket = this.records.get(conversationId)
    this.localRunIds.delete(runId)
    this.silence.stop(runId)
    if (bucket?.get(runId)?.active) {
      bucket.delete(runId)
    }
    if (bucket?.size === 0) {
      this.records.delete(conversationId)
    }
  }

  /** Records how a run ended. Null when that is already known. */
  recordEndedRun(
    conversationId: ConversationId,
    entry: EndedAgentRunView,
    evidence: Extract<AgentRunEvidence, 'ended' | 'inferred_end'> = 'ended',
    version?: number
  ): ConversationId | null {
    const bucket = this.records.get(conversationId) ?? new Map<string, AgentRunRecord>()
    const known = bucket.get(entry.runId)
    const previous = known?.ended
    // Sync may confirm the reply after the POST response was lost.
    if (
      isOlderRunVersion(known?.version, version) ||
      !agentRunEvidenceCounts(known?.phase ?? null, evidence) ||
      (previous?.replyMessageId && !entry.replyMessageId)
    ) {
      return null
    }
    this.records.set(conversationId, bucket)
    const ended: EndedAgentRunView = {
      ...entry,
      triggerMessageId:
        entry.triggerMessageId ??
        previous?.triggerMessageId ??
        known?.active?.triggerMessageId ??
        null,
      ...(previous?.replyPublishFailed &&
        entry.outcome === 'failed' && { replyPublishFailed: true })
    }
    bucket.delete(entry.runId)
    bucket.set(entry.runId, {
      phase: evidence === 'inferred_end' ? 'ended' : entry.outcome,
      version: version ?? known?.version,
      active: null,
      ended
    })
    this.localRunIds.delete(entry.runId)
    this.silence.stop(entry.runId)
    this.noteChange(entry.runId)
    this.forgetOldestEnded(conversationId, bucket)
    return conversationId
  }

  /** Its host may come back and claim it again, so it reads as offline until news of it arrives. */
  private settleSilentRun({ conversationId, runId }: ActiveAgentRunView): void {
    const run = this.get(conversationId, runId)
    if (run) {
      this.localRunIds.delete(runId)
      this.upsertRun(
        { ...run, state: 'offline', stepLabel: null, leaseExpiresAt: null },
        'progress'
      )
      this.onSettled(conversationId)
    }
  }

  private noteChange(runId: string): void {
    this.changes += 1
    this.changedAt.delete(runId)
    this.changedAt.set(runId, this.changes)
    if (this.changedAt.size > MAX_TRACKED_CHANGES) {
      const [oldest] = this.changedAt.keys()
      this.changedAt.delete(oldest!)
    }
  }

  private forgetOldestEnded(
    conversationId: ConversationId,
    bucket: Map<string, AgentRunRecord>
  ): void {
    const ended = this.endedIn(conversationId)
    for (const { runId } of ended.slice(0, -MAX_ENDED_RUNS_PER_CONVERSATION)) {
      bucket.delete(runId)
    }
  }
}
