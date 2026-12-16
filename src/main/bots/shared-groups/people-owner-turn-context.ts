// Active verified owner turn registry for People chats (1:1 DMs) and unified People groups.
// Fail-closed: only populated by the host while executing a server-verified owner `@mention`
// (`isOwnerRequest === true && !confined`) and always cleared when the turn finishes or aborts.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { isSessionTainted } from '../../security/taint-policy'

export type ActivePeopleOwnerTurn = Readonly<{
  sessionId: string
  botId: string
  conversationId: ConversationId
  conversationKind: 'direct' | 'group'
  conversationTitle: string
  ownerAccountId: AccountId
  operationId?: string
  triggerMessageId?: string
  threadId?: string
  runId: string
}>

const activeTurns = new Map<string, Set<ActivePeopleOwnerTurn>>()
const knownPeopleSessions = new Set<string>()

/** Records a session ID as belonging to a People 1:1 DM or unified People group (not a local Bot Group). */
export function rememberPeopleBotSession(sessionId: string | null | undefined): void {
  if (sessionId) {
    knownPeopleSessions.add(sessionId)
  }
}

/** True when `sessionId` was bound or executed as a People 1:1 DM or unified People group session. */
export function isKnownPeopleBotSession(sessionId: string | null | undefined): boolean {
  if (!sessionId) {
    return false
  }
  return activeTurns.has(sessionId) || knownPeopleSessions.has(sessionId)
}

/** Registers a verified owner People-chat turn for the duration of its execution. */
export function registerActivePeopleOwnerTurn(turn: ActivePeopleOwnerTurn): () => void {
  if (turn.sessionId.includes('-confined-')) {
    return () => {}
  }
  knownPeopleSessions.add(turn.sessionId)
  const frozen: ActivePeopleOwnerTurn = Object.freeze({ ...turn })
  const running = activeTurns.get(turn.sessionId) ?? new Set<ActivePeopleOwnerTurn>()
  running.add(frozen)
  activeTurns.set(turn.sessionId, running)
  return () => {
    running.delete(frozen)
    if (!running.size && activeTurns.get(turn.sessionId) === running) {
      activeTurns.delete(turn.sessionId)
    }
  }
}

/** Returns the active verified owner People-chat turn for `sessionId`, or null when none is live. */
export function getActivePeopleOwnerTurn(
  sessionId: string | null | undefined
): ActivePeopleOwnerTurn | null {
  if (!sessionId || sessionId.includes('-confined-') || isSessionTainted(sessionId)) {
    return null
  }
  return activeTurns.get(sessionId)?.values().next().value ?? null
}

/** Returns true iff `sessionId` is currently executing a verified owner People-chat turn. */
export function isActivePeopleOwnerTurn(
  sessionId: string | null | undefined,
  botId?: string
): boolean {
  const turn = getActivePeopleOwnerTurn(sessionId)
  return turn !== null && (botId === undefined || turn.botId === botId)
}

/** Canonical origin reference for a task or handoff created from a People chat or group. */
export function peopleOwnerTurnOriginRef(turn: ActivePeopleOwnerTurn): string {
  return turn.conversationKind === 'direct'
    ? `dm:${turn.conversationId}`
    : `group:${turn.conversationId}`
}

/** Test-only helper to reset in-memory state between isolated test cases. */
export function resetActivePeopleOwnerTurnsForTest(): void {
  activeTurns.clear()
  knownPeopleSessions.clear()
}

/** The journal's operation must still have a live, distinct, verified claim in this thread. */
export function matchingPeopleOwnerRun(turn: ActivePeopleOwnerTurn, operationId: string) {
  if (!turn.triggerMessageId || !turn.runId || !getActivePeopleOwnerTurn(turn.sessionId)) {
    return false
  }
  return [...(activeTurns.get(turn.sessionId) ?? [])].some(
    (prior) =>
      prior.operationId === operationId &&
      prior.botId === turn.botId &&
      prior.ownerAccountId === turn.ownerAccountId &&
      prior.conversationId === turn.conversationId &&
      prior.threadId === turn.threadId &&
      prior.conversationKind === turn.conversationKind &&
      !!prior.triggerMessageId &&
      prior.triggerMessageId !== turn.triggerMessageId &&
      !!prior.runId &&
      prior.runId !== turn.runId
  )
}
