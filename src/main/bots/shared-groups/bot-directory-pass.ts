import type { BotId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { RegisterBotsRequest } from '../../people/chat/chat-sync-agent-run-routes'
import type { BotHostSyncResult, RefusedBot } from '../../../shared/conversations/bot-host-wire'
import type { SyncAuth } from '../../people/people-sync-client'
import { registerLegacyDirectory } from './bot-directory-legacy-registration'
import type { BotDirectoryRegistration } from './bot-directory-register-payload'
import type { BotDirectorySyncDeps } from './bot-directory-sync-deps'
import { directoryPictureAnswer } from './bot-picture-share'

export type DirectoryPassInput = {
  deps: Pick<BotDirectorySyncDeps, 'preview' | 'hostRegistration' | 'registerBots'>
  account: AccountId | null
  request: RegisterBotsRequest
  canActivateHost: boolean
  skipUnownedBots: boolean
  isCurrent: () => boolean
  onOwnershipRefused: () => boolean
  /** The owner asked to move bots here from an offline computer. Called once that is attempted. */
  reclaim?: { attempted: () => void }
}

export type DirectoryPassResult = BotDirectoryRegistration & {
  /** Bots whose signed host lease this pass renewed. Legacy registration cannot prove one. */
  renewed: readonly BotId[]
  /** Whether a later pass may still activate this host. A signed registration settles it. */
  canActivateHost: boolean
}

/**
 * One registration round trip, in order of preference: the Preview enrollment directory, the
 * signed bot-host protocol, then the legacy register endpoint. The caller applies the result only
 * if the account generation is unchanged, so this function never touches directory state itself.
 */
export async function registerDirectoryPass(
  auth: SyncAuth,
  input: DirectoryPassInput
): Promise<DirectoryPassResult> {
  const { deps, account, request, canActivateHost, isCurrent } = input
  if (!isCurrent()) {
    return { ids: [], blockedBy: null, renewed: [], canActivateHost }
  }
  if (deps.preview) {
    if (!account) {
      return { ids: [], blockedBy: 'sign-in', renewed: [], canActivateHost }
    }
    const registration = await deps.preview.sync(auth, account, request, canActivateHost, isCurrent)
    return {
      ...registration,
      renewed: registration.ids,
      canActivateHost: canActivateHost && !deps.preview.hasPendingWork(request)
    }
  }
  if (deps.hostRegistration && account) {
    const signed = await deps.hostRegistration.sync(
      auth,
      account,
      request,
      canActivateHost,
      isCurrent
    )
    if (signed) {
      const latest = await reclaimOfflineBots(auth, account, input, signed)
      const refusedIds = latest.refused_bot_ids
      return {
        ids: latest.bots.map((bot) => bot.bot_id),
        blockedBy: refusedIds.length ? 'host' : null,
        ...(refusedIds.length
          ? { refused: { ids: refusedIds, bots: refusalDetails(latest) } }
          : {}),
        renewed: latest.bots
          .filter((bot) => bot.owner_account_id === account && bot.host_online)
          .map((bot) => bot.bot_id),
        canActivateHost: false,
        pictures: directoryPictureAnswer(latest.bots, latest.bot_pictures)
      }
    }
  }
  const legacy = await registerLegacyDirectory(
    deps.registerBots,
    auth,
    request,
    input.skipUnownedBots,
    input.onOwnershipRefused
  )
  return { ...legacy, renewed: [], canActivateHost }
}

function refusalDetails(result: BotHostSyncResult): RefusedBot[] | undefined {
  return result.refused_bots?.map(({ bot_id, reason }) => ({ botId: bot_id, reason }))
}

/** Runs only on the owner's request, then syncs again so the moved bots register in the same pass. */
async function reclaimOfflineBots(
  auth: SyncAuth,
  account: AccountId,
  { deps, request, reclaim, isCurrent }: DirectoryPassInput,
  signed: BotHostSyncResult
): Promise<BotHostSyncResult> {
  if (!reclaim || !deps.hostRegistration || !isCurrent()) {
    return signed
  }
  reclaim.attempted()
  // Only bots this computer still has, which also keeps the list within the server's batch limit.
  const local = new Set(request.bots.map((bot) => bot.bot_id))
  const offline = (refusalDetails(signed) ?? [])
    .filter((bot) => bot.reason === 'other_host_offline' && local.has(bot.botId))
    .map((bot) => bot.botId)
  if (!offline.length) {
    return signed
  }
  try {
    await deps.hostRegistration.reclaim(auth, account, offline, isCurrent)
  } catch (error) {
    // Keep the refusal on screen with its action instead of a generic sync failure.
    console.warn('[bot-directory-sync] could not move bots to this computer:', error)
    return signed
  }
  return (await deps.hostRegistration.sync(auth, account, request, false, isCurrent)) ?? signed
}
