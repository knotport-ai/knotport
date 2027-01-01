// A finished subagent as one of the updates a settled turn folds together: its head where no roster
// names it, else its roster's row. One that failed or still works keeps a row of its own.
import type {
  NativeChatMessage,
  NativeChatSubagentEntry
} from '../../../../../shared/native-chat/native-chat-types'
import { deriveNativeChatRowContent } from '../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { normalizeSubagentState } from '../../../../../shared/native-chat/transcript/subagents/native-chat-subagent-summary'
import type { NativeChatSubagentHeadSlot } from '../conversation/slots/native-chat-transcript-slot-types'

/** What a subagent's head is known by in the transcript. */
export function nativeChatSubagentHeadKey(agentId: string): string {
  return `subagent-head:${agentId}`
}

type SubagentHeadFacts = Pick<NativeChatSubagentHeadSlot, 'agentId' | 'entry'>
/** A head has no row of its own to be a fold's member by, so this one stands for it. */
type SubagentHeadUpdate = NativeChatMessage & { subagentHead: SubagentHeadFacts }

const NO_ENTRY = {}
// By the roster's entry, so a rebuilt transcript hands a fold the member it already draws.
const updatesByEntry = new WeakMap<object, Map<string, SubagentHeadUpdate>>()

export function nativeChatSubagentHeadUpdate({
  agentId,
  entry
}: SubagentHeadFacts): SubagentHeadUpdate {
  const owner = entry ?? NO_ENTRY
  let updates = updatesByEntry.get(owner)
  if (!updates) {
    updates = new Map()
    updatesByEntry.set(owner, updates)
  }
  let update = updates.get(agentId)
  if (!update) {
    update = {
      id: nativeChatSubagentHeadKey(agentId),
      role: 'system',
      blocks: [],
      // Undated: no timed row is placed by a head.
      timestamp: null,
      source: 'transcript',
      subagentHead: { agentId, entry }
    }
    updates.set(agentId, update)
  }
  return update
}

function isSubagentHeadUpdate(message: NativeChatMessage): message is SubagentHeadUpdate {
  return 'subagentHead' in message
}

/** The head a fold's member stands for; null for a row of the chat. */
export function nativeChatSubagentHeadOf(message: NativeChatMessage): SubagentHeadFacts | null {
  return isSubagentHeadUpdate(message) ? message.subagentHead : null
}

export function nativeChatSubagentIsSettled(entry: NativeChatSubagentEntry | undefined): boolean {
  const state = entry && normalizeSubagentState(entry.state)
  return state !== 'working' && state !== 'failed'
}

/** The subagents a row draws, when it draws nothing else. */
export function nativeChatRosterRowAgents(
  message: NativeChatMessage
): readonly NativeChatSubagentEntry[] {
  const content = deriveNativeChatRowContent(message.blocks)
  return content.markdown.trim() === '' &&
    !content.hasImages &&
    content.tools.length === 0 &&
    content.backgroundTasks.length === 0
    ? content.subagentGroups.flatMap(({ agents }) => agents)
    : []
}
