import { pendingReconnectTail } from '../../../../../../../shared/agent-session/view/live-read/queued-reconnect-history'
import { mergeSubmissions } from '../../../../../../../shared/agent-session/view/structured-agent-session-item-retention'
import type { AgentJournalRenderItem } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentProviderSessionMetadata } from '../../../../../../../shared/agent-session/lifecycle/agent-session-resume'
import {
  AGENT_SESSION_HISTORY_MAX_LIMIT,
  AGENT_SESSION_INITIAL_HISTORY_LIMIT,
  type AgentSessionHistoryResult
} from '../../../../../../../shared/agent-session/agent-session-wire'
import {
  oldestStructuredAgentSessionCursor,
  type StructuredAgentSessionAction,
  type StructuredAgentSessionState
} from '../../../../../../../shared/agent-session/view/live-read/structured-agent-session-reducer'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callStructuredAgentSession } from '@/runtime/native-chat/requests/structured-agent-session-call'
import { NATIVE_CHAT_INITIAL_LIMIT } from '../../../viewport/history/native-chat-pagination'
import { OLDER_PAGE_ANCHOR_ATTEMPTS } from './structured-agent-session-older-page-read'

function countsTowardInitialHistory(item: AgentJournalRenderItem): boolean {
  return item.body.kind !== 'status' || !item.body.providerFrame
}

export function createStructuredAgentSessionReadHydrate({
  target,
  sessionId,
  getState,
  apply,
  setProviderSession
}: {
  target: RuntimeClientTarget | null
  sessionId: string
  getState: () => StructuredAgentSessionState
  apply: (action: StructuredAgentSessionAction) => void
  setProviderSession: (providerSession: AgentProviderSessionMetadata | undefined) => void
}) {
  return async (shouldStop: () => boolean): Promise<void> => {
    if (!target) {
      return
    }
    const result = await callStructuredAgentSession<AgentSessionHistoryResult>(
      target,
      'agentSession.history',
      { sessionId, direction: 'tail', limit: AGENT_SESSION_INITIAL_HISTORY_LIMIT }
    )
    if (shouldStop()) {
      return
    }
    setProviderSession(result.providerSession)
    if (!result.ok) {
      if (shouldStop()) {
        return
      }
      apply({
        type: 'event',
        event: {
          type: 'reset',
          sessionId,
          reset: result.reset,
          page: result.page,
          fence: result.fence ?? 0
        }
      })
      return
    }
    if (shouldStop()) {
      return
    }
    // A cold open may land thousands of attempts after the last visible row.
    // Advance the history anchor without accumulating retry pages or moving the live cursor.
    let page = result.page
    while (page.hasOlder && page.window.oldest) {
      const pending = pendingReconnectTail(page)
      if (!pending) {
        break
      }
      const cursor = page.window.oldest
      const older = await callStructuredAgentSession<AgentSessionHistoryResult>(
        target,
        'agentSession.history',
        {
          sessionId,
          direction: 'before',
          cursor,
          limit: AGENT_SESSION_HISTORY_MAX_LIMIT
        }
      )
      if (shouldStop()) {
        return
      }
      if (
        !older.ok ||
        older.page.epoch !== page.epoch ||
        !older.page.window.oldest ||
        older.page.window.oldest.sequence >= cursor.sequence
      ) {
        break
      }
      const items = [...older.page.items, ...pending]
      page = {
        ...page,
        items,
        hasOlder: older.page.hasOlder,
        window: { ...page.window, oldest: older.page.window.oldest },
        submissions: mergeSubmissions(older.page.submissions, page.submissions, items),
        subagentRoster: older.page.subagentRoster
      }
    }
    apply({ type: 'history-page', page })
    if (shouldStop()) {
      return
    }
    const hostReportsWholeJournalState =
      result.page.latestTurn !== undefined || result.page.working !== undefined
    if (hostReportsWholeJournalState) {
      // Load at most one extra page only when the tail held only provider-frame status rows; older turns page on demand.
      const restored = getState().items.filter(countsTowardInitialHistory).length
      if (restored === 0 && getState().hasOlder) {
        const oldest = oldestStructuredAgentSessionCursor(getState())
        if (!oldest || shouldStop()) {
          return
        }
        const older = await callStructuredAgentSession<AgentSessionHistoryResult>(
          target,
          'agentSession.history',
          {
            sessionId,
            direction: 'before',
            cursor: oldest,
            limit: AGENT_SESSION_INITIAL_HISTORY_LIMIT
          }
        )
        if (
          shouldStop() ||
          !older.ok ||
          older.page.window.oldest?.sequence === oldest.sequence ||
          oldestStructuredAgentSessionCursor(getState())?.sequence !== oldest.sequence
        ) {
          return
        }
        apply({ type: 'older-page', requestedCursor: oldest, page: older.page })
      }
      return
    }
    // Older hosts omit whole-journal turn/working fields; preserve the 300-row fallback so Stop/Working stay accurate.
    let restored = getState().items.filter(countsTowardInitialHistory).length
    let anchorSlides = 0
    while (getState().hasOlder && restored < NATIVE_CHAT_INITIAL_LIMIT) {
      const oldest = oldestStructuredAgentSessionCursor(getState())
      if (!oldest || shouldStop()) {
        break
      }
      const missing = NATIVE_CHAT_INITIAL_LIMIT - restored
      const older = await callStructuredAgentSession<AgentSessionHistoryResult>(
        target,
        'agentSession.history',
        {
          sessionId,
          direction: 'before',
          cursor: oldest,
          limit: Math.min(AGENT_SESSION_HISTORY_MAX_LIMIT, missing)
        }
      )
      if (shouldStop()) {
        return
      }
      if (!older.ok || older.page.window.oldest?.sequence === oldest.sequence) {
        break
      }
      // Bound re-anchoring when head trimming makes older pages discontiguous.
      if (oldestStructuredAgentSessionCursor(getState())?.sequence !== oldest.sequence) {
        anchorSlides += 1
        if (anchorSlides >= OLDER_PAGE_ANCHOR_ATTEMPTS) {
          break
        }
        continue
      }
      apply({ type: 'older-page', requestedCursor: oldest, page: older.page })
      if (shouldStop()) {
        return
      }
      restored = getState().items.filter(countsTowardInitialHistory).length
    }
  }
}
