// The runs this computer knows of in each chat, live and recently ended, and when each was last heard of.
import type {
  ActiveAgentRunView,
  ConversationId,
  EndedAgentRunView
} from '../../../shared/conversations/chat-view'
import type { ActiveAgentRunListEntry } from '../../../shared/conversations/agent-run-wire'
import { AgentRunSilenceWatch } from './agent-run-silence-watch'
import { toListedRunView } from './agent-run-views'

const MAX_ENDED_RUNS_PER_CONVERSATION = 16
/** Far more runs than can change while one list is being read. */
const MAX_TRACKED_CHANGES = 500

export class AgentRunBook {
  readonly activeRuns = new Map<ConversationId, Map<string, ActiveAgentRunView>>()
  readonly endedRuns = new Map<ConversationId, Map<string, EndedAgentRunView>>()
  /** Runs this computer works on. */
  readonly localRunIds = new Set<string>()
  /** Counts changes to what is known of runs, so a list read before a change cannot undo it. */
  private changes = 0
  private readonly changedAt = new Map<string, number>()
  private readonly silence = new AgentRunSilenceWatch((run) => this.settleSilentRun(run))

  constructor(private readonly onSettled: (conversationId: ConversationId) => void) {}

  get(conversationId: ConversationId, runId: string): ActiveAgentRunView | undefined {
    return this.activeRuns.get(conversationId)?.get(runId)
  }

  changeMark(): number {
    return this.changes
  }

  clear(): void {
    this.silence.clear()
    this.activeRuns.clear()
    this.endedRuns.clear()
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
    const bucket = this.activeRuns.get(conversationId)
    const listedIds = new Set(listed.map((entry) => entry.run_id))
    const missing = [...(bucket?.values() ?? [])].filter(
      ({ runId }) => !listedIds.has(runId) && !changedSince(runId)
    )
    const fresh = listed.filter(({ run_id }) => !changedSince(run_id))
    for (const { runId, botId, triggerMessageId = null } of missing) {
      if (this.endedRuns.get(conversationId)?.has(runId)) {
        this.removeRun(conversationId, runId)
      } else {
        // How it ended is not known, so nothing is said of it; its reply still names it if one came.
        this.recordEndedRun(conversationId, {
          runId,
          botId,
          outcome: 'quiet',
          replyMessageId: null,
          triggerMessageId
        })
      }
    }
    for (const entry of fresh) {
      // The same run may have been queued again after it ended.
      this.endedRuns.get(conversationId)?.delete(entry.run_id)
      this.upsertRun(toListedRunView(entry, bucket?.get(entry.run_id)))
    }
    return missing.length > 0 || fresh.length > 0
  }

  upsertRun(run: ActiveAgentRunView): ConversationId {
    const bucket = this.activeRuns.get(run.conversationId) ?? new Map<string, ActiveAgentRunView>()
    this.activeRuns.set(run.conversationId, bucket)
    bucket.set(run.runId, run)
    this.noteChange(run.runId)
    this.silence.heard(run)
    return run.conversationId
  }

  /** Its host may come back and claim it again, so it reads as offline until news of it arrives. */
  private settleSilentRun({ conversationId, runId }: ActiveAgentRunView): void {
    const run = this.activeRuns.get(conversationId)?.get(runId)
    if (!run) {
      return
    }
    this.localRunIds.delete(runId)
    if (this.endedRuns.get(conversationId)?.has(runId)) {
      // A late heartbeat answer put back a run that had already ended.
      this.removeRun(conversationId, runId)
    } else {
      this.upsertRun({ ...run, state: 'offline', stepLabel: null, leaseExpiresAt: null })
    }
    this.onSettled(conversationId)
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

  private removeRun(conversationId: ConversationId, runId: string): ConversationId | null {
    this.localRunIds.delete(runId)
    this.silence.stop(runId)
    const bucket = this.activeRuns.get(conversationId)
    if (!bucket || !bucket.delete(runId)) {
      return null
    }
    if (bucket.size === 0) {
      this.activeRuns.delete(conversationId)
    }
    return conversationId
  }

  recordEndedRun(conversationId: ConversationId, entry: EndedAgentRunView): ConversationId | null {
    const bucket = this.endedRuns.get(conversationId) ?? new Map<string, EndedAgentRunView>()
    this.endedRuns.set(conversationId, bucket)
    const previous = bucket.get(entry.runId)
    // Sync may confirm the reply after the POST response was lost.
    if (previous?.replyMessageId && !entry.replyMessageId) {
      return this.removeRun(conversationId, entry.runId)
    }
    if (previous?.triggerMessageId && !entry.triggerMessageId) {
      entry = { ...entry, triggerMessageId: previous.triggerMessageId }
    }
    if (previous?.replyPublishFailed && entry.outcome === 'failed') {
      entry = { ...entry, replyPublishFailed: true }
    }
    bucket.delete(entry.runId)
    bucket.set(entry.runId, entry)
    this.noteChange(entry.runId)
    while (bucket.size > MAX_ENDED_RUNS_PER_CONVERSATION) {
      const oldestKey = bucket.keys().next().value
      if (oldestKey === undefined) {
        break
      }
      bucket.delete(oldestKey)
    }
    this.removeRun(conversationId, entry.runId)
    return conversationId
  }
}
