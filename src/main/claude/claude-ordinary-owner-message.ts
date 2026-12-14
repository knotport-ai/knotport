import { agentJournalSubmissionKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  beginOrdinaryOwnerInput,
  ordinaryOwnerInputCurrent,
  type OrdinaryOwnerLaunch
} from '../security/ordinary-owner-execution'
import { claudePromptUuidForSubmission } from './structured/lifecycle/claude-structured-session-id'

/** Called in the SDK writer just before it yields an envelope to the child. */
export async function authorizeClaudeOrdinaryOwnerMessage(
  grant: OrdinaryOwnerLaunch,
  message: Record<string, unknown>,
  beforeDispatch?: () => Promise<void>
): Promise<void> {
  const messageId = grant.messageId
  const expected = claudePromptUuidForSubmission(
    grant.sessionId,
    agentJournalSubmissionKey(messageId)
  )
  const check = () => {
    if (
      grant.started ||
      !ordinaryOwnerInputCurrent(grant, messageId) ||
      message.type !== 'user' ||
      message.uuid !== expected
    ) {
      throw new Error('The provider input no longer matches the current local owner submission')
    }
  }
  check()
  await beforeDispatch?.()
  check()
  beginOrdinaryOwnerInput(grant)
}
