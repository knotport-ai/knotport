import {
  buildAgentPromptPasteBytes,
  agentPromptTakesLeadLine
} from '../../../../../../../../shared/agent-launch/startup/agent-prompt-injection'
import { isTuiAgent } from '../../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import { KNOTPORT_DISPATCH_PROMPT_LEAD_LINE } from '../../../../../../../../shared/orchestration/workers/knotport-dispatch-status-prompt'
import {
  isWorkerStartTaskSpecTooLarge,
  ORCHESTRATION_WORKER_START_PROMPT_MAX_BYTES,
  ORCHESTRATION_WORKER_START_TASK_SPEC_MAX_BYTES
} from '../../../../../../../../shared/orchestration/workers/orchestration-worker-start-prompt-budget'
import { OrchestrationError } from '../../../../../../orchestration/orchestration-error'

export async function assertWorkerStartTaskSpecWithinPromptBudget(spec: string): Promise<void> {
  if (!(await isWorkerStartTaskSpecTooLarge(spec))) {
    return
  }
  throw new OrchestrationError(
    'worker_prompt_too_large',
    `Worker Task spec exceeds the ${ORCHESTRATION_WORKER_START_TASK_SPEC_MAX_BYTES}-byte worker-start limit. Shorten the spec or place large context in a workspace file and reference its path. No Task, Dispatch, worktree, or terminal effects were applied.`,
    {
      maxTaskSpecBytes: ORCHESTRATION_WORKER_START_TASK_SPEC_MAX_BYTES,
      effectsApplied: false,
      nextSteps: ['Shorten the Task spec or save large context in the workspace and reference it.']
    }
  )
}

/** Recheck after assembly, when the actual handles, platform and optional sections are known.
 * Admission already bounded the spec. This later guard must not claim no launch effects. */
export function assertWorkerStartPromptWithinBudget(
  preamble: string,
  terminal?: { agent?: string; pointer?: boolean }
): void {
  const agent = isTuiAgent(terminal?.agent) ? terminal.agent : undefined
  const lead =
    terminal && !terminal.pointer && agentPromptTakesLeadLine(agent)
      ? KNOTPORT_DISPATCH_PROMPT_LEAD_LINE
      : undefined
  const bytes = Buffer.byteLength(terminal ? buildAgentPromptPasteBytes(preamble, lead) : preamble)
  const maxBytes = ORCHESTRATION_WORKER_START_PROMPT_MAX_BYTES
  if (bytes > maxBytes) {
    throw new OrchestrationError(
      'worker_prompt_too_large',
      `Assembled worker prompt is ${bytes} bytes, above the ${maxBytes}-byte limit. Shorten the task or reference a workspace file.`,
      { bytes, maxBytes }
    )
  }
}
