// A status line Knotport writes into a bot's chat, as the journal shows it: no turn, no notification.
import { randomUUID } from 'node:crypto'
import type { AgentJournalPlainStatusItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'

/** A Knotport status line in a chat; a failed write is logged, never thrown. */
export function noteInChat(sessionId: string | undefined, text: string): void {
  writeInChat(sessionId, { kind: 'status', text }, 'look-around')
}

/** A status line or card in a chat; a failed write is logged, never thrown. */
export function writeInChat(
  sessionId: string | undefined,
  body: AgentJournalPlainStatusItem,
  idPrefix: string
): void {
  void writeOnceInChat(sessionId, body, `${idPrefix}:${randomUUID()}`)
}

/** The same line under an id of its own: written again, the chat still holds it once. Resolves when
 *  the write is over; true only when the chat holds the line, false when it was cleared meanwhile or the
 *  write failed. */
export async function writeOnceInChat(
  sessionId: string | undefined,
  body: AgentJournalPlainStatusItem,
  messageId: string
): Promise<boolean> {
  if (!sessionId) {
    return false
  }
  try {
    const host = getStructuredAgentSessionHost()
    const captured = await host?.captureAgentStartDestination(sessionId)
    if (host && captured) {
      return await host.appendAgentStart(captured, { body, messageId }, Date.now())
    }
  } catch (error) {
    console.warn('[bots] chat status line failed', error)
  }
  return false
}
