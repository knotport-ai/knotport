import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'

/** The switch and the continuation are separate host calls. A send between them must
 * not open a competing turn. The writer verifies the failed opener before using this hint. */
export type BotFailoverReservation = {
  ownerBotId: string
  failedTurn: string
  operationId: string
}

const moving = new Map<string, BotFailoverReservation>()

export function botFailoverReservation(sessionId: string) {
  return moving.get(sessionId)
}

export async function withBotFailoverReservation<T>(
  sessionId: string,
  ownerBotId: string,
  failedTurn: string,
  move: (operationId: string) => Promise<T>
): Promise<T> {
  const reservation = {
    ownerBotId,
    failedTurn,
    operationId: mintAgentSessionOperationId(Date.now())
  }
  moving.set(sessionId, reservation)
  try {
    return await move(reservation.operationId)
  } finally {
    if (moving.get(sessionId) === reservation) {
      moving.delete(sessionId)
    }
  }
}

const deciding = new Map<string, string>()

/** Presentation only, from the synchronous failure event until the asynchronous
 * provider decision. A negative decision must republish the paused queue. */
export function observeBotFailure(sessionId: string, turn: string) {
  deciding.set(sessionId, turn)
  return () => {
    if (deciding.get(sessionId) === turn) {
      deciding.delete(sessionId)
    }
  }
}

export function botFailurePending(sessionId: string, turn: string) {
  return deciding.get(sessionId) === turn
}
