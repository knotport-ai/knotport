import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  ANTIGRAVITY_ACP_DIALECT,
  antigravityModelChoices
} from '../acp/acp-dialects/antigravity-dialect'
import { acpModelMenuModels } from '../acp/options/acp-model-menu'
import type { AntigravityChatAuthConfig } from '../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import { savedChatAuthIsPersonal } from './antigravity-chat-route'

/** `agy models` prints "<id>\t<name>" per model and level; the menu is the one a chat builds. */
export function parseAgyModelListing(stdout: string): AgentSessionModelOption[] {
  const availableModels = stdout.split(/\r?\n/).flatMap((line) => {
    const [modelId, name, ...extra] = line.split('\t').map((field) => field.trim())
    return modelId && name && extra.length === 0 ? [{ modelId, name }] : []
  })
  const options = antigravityModelChoices(availableModels).map(({ id, label }) => ({
    value: id,
    name: label
  }))
  return acpModelMenuModels({
    dialect: ANTIGRAVITY_ACP_DIALECT,
    modelOption: { type: 'select', id: 'model', name: 'Model', currentValue: '', options },
    effortOption: null,
    state: { availableModels, currentModelId: '' },
    currentModel: undefined
  })
}

/** Keep the chat's order and known menus. A CLI listing can add newly rolled-out models and
 *  report variants for models the disposable chat hasn't switched to. */
export async function supplementAgySessionModels({
  models,
  antigravityChatAuth,
  runAgent
}: {
  models: AgentSessionModelOption[]
  antigravityChatAuth: AntigravityChatAuthConfig | undefined
  runAgent: (args: readonly string[]) => Promise<string>
}): Promise<AgentSessionModelOption[]> {
  if (!savedChatAuthIsPersonal(antigravityChatAuth)) {
    return models
  }
  const stdout = await runAgent(['models']).catch(() => '')
  const listed = new Map(parseAgyModelListing(stdout).map((row) => [row.id, row]))
  const combined = models.map((row) => {
    const cli = listed.get(row.id)
    listed.delete(row.id)
    if (row.effortsKnown !== false || !cli?.efforts.length) {
      return row
    }
    const { effortsKnown: _unknown, ...known } = row
    return { ...known, efforts: cli.efforts }
  })
  return [...combined, ...listed.values()]
}
