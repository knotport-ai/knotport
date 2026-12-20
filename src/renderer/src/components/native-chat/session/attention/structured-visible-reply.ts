import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionTranscriptRows } from '../../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import {
  rootAssistantProse,
  structuredAgentSessionRequestFromItem
} from '../../../../../../shared/agent-session/requests/structured-agent-session-latest-request'
import {
  commandTurnsOf,
  isStructuredAgentSessionCommandRow
} from '../../../../../../shared/agent-session/requests/structured-agent-session-command-entry'
import { readAgentJournalTurn } from '../../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isRootAgentJournalItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-producer'
import { isQuietBotResult } from '../../../../../../shared/bot-quiet-result'

/** A reply needs both a successful turn and its visible, non-quiet answer in this context. */
export function structuredVisibleReply(items: readonly AgentJournalRenderItem[]) {
  const rows = agentSessionTranscriptRows(items)
  const commandTurns = commandTurnsOf(rows, undefined)
  const answers = new Map<string, boolean>()
  let currentTurn: string | undefined
  for (const item of rows) {
    if (!isRootAgentJournalItem(item)) {
      continue
    }
    if (readAgentJournalTurn(item.body)) {
      currentTurn = item.itemId
      continue
    }
    if (
      item.body.kind === 'message' &&
      item.body.role === 'user' &&
      item.turnScope?.kind !== 'turn'
    ) {
      currentTurn = undefined
    }
    const owner = item.turnScope?.kind === 'turn' ? item.turnScope.turnItemId : currentTurn
    if (
      !owner ||
      commandTurns.has(owner) ||
      isStructuredAgentSessionCommandRow(item, commandTurns)
    ) {
      continue
    }
    const prose = rootAssistantProse(item)
    if (prose.trim()) {
      answers.set(owner, !isQuietBotResult(prose))
    }
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const item = rows[index]!
    if (answers.get(item.itemId) !== true) {
      continue
    }
    const turn = structuredAgentSessionRequestFromItem(item, undefined, () => false, commandTurns)
    if (turn?.kind === 'turn' && turn.outcome === 'success' && turn.settledAt !== undefined) {
      return { observedTurnId: turn.id, observedTurnAt: turn.settledAt }
    }
  }
  return undefined
}
