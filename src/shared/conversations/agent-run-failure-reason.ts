// Why a bot run ended without an answer: the server's reason codes and the sentences it sends with them.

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
