import type { Translate } from '@/i18n/use-translate'
import {
  AGENT_RUN_FAILURE_REASONS,
  isAgentRunFailureReasonCode
} from '../../../../shared/conversations/agent-run-failure-reason'

/** Why a delegation ended, in the reader's language where the service wrote it; a person's own words
 *  stay as they are. */
export function delegationReasonWords(reason: string, t: Translate): string {
  const code = Object.keys(AGENT_RUN_FAILURE_REASONS)
    .filter(isAgentRunFailureReasonCode)
    .find((entry) => AGENT_RUN_FAILURE_REASONS[entry] === reason.trim())
  switch (code) {
    case 'host_unavailable':
      return t(
        'conversations.delegation.reason.hostUnavailable',
        "The bot's computer did not come online in time."
      )
    case 'host_lost':
    case 'lease_attempts_exhausted':
      return t('conversations.delegation.reason.hostLost', "The bot's computer stopped responding.")
    case 'approval_timeout':
      return t(
        'conversations.delegation.reason.approvalTimeout',
        "The bot's owner did not approve in time."
      )
    case 'max_run_age_exceeded':
      return t('conversations.delegation.reason.tookTooLong', 'The bot took too long to finish.')
    case 'run_canceled':
      return t('conversations.delegation.reason.stopped', 'The run was stopped.')
    case 'run_failed':
      return t('conversations.delegation.reason.botFailed', 'The bot could not finish.')
    case undefined:
      return reason
  }
}
