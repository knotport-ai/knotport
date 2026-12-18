import type { BotId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { RegisterBotsRequest } from '../../people/chat/chat-sync-agent-run-routes'
import type { SyncAuth } from '../../people/people-sync-client'
import { registerLegacyDirectory } from './bot-directory-legacy-registration'
import type { BotDirectoryRegistration } from './bot-directory-register-payload'
import type { BotDirectorySyncDeps } from './bot-directory-registration'

export type DirectoryPassInput = {
  deps: Pick<BotDirectorySyncDeps, 'preview' | 'hostRegistration' | 'registerBots'>
  account: AccountId | null
  request: RegisterBotsRequest
  canActivateHost: boolean
  skipUnownedBots: boolean
  isCurrent: () => boolean
  onOwnershipRefused: () => boolean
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
      return {
        ids: signed.bots.map((bot) => bot.bot_id),
        blockedBy: signed.refused_bot_ids.length ? 'host' : null,
        renewed: signed.bots
          .filter((bot) => bot.owner_account_id === account && bot.host_online)
          .map((bot) => bot.bot_id),
        canActivateHost: false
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
