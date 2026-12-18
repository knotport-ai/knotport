import { OrchestrationError } from '../orchestration-error'
import type { FederationAttachStartInput } from '../../../../shared/rpc-contract/orchestration/orchestration-federation-start-params'
import {
  isWorkerStartTimeoutWithinTimerLimit,
  resolveWorkerStartReadinessTimeoutMs
} from '../../../../shared/orchestration/orchestration-timing-budgets'
import { assertWorkerStartTaskSpecWithinPromptBudget } from '../../rpc/methods/orchestration/worker/start/admission/worker-start-prompt-budget'

export async function validateFederationAttach(params: FederationAttachStartInput) {
  await assertWorkerStartTaskSpecWithinPromptBudget(params.taskSpec)
  if (!isWorkerStartTimeoutWithinTimerLimit(params.timeoutMs)) {
    throw new OrchestrationError(
      'invalid_argument',
      '--timeout-ms is too large for worker-start transport grace; the derived timeout must fit within the timer limit.'
    )
  }
  const readinessTimeoutMs = resolveWorkerStartReadinessTimeoutMs(params.timeoutMs)
  if (params.worktree === 'current' || params.worktree === 'new-child') {
    throw new OrchestrationError(
      'invalid_argument',
      'A remote worker requires an exact existing worktree or new-top-level.'
    )
  }

  return readinessTimeoutMs
}
