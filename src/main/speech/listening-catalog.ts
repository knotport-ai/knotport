import { getAgentSessionOptionLaunchCatalog } from '../../shared/agent-session/options/agent-session-option-catalog'
import { getCommitMessageAgentSpec } from '../../shared/source-control/ai/generation/commit-message-agent-spec'
import { LOCAL_COMMIT_MESSAGE_HOST_KEY } from '../../shared/source-control/ai/generation/commit-message-host-key'
import { getTextGenerationModels } from '../../shared/source-control/ai/settings/source-control-ai-model-selection'
import { normalizeSourceControlAiSettings } from '../../shared/source-control/ai/settings/source-control-ai-settings'
import type { ResolvedSourceControlAiGenerationParams } from '../../shared/source-control/ai/source-control-ai-operation-resolution'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'

export const fallbackListeningModel = 'Gemini 4 Neon'

export function listeningCatalog(settings: ReturnType<RuntimeStore['getSettings']>) {
  const source = normalizeSourceControlAiSettings(
    settings.sourceControlAi,
    settings.commitMessageAi
  )
  const models = new Map<string, ResolvedSourceControlAiGenerationParams>()
  // Only built-in, tool-free runners. Never import a command template or custom flags.
  for (const agentId of ['antigravity', 'claude', 'codex'] as const) {
    const spec = getCommitMessageAgentSpec(agentId)
    if (
      !spec ||
      settings.disabledTuiAgents?.includes(agentId) ||
      settings.agentCmdOverrides?.[agentId]?.trim()
    ) {
      continue
    }
    if (agentId === 'antigravity') {
      models.set(fallbackListeningModel, { agentId, model: 'gemini-4-neon-low' })
      for (const effort of ['medium', 'high', 'xhigh']) {
        models.set(`${fallbackListeningModel} (${effort})`, {
          agentId,
          model: `gemini-4-neon-${effort}`
        })
      }
    }
    const launchModels = getAgentSessionOptionLaunchCatalog(agentId)?.models ?? []
    const catalog = getTextGenerationModels(
      [...spec.models, ...launchModels.map(({ id, label }) => ({ id, label }))],
      source,
      settings.commitMessageAi,
      LOCAL_COMMIT_MESSAGE_HOST_KEY,
      agentId
    )
    for (const { id } of catalog) {
      if (
        id !== 'default' &&
        /^[\w./:-]+$/.test(id) &&
        !id.startsWith('-') &&
        !(agentId === 'antigravity' && id.startsWith('gemini-4-neon'))
      ) {
        models.set(`${spec.label} · ${id}`, { agentId, model: id })
      }
    }
  }
  return models
}
