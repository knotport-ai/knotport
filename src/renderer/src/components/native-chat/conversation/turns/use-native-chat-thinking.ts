import { useMemo } from 'react'
import { rowsBesideStreamedText } from '../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import { structuredAgentSessionThinkingSince } from '../../../../../../shared/agent-session/view/structured-agent-session-live-turn'
import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionLatestTurn } from '../../../../../../shared/agent-session/agent-session-wire'
import { nativeChatThinkingStartedAt } from './native-chat-thinking-started-at'

/** Whether the turn is reasoning right now, and since when on this client's clock. Only real tail reasoning
 *  counts as thinking; an in-flight request with no output does not. Reads roles and lifecycles, never reply
 *  text, so it holds while a reply streams. A subagent's view never thinks. */
export function useNativeChatThinking(
  journalItems: readonly AgentJournalRenderItem[] | undefined,
  latestTurn: AgentSessionLatestTurn | null | undefined,
  workingStartedAt: number | null | undefined,
  isSubagentView: boolean
): { isThinking: boolean; startedAt: number | null } {
  const structureItems = journalItems && rowsBesideStreamedText(journalItems)
  const since = useMemo(
    () =>
      isSubagentView
        ? null
        : structuredAgentSessionThinkingSince({ items: structureItems ?? [], latestTurn }),
    [structureItems, latestTurn, isSubagentView]
  )
  return {
    isThinking: since !== null,
    startedAt: nativeChatThinkingStartedAt(since, latestTurn, workingStartedAt)
  }
}
