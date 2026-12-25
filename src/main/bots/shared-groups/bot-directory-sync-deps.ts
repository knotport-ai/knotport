import type { Bot } from '../../../shared/bot-types'
import type { WithSyncAuth } from '../../people/people-service'
import type { SharedBotPicture } from '../bot-shared-picture'
import type { BotDirectoryRegisterFn } from './bot-directory-register-payload'
import type { BotHostRegistration } from './bot-host-registration'
import type { createPreviewBotDirectory } from './preview-bot-directory'

export type BotDirectorySyncDeps = {
  listBots: () => readonly Bot[]
  /** What each listed bot shares of its picture, by bot id. Without it every bot shows its face. */
  sharedPictures?: (bots: readonly Bot[]) => Promise<ReadonlyMap<string, SharedBotPicture>>
  withAuth: WithSyncAuth
  registerBots: BotDirectoryRegisterFn
  getDeviceId?: () => string | null
  getAccountId?: () => string | null
  hostRegistration?: BotHostRegistration
  /** Starts a new installation key when the saved one cannot be read. Only for an owner's request. */
  replaceUnreadableKey?: () => Promise<void>
  isSignedIn: () => boolean
  /** `KNOTPORT_BOT_DIRECTORY_SYNC=off`: never register, so another host keeps the bots' routing. */
  off?: boolean
  preview?: Pick<
    ReturnType<typeof createPreviewBotDirectory>,
    'hasEntries' | 'hasPendingWork' | 'snapshot' | 'resetInspection' | 'sync'
  >
  debounceMs?: number
  keepaliveMs?: number
  /** First automatic retry after a transient failure. Doubles per failure up to one minute. */
  retryMs?: number
  onRegisteredBotsChanged?: () => void
}
