import type { AgentSessionModelOption } from './agent-session-model-option'
import type { StructuredAgentSessionOptionState } from '../structured-agent-session-options'
import { catalogEffortLevels } from '../reconciliation/structured-agent-session-effective-effort'
import { listedModelDescribing } from './structured-agent-session-listed-model'

export function codexModelAllowsEffort(
  model: Pick<AgentSessionModelOption, 'efforts' | 'effortsKnown' | 'chatEfforts'> | undefined,
  effort: string | undefined
): boolean {
  if (!effort || !model || model.effortsKnown === false) {
    return true
  }
  const levels = [...model.efforts, ...(model.chatEfforts ?? [])]
  return levels.length === 0 || levels.some((level) => level.value === effort)
}

export function structuredAgentSessionListedCodexEfforts(
  state: StructuredAgentSessionOptionState,
  modelId: string | null
): string[] | undefined {
  const model =
    state.record.agent === 'codex' && modelId && state.verifiedModelIds
      ? listedModelDescribing(state.catalog?.models ?? [], state.verifiedModelIds, modelId)
      : undefined
  return model && model.effortsKnown !== false ? catalogEffortLevels(model.options) : undefined
}
