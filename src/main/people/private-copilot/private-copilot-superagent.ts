// Superagent model inheritance and bounded read-only MEMORY.md context for Your Copilot.
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../shared/bots/chief-of-staff-policy'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { BOT_MEMORY_SEED, localBotHomeFilesystem, sandboxBotHome } from '../../bots/bot-home'
import { listeningProvider } from '../../bots/listening-provider'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { fallbackListeningModel, listeningCatalog } from '../../speech/listening-catalog'
import { listeningModelPicker } from '../../speech/listening-suggestions'
import type { ResolvedSourceControlAiGenerationParams } from '../../../shared/source-control/ai/source-control-ai-operation-resolution'

export const MAX_OWNER_MEMORY_CHARS = 2_000

function isActiveLocalBot(bot: Bot): boolean {
  return bot.hostId === 'local' && !bot.shareViewer && !bot.paused
}

/**
 * Picks the bot whose model & context Your Copilot inherits:
 * 1. Explicit per-conversation `preferredBotId` if active and local.
 * 2. Owner's primary Superagent (`isChiefOfStaffBot`).
 * 3. First active local bot.
 */
export function resolvePrivateCopilotBot(
  bots: readonly Bot[],
  preferredBotId?: string | null
): Bot | null {
  const local = bots.filter(isActiveLocalBot)
  if (preferredBotId) {
    const preferred = local.find((bot) => bot.id === preferredBotId)
    if (preferred) {
      return preferred
    }
  }
  return local.find((bot) => isChiefOfStaffBot(bot)) ?? local[0] ?? null
}

/**
 * Resolves the signed-in evaluation model using the same inheritance rules as Listening Copilot:
 * prefers the Superagent's (or preferred Bot's) configured model, then `fallbackListeningModel`,
 * then an available signed-in provider from the host catalog. Never selects an unsigned-in provider.
 */
export async function resolvePrivateCopilotEvaluationModel(deps: {
  runtime: KnotportRuntimeService | null
  settings: Parameters<typeof listeningCatalog>[0] | null
  bots: readonly Bot[]
  preferredBotId?: string | null
  resolveProvider?: typeof listeningProvider
}): Promise<ResolvedSourceControlAiGenerationParams | null> {
  if (!deps.settings) {
    return null
  }
  const catalog = listeningCatalog(deps.settings)
  if (catalog.size === 0) {
    return null
  }
  const targetBot = resolvePrivateCopilotBot(deps.bots, deps.preferredBotId)
  const settings = deps.settings
  const picker = targetBot
    ? listeningModelPicker({ getSettings: () => settings }, targetBot)
    : {
        models: [...catalog.keys()],
        selected: catalog.has(fallbackListeningModel)
          ? fallbackListeningModel
          : ([...catalog.keys()][0] ?? null)
      }

  const preferredLabel = picker.selected
  if (deps.runtime && targetBot) {
    const resolveProvider = deps.resolveProvider ?? listeningProvider
    const verified = await resolveProvider(deps.runtime, preferredLabel, targetBot).catch(
      () => null
    )
    if (!verified) {
      return null
    }
    const verifiedModel = verified.launch?.model
    const exactMatch = [...catalog.values()].find(
      (entry) =>
        entry.agentId === verified.agent &&
        (!verifiedModel ||
          entry.model === verifiedModel ||
          entry.model.startsWith(`${verifiedModel}-`))
    )
    if (exactMatch) {
      return exactMatch
    }
    const providerMatch = [...catalog.values()].find((entry) => entry.agentId === verified.agent)
    return providerMatch ?? null
  }

  return (
    (preferredLabel ? catalog.get(preferredLabel) : undefined) ?? [...catalog.values()][0] ?? null
  )
}

/**
 * Reads a bounded, symlink-safe, read-only excerpt of the owner's Superagent `MEMORY.md`
 * so Your Copilot can judge relevance against the owner's actual projects and context.
 */
export async function readSuperagentOwnerMemory(deps: {
  runtime: KnotportRuntimeService | null
  bots: readonly Bot[]
  maxChars?: number
  resolveBotHome?: (bot: Pick<Bot, 'folder'>, registered: string) => Promise<string | null>
}): Promise<string | null> {
  const runtime = deps.runtime
  if (!runtime) {
    return null
  }
  const superagent = deps.bots.find((bot) => isActiveLocalBot(bot) && isChiefOfStaffBot(bot))
  if (!superagent) {
    return null
  }
  let folder:
    | {
        folderPath?: string
        isArchived?: boolean
        connectionId?: string | null
        executionHostId?: string | null
      }
    | undefined
  try {
    folder = runtime.requireStore().getFolderWorkspace?.(superagent.folderWorkspaceId)
  } catch {
    return null
  }
  const resolveHome = deps.resolveBotHome ?? sandboxBotHome
  const home =
    folder?.folderPath &&
    !folder.isArchived &&
    !folder.connectionId &&
    (!folder.executionHostId || folder.executionHostId === superagent.hostId)
      ? await resolveHome(superagent, folder.folderPath).catch(() => null)
      : null
  if (!home) {
    return null
  }
  const realHome = await realpath(home).catch(() => null)
  const memoryPath = join(home, 'MEMORY.md')
  const resolved = await realpath(memoryPath).catch(() => null)
  if (!realHome || !resolved || resolved !== join(realHome, 'MEMORY.md')) {
    return null
  }
  const raw = await localBotHomeFilesystem.readText(memoryPath).catch(() => null)
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (!trimmed || trimmed === BOT_MEMORY_SEED.trim()) {
    return null
  }
  const limit = deps.maxChars ?? MAX_OWNER_MEMORY_CHARS
  return trimmed.length <= limit
    ? trimmed
    : `${sliceAtCodeUnitLimit(trimmed, limit - 1).trimEnd()}…`
}
