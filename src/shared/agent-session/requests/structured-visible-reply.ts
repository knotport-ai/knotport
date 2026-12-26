import type { AgentJournalRenderItem } from '../journal/agent-session-journal-types'
import { agentSessionTranscriptRows } from '../conversation-context/agent-session-context-clear'
import {
  rootAssistantProse,
  structuredAgentSessionRequestFromItem
} from './structured-agent-session-latest-request'
import {
  commandTurnsOf,
  isStructuredAgentSessionCommandRow
} from './structured-agent-session-command-entry'
import { readAgentJournalTurn } from '../lifecycle/records/agent-session-turn-record'
import { isRootAgentJournalItem } from '../journal/agent-session-journal-producer'
import { isQuietBotResult } from '../../bot-quiet-result'
import { structuredAgentSessionTurnReply } from './structured-agent-session-turn-reply'

/** A reply needs both a successful turn and its visible, non-quiet answer in this context. A bot's
 *  quiet marker after its turn's answer is read as the unread count reads it: by the turn's reply. */
export function structuredVisibleReply(items: readonly AgentJournalRenderItem[]) {
  const rows = agentSessionTranscriptRows(items)
  const commandTurns = commandTurnsOf(rows, undefined)
  // 'quiet-tail': a turn-scoped marker came after the turn said something.
  const answers = new Map<string, boolean | 'quiet-tail'>()
  // Each turn's last row, so a quiet tail is read over that turn's rows alone.
  const lastRows = new Map<string, number>()
  let currentTurn: string | undefined
  for (let index = 0; index < rows.length; index += 1) {
    const item = rows[index]!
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
    lastRows.set(owner, index)
    const prose = rootAssistantProse(item)
    if (prose.trim()) {
      let said: boolean | 'quiet-tail' = !isQuietBotResult(prose)
      if (!said && answers.get(owner) && item.turnScope?.kind === 'turn') {
        said = 'quiet-tail'
      }
      answers.set(owner, said)
    }
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const item = rows[index]!
    const said = answers.get(item.itemId)
    if (!said) {
      continue
    }
    const turn = structuredAgentSessionRequestFromItem(item, undefined, () => false, commandTurns)
    if (
      turn?.kind === 'turn' &&
      turn.outcome === 'success' &&
      turn.settledAt !== undefined &&
      (said === true ||
        answeredBeforeMarker(rows.slice(index, lastRows.get(item.itemId)! + 1), item.itemId))
    ) {
      return { observedTurnId: turn.id, observedTurnAt: turn.settledAt }
    }
  }
  return undefined
}

/** The answer a later step's marker trails, as structuredAgentSessionTurnReply finds it. */
function answeredBeforeMarker(
  turnRows: readonly AgentJournalRenderItem[],
  turnItemId: string
): boolean {
  const { botProse } = structuredAgentSessionTurnReply(turnRows, turnItemId)
  return botProse.trim() !== '' && !isQuietBotResult(botProse)
}
