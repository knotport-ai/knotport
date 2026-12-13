import { createHash } from 'node:crypto'
import type { PresenceActivityInput, PresenceActivityKind } from '../../../../shared/agent-presence'
import type { AgentChildWorkView } from '../../../../shared/agent-status/child-work/agent-status-child-work-view'
import type { AgentJournalToolCallItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { nativeChatToolCategory } from '../../../../shared/native-chat/tools/native-chat-tool-icon'
import { agentPresence } from '../../../native-backend/agent-presence'
import type { JournalWriterCommit } from '../../agent-session-journal/journal-writer-changes'

function key(id: string): string {
  return createHash('sha256').update(id).digest('hex').slice(0, 32)
}

function toolKind(call: AgentJournalToolCallItem): PresenceActivityKind {
  switch (call.acpKind) {
    case 'read':
      return 'read'
    case 'search':
      return 'search'
    case 'edit':
      return 'edit'
    case 'execute':
      return 'command'
    case undefined:
      break
  }
  switch (nativeChatToolCategory(call.name, call.mcpIdentity)) {
    case 'read':
      return 'read'
    case 'search':
    case 'webSearch':
      return 'search'
    case 'listFiles':
      return 'inspect'
    case 'fileChange':
      return 'edit'
    case 'unknown':
      return 'command'
    case 'subAgentActivity':
      return 'delegate_work'
    case 'todoList':
      return 'workflow'
    case null:
    case 'browser':
    case 'mcpToolCall':
    case 'other':
      return 'other_tool'
  }
}

export function observeStructuredPresence(
  subject: string,
  commit: JournalWriterCommit | undefined
): void {
  if (!commit) {
    return
  }
  if (commit.forkInstalled || commit.openRecovery) {
    agentPresence.roster.forget(subject)
  }
  const publication = commit.publication
  for (const removed of publication?.removedItemIds ?? []) {
    agentPresence.roster.settle(subject, key(removed))
  }
  for (const row of publication?.items ?? []) {
    const body = row.body
    const turn = row.turnScope?.kind === 'turn' ? row.turnScope.turnItemId : undefined
    const startedAtMs = Math.max(0, Math.trunc(row.observedAt))
    switch (body.kind) {
      case 'turn':
        if (body.state !== 'running') {
          agentPresence.roster.settleTurn(subject, row.itemId)
        }
        break
      case 'tool-call': {
        const id = key(row.itemId)
        if (body.state !== 'running' || row.recovered) {
          agentPresence.roster.settle(subject, id)
        } else {
          agentPresence.roster.activity(
            subject,
            { id, kind: toolKind(body), source: 'provider', startedAtMs },
            turn
          )
        }
        break
      }
      case 'question':
      case 'approval': {
        const id = key(row.itemId)
        if (body.resolution.state !== 'pending' || row.recovered) {
          agentPresence.roster.settle(subject, id)
        } else {
          agentPresence.roster.activity(subject, {
            id,
            kind: body.kind,
            source: 'provider',
            requestRef: id,
            startedAtMs
          })
        }
        break
      }
      case 'message':
        if (row.recovered) {
          break
        }
        if (body.role === 'user' && Date.now() - startedAtMs <= 1200) {
          agentPresence.roster.activity(subject, {
            id: key(row.itemId),
            kind: 'chat',
            source: 'chat_message',
            startedAtMs
          })
        } else if (body.role === 'assistant' && turn && body.state !== 'completed') {
          agentPresence.roster.activity(
            subject,
            { id: key(`response:${turn}`), kind: 'respond', source: 'provider', startedAtMs },
            turn
          )
        }
        break
      case 'agent-handoff':
      case 'agent-start':
      case 'automation-run-not-started':
      case 'automation-saved':
      case 'bot-item-note':
      case 'diff':
      case 'status':
      case 'tool-added':
      case 'wait-ended':
        break
    }
  }
}

export function observePresenceChildren(
  subject: string,
  children: readonly AgentChildWorkView[]
): void {
  const activities: PresenceActivityInput[] = []
  for (const child of children) {
    if (child.membership !== 'live' || !['working', 'monitoring'].includes(child.state)) {
      continue
    }
    const kind =
      child.state === 'monitoring'
        ? 'watch'
        : child.kind === 'command'
          ? 'command'
          : child.kind === 'agent'
            ? 'delegate_work'
            : 'workflow'
    activities.push({
      id: `child:${key(child.id)}`,
      kind,
      source: 'background_task',
      startedAtMs: child.firstObservedAt
    })
  }
  agentPresence.roster.children(subject, activities)
}
