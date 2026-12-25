import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../journal/agent-session-journal-types'
import {
  AGENT_SESSION_REPLY_BOUNDARY_FRAME,
  AGENT_SESSION_REPLY_BOUNDARY_TEXT
} from '../journal/agent-session-reply-boundary'

export const say = (text: string): AgentJournalItemBody => ({
  kind: 'message',
  role: 'assistant',
  blocks: [{ type: 'text', text }]
})
export const think: AgentJournalItemBody = {
  kind: 'message',
  role: 'reasoning',
  blocks: [{ type: 'text', text: 'Weighing the request.' }]
}
export const tool: AgentJournalItemBody = {
  kind: 'tool-call',
  name: 'Bash',
  input: { command: 'ls' },
  state: 'completed'
}
export const boundary: AgentJournalItemBody = {
  kind: 'status',
  text: AGENT_SESSION_REPLY_BOUNDARY_TEXT,
  providerFrame: {
    ...AGENT_SESSION_REPLY_BOUNDARY_FRAME,
    payload: { head: '', byteLength: 0, digest: '', truncated: false }
  }
}

export type ReplyTurn = { id: string; end?: 'running' | 'failed'; rows: AgentJournalItemBody[] }

/** Each turn as an ACP provider journals it: the person's prompt and the turn row in the thread,
 *  then the turn's own rows. */
export function replyTurnRows(turns: readonly ReplyTurn[]): AgentJournalRenderItem[] {
  let sequence = 0
  const row = (
    itemId: string,
    body: AgentJournalItemBody,
    turnItemId?: string
  ): AgentJournalRenderItem => {
    sequence += 1
    return {
      itemId,
      revision: 1,
      sequence,
      observedAt: sequence * 10,
      body,
      turnScope: turnItemId ? { kind: 'turn', turnItemId } : { kind: 'thread' }
    }
  }
  return turns.flatMap(({ id, end, rows }) => {
    const turnItemId = `${id}-turn`
    const userItemId = `${id}-prompt`
    const prompt = row(userItemId, {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'Synthetic prompt.' }]
    })
    const turn = row(turnItemId, { kind: 'turn', turnId: id, state: 'running', userItemId })
    const scoped = rows.map((body, n) => row(`${id}-${n}`, body, turnItemId))
    if (end !== 'running') {
      turn.body = {
        kind: 'turn',
        turnId: id,
        state: 'completed',
        outcome: end === 'failed' ? 'failure' : 'success',
        userItemId,
        completedAt: sequence * 10
      }
    }
    return [prompt, turn, ...scoped]
  })
}
