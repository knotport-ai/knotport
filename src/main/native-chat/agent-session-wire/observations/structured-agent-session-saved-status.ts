import { isAgentSessionInteractionMode } from '../../../../shared/agent-session/options/permissions/agent-session-interaction-mode'
import { isAgentSessionFailureKind } from '../../../../shared/agent-session/failures/agent-session-failure'
import type {
  StructuredAgentSessionStatusPublisher,
  StructuredAgentSessionStatusSink
} from './structured-agent-session-status-ownership'
import type { AgentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  AGENT_SESSION_TURN_PREVIEW_CHARS,
  type AgentSessionLastTurn
} from '../../../../shared/agent-session/lifecycle/records/agent-session-last-turn'
import type { AgentSessionRecordStore } from '../../../runtime/agent-session/records/agent-session-record-store'
import type { StatusPublication } from './structured-agent-session-status-feed-deps'
import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  AgentSessionStatusEvent,
  AgentSessionStatusSummary
} from '../../../../shared/agent-session/agent-session-wire'
import type { AgentTurnInitiator } from '../../../../shared/agent-session/requests/agent-turn-initiator'
import type { StructuredAgentSessionHostDeps } from '../host/structured-agent-session-host-types'
import {
  structuredSummaryConversationNaming,
  structuredSummaryHostProgram
} from './structured-agent-session-status-summary'
import { agentSessionPinnedLaunchDirectory } from '../../../runtime/agent-session/records/agent-session-record-launch-directory'
import {
  normalizeOptionalField,
  AGENT_MODEL_MAX_LENGTH
} from '../../../../shared/agent-status/contracts/agent-status-field-normalization'
import { stripInternalTurnXml } from '../../../../shared/agent-status/presentation/internal-turn-xml'

import { isAgentChatPermissionMode } from '../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'

export function savedStructuredAgentSessionStatus(
  record: AgentSessionConversationView,
  markerAt?: number
): AgentSessionStatusSummary {
  const turn = record.lastTurn
  const at = turn?.at ?? markerAt
  const outcome =
    turn?.state === 'open' || (!turn && markerAt !== undefined) ? 'cancellation' : turn?.outcome
  const model = normalizeOptionalField(record.options?.model, AGENT_MODEL_MAX_LENGTH)
  const interactionMode = record.options?.interactionMode
  const launchDirectory = agentSessionPinnedLaunchDirectory(record)
  const reply = turn?.reply ? formatPlainTextPreview(turn.reply) : ''
  const savedFailure = turn?.failureKind
  const failureKind =
    outcome === 'failure' && isAgentSessionFailureKind(savedFailure) ? savedFailure : undefined
  return {
    sessionId: record.sessionId,
    workspaceId: record.location.workspaceId,
    agent: record.provider,
    status: turn || markerAt !== undefined ? 'idle' : null,
    latestPrompt: turn?.prompt ? stripInternalTurnXml(turn.prompt) : '',
    runtimePermission: null,
    ...(reply ? { lastAssistantMessage: reply } : {}),
    ...(outcome ? { turnOutcome: outcome } : {}),
    ...(failureKind ? { turnFailureKind: failureKind } : {}),
    ...(at !== undefined ? { statusStartedAt: at } : {}),
    ...(model ? { model } : {}),
    ...(isAgentSessionInteractionMode(interactionMode) ? { interactionMode } : {}),
    ...(isAgentChatPermissionMode(record.permissionMode)
      ? { permissionMode: record.permissionMode }
      : {}),
    ...(launchDirectory ? { launchDirectory } : {}),
    ...structuredSummaryHostProgram(record),
    ...structuredSummaryConversationNaming(record, undefined),
    ...(typeof record.sleptAt === 'number' ? { sleptAt: record.sleptAt } : {}),
    updatedAt: at ?? record.createdAt
  }
}

function savedTurnEdge(turn: AgentSessionLastTurn | undefined): string | null {
  return turn
    ? JSON.stringify([turn.state, turn.outcome, turn.at, turn.failureKind, turn.replyId])
    : null
}

/** Only turn edges write; streamed prose and synthetic startup rows never reach this observer.
 *  The saved record is the dedupe baseline, so nothing outlives a write in flight. */
export class StructuredAgentSessionSavedStatus {
  private readonly queued = new Map<string, { edge: string | null }>()
  private readonly pending = new Set<Promise<void>>()

  constructor(
    private readonly deps: () => Pick<
      StructuredAgentSessionHostDeps,
      'store' | 'logger' | 'hasOpenDelegatedWork'
    >
  ) {}

  observe = (
    summary: AgentSessionStatusSummary,
    replyId?: string,
    initiator?: AgentTurnInitiator
  ): void => {
    const { sessionId } = summary
    const state =
      summary.status === 'working' || summary.status === 'attention' ? 'open' : 'settled'
    const outcome = state === 'settled' ? summary.turnOutcome : undefined
    const at = summary.statusStartedAt
    // Clearing or rewinding to an empty conversation removes the previous turn.
    if (at === undefined && state === 'open') {
      return
    }
    const reply = summary.lastAssistantMessage
      ? formatPlainTextPreview(summary.lastAssistantMessage, {
          maxLength: AGENT_SESSION_TURN_PREVIEW_CHARS
        })
      : ''
    const lastTurn: AgentSessionLastTurn | undefined =
      at === undefined
        ? undefined
        : {
            state,
            at,
            ...(outcome ? { outcome } : {}),
            ...(outcome === 'failure' && summary.turnFailureKind
              ? { failureKind: summary.turnFailureKind }
              : {}),
            prompt: sliceAtCodeUnitLimit(
              stripInternalTurnXml(summary.latestPrompt),
              AGENT_SESSION_TURN_PREVIEW_CHARS
            ),
            ...(reply ? { reply } : {}),
            ...(replyId && reply && state === 'settled' ? { replyId } : {})
          }
    const edge = savedTurnEdge(lastTurn)
    const latest = this.queued.get(sessionId)
    const baseline = latest
      ? latest.edge
      : savedTurnEdge(this.deps().store.getRecord(sessionId)?.lastTurn)
    if (baseline === edge) {
      return
    }
    const entry = { edge }
    this.queued.set(sessionId, entry)
    const context =
      initiator && state === 'settled'
        ? { initiator, openWork: this.hasOpenWork(summary) }
        : undefined
    const write = this.deps()
      .store.updateRecord(sessionId, {
        kind: 'last-turn',
        lastTurn,
        ...(context ? { context } : {})
      })
      .then(
        () => {},
        (error: unknown) => {
          this.deps().logger.warn('saving chat status failed', {
            scope: 'saved-status',
            sessionId,
            error
          })
        }
      )
    this.pending.add(write)
    void write.finally(() => {
      this.pending.delete(write)
      // A later queued write still owns the baseline; a failure falls back to the saved row and retries.
      if (this.queued.get(sessionId) === entry) {
        this.queued.delete(sessionId)
      }
    })
  }

  /** A subagent still running, or a worker this chat started that has not reported yet. */
  private hasOpenWork(summary: AgentSessionStatusSummary): boolean {
    return (
      summary.children?.some((child) => child.state === 'working') === true ||
      this.deps().hasOpenDelegatedWork?.(summary.sessionId) === true
    )
  }

  async drain(): Promise<void> {
    while (this.pending.size) {
      await Promise.all(this.pending)
    }
  }
}

export type SavedStructuredStatusPublisher = (
  record: AgentSessionConversationView,
  markerAt?: number
) => void
export type SavedStructuredStatusGroup = (
  visit: (publish: SavedStructuredStatusPublisher) => void
) => void

export function createSavedStructuredStatusGroup(
  isOpen: (id: string) => boolean,
  published: Map<string, StatusPublication>,
  sink: (
    summary: AgentSessionStatusSummary,
    location: AgentSessionExecutionLocation,
    publisher?: StructuredAgentSessionStatusPublisher
  ) => void,
  broadcast: (event: AgentSessionStatusEvent) => void,
  readSink: () => StructuredAgentSessionStatusSink | undefined
): SavedStructuredStatusGroup {
  const publish = (
    record: AgentSessionConversationView,
    markerAt?: number,
    publisher?: StructuredAgentSessionStatusPublisher
  ): void => {
    if (isOpen(record.sessionId) || published.has(record.sessionId)) {
      return
    }
    const summary = savedStructuredAgentSessionStatus(record, markerAt)
    published.set(record.sessionId, { summary, firstInputSubmissionKey: null })
    if (summary.status !== null) {
      sink(summary, record.location, publisher)
    }
    broadcast({ type: 'status', session: summary })
  }
  return (visit) => {
    const sink = readSink()
    const run = (publisher?: StructuredAgentSessionStatusPublisher): void =>
      visit((record, markerAt) => publish(record, markerAt, publisher))
    if (sink?.withSavedStatusGroup) {
      sink.withSavedStatusGroup(run)
    } else {
      run(sink)
    }
  }
}

export async function seedSavedStructuredSessionTabs(
  deps: Pick<StructuredAgentSessionHostDeps, 'logger' | 'recoveryCapsule' | 'now'> & {
    store: Pick<
      AgentSessionRecordStore,
      'listVisibleSessionIds' | 'isSessionTabVisible' | 'getConversation'
    >
  },
  ids: readonly string[] | undefined,
  publishGroup: SavedStructuredStatusGroup,
  recover: (ids: readonly string[]) => Promise<void>
): Promise<void> {
  const targets = ids ?? deps.store.listVisibleSessionIds()
  await recover(targets)
  const markers = new Map<string, number>()
  try {
    const capsule = deps.recoveryCapsule
    const now = deps.now?.() ?? Date.now()
    const [pending, failed] = await Promise.all([capsule?.list(now), capsule?.listFailed(now)])
    for (const marker of [...(pending ?? []), ...(failed ?? []).map((entry) => entry.marker)]) {
      markers.set(marker.sessionId, marker.recordedAt)
    }
  } catch (error) {
    deps.logger.warn('reading saved chat recovery status failed', { scope: 'saved-status', error })
  }
  publishGroup((publish) => {
    for (const id of targets) {
      const record = deps.store.getConversation(id)
      if (record && deps.store.isSessionTabVisible(id)) {
        publish(record, markers.get(id))
      }
    }
  })
}
