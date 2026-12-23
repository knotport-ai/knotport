// Why a bot run ended without an answer: the server's reason codes and what is said of them here.

export const AGENT_RUN_FAILURE_REASONS = {
  host_unavailable: "The bot's computer did not come online in time.",
  host_lost: "The bot's computer stopped responding.",
  lease_attempts_exhausted: "The bot's computer stopped responding.",
  approval_timeout: "The bot's owner did not approve in time.",
  max_run_age_exceeded: 'The bot took too long to finish.',
  run_canceled: 'The run was stopped.',
  run_failed: 'The bot could not finish.'
} as const

export type AgentRunFailureReasonCode = keyof typeof AGENT_RUN_FAILURE_REASONS

export function isAgentRunFailureReasonCode(code: string): code is AgentRunFailureReasonCode {
  return Object.hasOwn(AGENT_RUN_FAILURE_REASONS, code)
}

/** The sentence for a code; a host's own codes read as a bot that could not finish. */
export function agentRunFailureReason(code: string): string {
  return AGENT_RUN_FAILURE_REASONS[isAgentRunFailureReasonCode(code) ? code : 'run_failed']
}

const CANCELED = 'Canceled'
const AGENT_RUN_CANCEL_REASONS: ReadonlyMap<string, string> = new Map([
  ['stopped', CANCELED],
  ['delegation_changed', 'The request was changed or withdrawn'],
  ['conversation_closed', 'The group was closed'],
  ['bot_removed', 'The bot was removed from the chat'],
  ['access_revoked', 'The person who asked may no longer use this bot'],
  ['bot_moved', 'The bot moved to another computer']
])

/** What is noted of a canceled run. The server may send no code, or one that is not known here. */
export function agentRunCancelReason(code: string | null | undefined): string {
  return AGENT_RUN_CANCEL_REASONS.get(code ?? '') ?? CANCELED
}
