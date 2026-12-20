import type { AgentProviderSessionMetadata } from '../../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import { agentProviderSessionsEqual } from '../../../../../../../shared/agent-session/lifecycle/resume/agent-provider-session-equality'
import type { AgentJournalRenderItem } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../../../../../shared/agent-session/journal/agent-session-journal-producer'
import {
  EMPTY_STRUCTURED_AGENT_SESSION,
  reduceStructuredAgentSession,
  type StructuredAgentSessionAction,
  type StructuredAgentSessionState
} from '../../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import { NATIVE_CHAT_INITIAL_LIMIT } from '../../../viewport/history/native-chat-pagination'
import type { StructuredAgentSessionReadSnapshot } from './structured-agent-session-read-owner-contract'

const itemByteSizeCache = new WeakMap<AgentJournalRenderItem, number>()

function estimateValueBytes(value: unknown, depth = 0): number {
  if (depth > 8 || value === null || value === undefined) {
    return 8
  }
  if (typeof value === 'string') {
    return value.length * 2 + 16
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return 8
  }
  if (Array.isArray(value)) {
    let sum = 32
    for (let i = 0; i < value.length; i += 1) {
      sum += estimateValueBytes(value[i], depth + 1)
    }
    return sum
  }
  if (typeof value === 'object') {
    let sum = 48
    for (const entry of Object.values(value)) {
      sum += estimateValueBytes(entry, depth + 1)
    }
    return sum
  }
  return 16
}

export function estimateStructuredJournalItemBytes(item: AgentJournalRenderItem): number {
  const cached = itemByteSizeCache.get(item)
  if (cached !== undefined) {
    return cached
  }
  const bytes = estimateValueBytes(item, 0)
  itemByteSizeCache.set(item, bytes)
  return bytes
}

function pageSwitchedAgent(action: StructuredAgentSessionAction): true | undefined {
  if (action.type === 'history-page') {
    return action.page.switchedAgent
  }
  return action.type === 'event' && action.event.type === 'reset'
    ? action.event.page.switchedAgent
    : undefined
}

/** Owns the mutable read snapshot and reduction transitions for one structured session read owner. */
export function createStructuredAgentSessionReadSnapshotStore({
  emit,
  observeActivity,
  canTrim
}: {
  emit: () => void
  observeActivity: (state: StructuredAgentSessionState) => void
  canTrim: () => boolean
}) {
  let snapshot: StructuredAgentSessionReadSnapshot = {
    state: EMPTY_STRUCTURED_AGENT_SESSION,
    loadingOlder: false,
    olderHistoryGeneration: 0,
    initialHistoryAutoLoad: true,
    current: false
  }
  const setSnapshot = (next: StructuredAgentSessionReadSnapshot): void => {
    if (next === snapshot) {
      return
    }
    snapshot = next
    emit()
  }
  const apply = (action: StructuredAgentSessionAction): void => {
    const state = reduceStructuredAgentSession(snapshot.state, action, Date.now())
    if (
      state.submissions !== snapshot.state.submissions ||
      state.queuedMessages !== snapshot.state.queuedMessages
    ) {
      observeActivity(state)
    }
    // Published even when the frame changed nothing: a caught-up resume is an empty batch.
    const current =
      snapshot.current ||
      (action.type === 'event' &&
        action.event.type !== 'end' &&
        !(action.event.type === 'batch' && action.event.hasNewer))
    // Kept beside the state, which every page and snapshot rebuilds, and set in the same publish as the rows.
    const switchedAgent = snapshot.switchedAgent ?? pageSwitchedAgent(action)
    if (
      state !== snapshot.state ||
      current !== snapshot.current ||
      switchedAgent !== snapshot.switchedAgent
    ) {
      setSnapshot({ ...snapshot, state, current, ...(switchedAgent ? { switchedAgent } : {}) })
    }
  }
  const markStale = (): void => {
    if (snapshot.current) {
      setSnapshot({ ...snapshot, current: false })
    }
  }
  const setProviderSession = (providerSession: AgentProviderSessionMetadata | undefined): void => {
    if (!agentProviderSessionsEqual(undefined, snapshot.providerSession, providerSession)) {
      setSnapshot({ ...snapshot, providerSession })
    }
  }
  const invalidateOlderPages = (): void => {
    setSnapshot({
      ...snapshot,
      loadingOlder: false,
      olderHistoryGeneration: snapshot.olderHistoryGeneration + 1
    })
  }
  const trimUnusedHistory = (ownLimit?: number): void => {
    if (!canTrim()) {
      return
    }
    const state = reduceStructuredAgentSession(snapshot.state, { type: 'trim-history', ownLimit })
    if (state === snapshot.state && !snapshot.loadingOlder) {
      return
    }
    if (state.submissions !== snapshot.state.submissions) {
      observeActivity(state)
    }
    setSnapshot({
      ...snapshot,
      state,
      loadingOlder: false,
      olderHistoryGeneration: snapshot.olderHistoryGeneration + 1
    })
  }
  const trimUnusedHistoryToByteBudget = (maxBytes: number): void => {
    if (!canTrim() || maxBytes <= 0) {
      return
    }
    const items = snapshot.state.items
    if (items.length === 0) {
      return
    }
    let totalBytes = 0
    let ownFit = 0
    for (let i = items.length - 1; i >= 0; i -= 1) {
      const item = items[i]!
      const itemBytes = estimateStructuredJournalItemBytes(item)
      if (totalBytes + itemBytes > maxBytes && ownFit > 0) {
        break
      }
      totalBytes += itemBytes
      if (isRootAgentJournalItem(item)) {
        ownFit += 1
      }
    }
    const targetLimit = Math.min(NATIVE_CHAT_INITIAL_LIMIT, Math.max(1, ownFit))
    trimUnusedHistory(targetLimit)
  }
  return {
    getSnapshot: () => snapshot,
    setSnapshot,
    apply,
    markStale,
    setProviderSession,
    invalidateOlderPages,
    trimUnusedHistory,
    trimUnusedHistoryToByteBudget
  }
}
