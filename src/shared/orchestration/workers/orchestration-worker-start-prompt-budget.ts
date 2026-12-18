import { getMaxTerminalPasteBytesForIngestMs } from '../../agent-launch/startup/agent-prompt-injection'
import {
  AGENT_PROMPT_EFFECT_TIMEOUT_MS,
  ORCHESTRATION_WORKER_START_CLIENT_GRACE_MS
} from '../orchestration-timing-budgets'
import {
  isTerminalInputTooLargeWithYield,
  TERMINAL_INPUT_CHUNK_MAX_BYTES,
  TERMINAL_INPUT_MAX_BYTES
} from '../../terminal/input/terminal-input'

const WORKER_START_PROMPT_INGEST_BUDGET_MS =
  ORCHESTRATION_WORKER_START_CLIENT_GRACE_MS - AGENT_PROMPT_EFFECT_TIMEOUT_MS
const WORKER_START_PREAMBLE_RESERVED_BYTES = TERMINAL_INPUT_CHUNK_MAX_BYTES * 4

/** Keeps worst-case Windows ingest plus effect settlement inside worker-start's fixed RPC grace.
 *  Only Windows ConPTY's slow paste ingest needs that cap; a Windows brief read through the pointer,
 *  and every other host, ingests fast enough for the general terminal input limit. */
export function workerStartPromptMaxBytes(
  platform: NodeJS.Platform = process.platform,
  usesWindowsBriefPointer = false
): number {
  if (platform === 'win32' && usesWindowsBriefPointer) {
    return TERMINAL_INPUT_MAX_BYTES
  }
  return Math.min(
    TERMINAL_INPUT_MAX_BYTES,
    getMaxTerminalPasteBytesForIngestMs(platform, WORKER_START_PROMPT_INGEST_BUDGET_MS)
  )
}

/** Task body limit; the rest of the prompt budget is reserved for Knotport's fixed dispatch preamble.
 *  Admission runs before placement says whether a Windows brief is pasted, so Windows keeps its cap. */
export function workerStartTaskSpecMaxBytes(platform: NodeJS.Platform = process.platform): number {
  return workerStartPromptMaxBytes(platform) - WORKER_START_PREAMBLE_RESERVED_BYTES
}

export function isWorkerStartTaskSpecTooLarge(
  spec: string,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  return isTerminalInputTooLargeWithYield(spec, workerStartTaskSpecMaxBytes(platform))
}
