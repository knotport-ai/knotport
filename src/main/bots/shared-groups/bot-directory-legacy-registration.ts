import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type { RegisterBotsRequest } from '../../people/chat/chat-sync-agent-run-routes'
import type { SyncAuth } from '../../people/people-sync-client'
import type {
  BotDirectoryRegisterFn,
  BotDirectoryRegistration
} from './bot-directory-register-payload'

export async function registerLegacyDirectory(
  register: BotDirectoryRegisterFn,
  auth: SyncAuth,
  request: RegisterBotsRequest,
  skipUnowned: boolean,
  onOwnershipRefused: () => boolean
): Promise<BotDirectoryRegistration> {
  if (!skipUnowned) {
    try {
      const bots = await register(auth, request)
      return { ids: bots.map((bot) => bot.bot_id), blockedBy: null }
    } catch (error) {
      if (
        !(error instanceof ChatRequestError) ||
        error.errorCode !== 'BOT_OWNERSHIP_FORBIDDEN' ||
        !onOwnershipRefused()
      ) {
        throw error
      }
    }
  }
  const bots = await register(auth, { ...request, skip_unowned_bots: true })
  return {
    ids: bots.map((bot) => bot.bot_id),
    blockedBy: bots.length < request.bots.length ? 'account' : null
  }
}
