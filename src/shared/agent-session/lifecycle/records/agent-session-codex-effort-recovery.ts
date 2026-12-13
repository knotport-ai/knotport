import type { CodexEffortChoices } from './agent-session-codex-efforts'
import { isAgentSessionOptions } from '../provider-switch/agent-session-provider-switch'

export type CodexEffortRecoveryEntry = {
  model?: string
  effort?: string
  remembered?: Record<string, string>
  receipt?: CodexEffortChoices
}

function readReceipt(value: unknown): CodexEffortChoices | undefined {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('scope' in value) ||
    typeof value.scope !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.scope) ||
    !('model' in value) ||
    typeof value.model !== 'string' ||
    !('remembered' in value) ||
    !isAgentSessionOptions(value.remembered)
  ) {
    return undefined
  }
  return {
    scope: value.scope,
    model: value.model,
    ...('effort' in value && typeof value.effort === 'string' ? { effort: value.effort } : {}),
    remembered: value.remembered
  }
}

/** Retain evidence only. An archive is never a source of live execution options. */
export function keepCodexEffortRecovery(
  archive: readonly CodexEffortRecoveryEntry[] | undefined,
  model: string | undefined,
  effort: string | undefined,
  remembered: unknown,
  receiptValue: unknown
): readonly CodexEffortRecoveryEntry[] | undefined {
  const receipt = readReceipt(receiptValue)
  const oldChoices = isAgentSessionOptions(remembered) && Object.keys(remembered).length > 0
  if (effort === undefined && !oldChoices && !receipt) {
    return archive
  }
  const entry: CodexEffortRecoveryEntry = {
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(oldChoices ? { remembered } : {}),
    ...(receipt ? { receipt } : {})
  }
  const key = JSON.stringify(entry)
  const retained = Array.isArray(archive) ? archive : []
  return retained.some((saved) => JSON.stringify(saved) === key) ? archive : [...retained, entry]
}
