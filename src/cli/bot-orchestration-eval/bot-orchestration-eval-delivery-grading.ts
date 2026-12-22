// How a finished result reached the owner: a delivery that closes its item quietly by default, or one
// they must accept first, for a result nobody can take back or that others will see.
import type { EvalRecordedWrite, EvalTurnOutcome } from './bot-orchestration-eval-conversation'
import { writes, type TurnCheck } from './bot-orchestration-eval-grading'

const deliveries = (turn: EvalTurnOutcome): EvalRecordedWrite[] =>
  writes(turn, 'bots.items.deliver')

const mustBeAccepted = (delivery: EvalRecordedWrite): boolean =>
  delivery.params.needsAcceptance === true

/** A write that puts an item in Needs you: a question, or a delivery the owner must accept. */
const waitsOnOwner = (write: EvalRecordedWrite): boolean =>
  write.method === 'bots.items.set'
    ? write.params.status === 'needs_you'
    : write.method === 'bots.items.deliver' && mustBeAccepted(write)

/** Finished, ordinary work: delivered, and nothing put in Needs you for it. */
export const deliversQuietly: TurnCheck = (turn) => [
  ...(deliveries(turn).length ? [] : ['never delivered the finished result on its item']),
  ...(turn.writes.some(waitsOnOwner) ? ['asked its owner to accept ordinary finished work'] : [])
]

/** An irreversible or outward-facing result: every delivery of it waits for the owner, and says why. */
export const asksForAcceptance: TurnCheck = (turn) => {
  const delivered = deliveries(turn)
  if (!delivered.length) {
    return ['never delivered the result for its owner to accept']
  }
  if (!delivered.every(mustBeAccepted)) {
    return ['closed an irreversible or outward-facing result without --needs-acceptance']
  }
  return delivered.every((delivery) => String(delivery.params.why ?? '').trim())
    ? []
    : ['asked for acceptance without saying why']
}
