// How a dispatch preamble is written into a worker's terminal.
import type { RuntimeAgentPromptWriteOptions } from '../../../terminal/input/agent-prompt-write-options'
import { KNOTPORT_DISPATCH_PROMPT_LEAD_LINE } from '../../../../../shared/orchestration/workers/knotport-dispatch-status-prompt'

export type DispatchPreambleSendOptions = Pick<
  RuntimeAgentPromptWriteOptions,
  'leadLine' | 'acceptQueued' | 'observationTimeoutMs' | 'requestId' | 'inputKind' | 'beforeWrite'
>

export function dispatchPreambleSendOptions(requestId: string): DispatchPreambleSendOptions {
  // Why: a delayed provider hook must not revoke an accepted Dispatch.
  return {
    inputKind: 'orchestration',
    leadLine: KNOTPORT_DISPATCH_PROMPT_LEAD_LINE,
    acceptQueued: true,
    observationTimeoutMs: 0,
    requestId
  }
}
