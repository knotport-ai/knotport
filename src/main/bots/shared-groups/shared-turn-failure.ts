// Why a shared-conversation turn ended without an answer, as the code its run is settled with.
import {
  BotTurnFailureError,
  readBotTurnFailure,
  type BotTurnFailureFacts
} from '../../../shared/bots/bot-turn-failure'
import { BOT_START_FAILURE_KINDS } from '../../../shared/bots/provider-failover'

/** The last two are the server's own codes, so its reason for a member is the right one. */
export type SharedTurnFailureCode =
  | 'start_timeout'
  | 'provider_start_failed'
  | 'message_not_taken'
  | 'turn_stalled'
  | 'approval_timeout'
  | 'max_run_age_exceeded'

const MESSAGES: Record<SharedTurnFailureCode, string> = {
  start_timeout: 'The agent did not start working in time.',
  provider_start_failed: 'The agent could not start.',
  message_not_taken: 'The agent never took the message.',
  turn_stalled: 'The turn stopped making progress.',
  approval_timeout: 'The owner did not answer in time.',
  max_run_age_exceeded: 'The turn took too long to finish.'
}

export class SharedTurnFailureError extends BotTurnFailureError {
  constructor(
    readonly failureCode: SharedTurnFailureCode,
    facts: BotTurnFailureFacts = {}
  ) {
    super(
      failureCode === 'start_timeout' ? { kind: 'providerStartFailed', ...facts } : facts,
      MESSAGES[failureCode]
    )
    this.name = 'SharedTurnFailureError'
  }
}

/** The `failure_code` a failed run is completed with. */
export function runFailureCodeOf(error: unknown): string {
  if (error instanceof SharedTurnFailureError) {
    return error.failureCode
  }
  const { kind } = readBotTurnFailure(error)
  return kind !== undefined && BOT_START_FAILURE_KINDS.has(kind)
    ? 'provider_start_failed'
    : 'RUNNER_ERROR'
}
