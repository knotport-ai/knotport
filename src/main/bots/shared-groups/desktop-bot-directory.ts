import type { Bot } from '../../../shared/bot-types'
import type { BotId } from '../../../shared/conversations/chat-view'
import type { chatSyncClient } from '../../people/chat/chat-sync-client'
import type { WithSyncAuth } from '../../people/people-service'
import { getDesktopOwnerCommandSigner } from '../../security/owner-command-signer'
import { enrolledMacDesktopOwner } from '../../startup/mac-desktop-owner-admission'
import { createSharedBotPictures } from '../bot-shared-picture'
import type { BotController } from '../bot-controller'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { installBotDirectoryRecovery } from './bot-directory-recovery'
import { BotDirectorySync } from './bot-directory-sync'
import {
  BOT_DIRECTORY_SYNC_ENV,
  CANONICAL_BOT_HOST_KEY_ENV,
  botDirectorySyncOff
} from './bot-directory-sync-switch'
import { BotHostRegistration } from './bot-host-registration'
import { createPreviewBotDirectory, previewBotEnrollmentOn } from './preview-bot-directory'

export async function configureCanonicalBotHost(
  env: NodeJS.ProcessEnv = process.env
): Promise<boolean> {
  const enrolled = enrolledMacDesktopOwner()
  const hostKey = enrolled?.policy.original.hostKeyId ?? env[CANONICAL_BOT_HOST_KEY_ENV]
  if (hostKey === undefined) {
    return false
  }
  if (!enrolled && (!botDirectorySyncOff(env) || previewBotEnrollmentOn(env))) {
    throw new Error(
      'Use the canonical Bot host with directory sync off on its original installation'
    )
  }
  await getDesktopOwnerCommandSigner().requireBotHostKey(hostKey)
  if (enrolled && !enrolled.stillEnrolled()) {
    throw new Error('The original desktop enrollment was withdrawn during startup.')
  }
  return true
}

/** The bots' pictures, made small by the host's image encoder. Node hosts have none, and their bots share
 *  only a shipped drawing, or their face. */
function sharedPicturesOf(
  bots: () => Pick<BotController, 'readAvatarDrawing' | 'readAvatarImage'> | null | undefined
) {
  return createSharedBotPictures({
    readDrawing: async (botId) => (await bots()?.readAvatarDrawing(botId)) ?? null,
    readImage: async (botId) => (await bots()?.readAvatarImage(botId)) ?? null,
    encodePng: (bytes, maxEdge) =>
      getRuntimeDesktopSurface().encodeRepoIconPng?.(bytes, maxEdge) ?? null
  })
}

export function createDesktopBotDirectory(options: {
  client: ReturnType<typeof chatSyncClient>
  profileDirectory?: string
  listBots: () => readonly Bot[]
  /** Where the bots' saved pictures are read, to share a shipped drawing or a small copy with their groups. */
  pictureBots?: () =>
    | Pick<BotController, 'readAvatarDrawing' | 'readAvatarImage'>
    | null
    | undefined
  withAuth: WithSyncAuth
  getAccountId: () => string | null
  onRegisteredBotsChanged: () => void
  canonicalBotHost?: boolean
}) {
  const directorySyncOff = botDirectorySyncOff()
  const { profileDirectory } = options
  if (options.canonicalBotHost && !profileDirectory) {
    throw new Error('The original Bot runtime requires its profile directory')
  }
  const previewEnabled = profileDirectory && (options.canonicalBotHost || previewBotEnrollmentOn())
  const off = directorySyncOff && !previewEnabled
  if (off) {
    console.warn(
      `[bot-directory-sync] off: ${BOT_DIRECTORY_SYNC_ENV}=off, so this computer does not register its bots with Knotport Cloud`
    )
  }
  const hostRegistration = new BotHostRegistration(options.client, getDesktopOwnerCommandSigner)
  const preview = previewEnabled
    ? createPreviewBotDirectory(
        hostRegistration,
        profileDirectory,
        options.listBots,
        options.onRegisteredBotsChanged
      )
    : undefined
  const listBots = () => {
    if (off) {
      return []
    }
    const bots = options.listBots()
    const ids = preview?.admittedIds()
    return ids ? bots.filter((bot) => ids.some((id) => id === bot.id)) : bots
  }
  const directory = new BotDirectorySync({
    listBots,
    ...(options.pictureBots ? { sharedPictures: sharedPicturesOf(options.pictureBots) } : {}),
    withAuth: options.withAuth,
    registerBots: options.client.registerBots,
    isSignedIn: () => options.getAccountId() !== null,
    getAccountId: options.getAccountId,
    hostRegistration,
    replaceUnreadableKey: () => getDesktopOwnerCommandSigner().replaceUnreadableKey(),
    off,
    preview,
    onRegisteredBotsChanged: options.onRegisteredBotsChanged
  })
  void preview
    ?.load()
    .then(() => {
      options.onRegisteredBotsChanged()
      directory.scheduleSync()
    })
    .catch((error) =>
      console.warn('[bot-directory-sync] could not load Preview enrollment:', error)
    )
  return {
    directory,
    hostRegistration,
    /** Reconnects and OS wake re-register promptly instead of waiting for the retry timer. */
    recovery: installBotDirectoryRecovery(directory),
    listBots: () => {
      const bots = listBots()
      if (!preview) {
        return bots
      }
      const active = directory.snapshot().registeredLocalIds
      return bots.filter((bot) => !bot.paused && active.some((id) => id === bot.id))
    },
    preview: preview && {
      enrolledRoutes: options.canonicalBotHost ? preview.enrolledRoutes : undefined,
      async record(bot: Bot, admit: boolean) {
        await preview.record(bot, admit)
        options.onRegisteredBotsChanged()
        if (admit) {
          void directory.syncNow()
        }
      },
      async admit(bot: Bot) {
        await preview.admit(bot)
        options.onRegisteredBotsChanged()
        await directory.syncNow()
      },
      async retire(id: BotId) {
        await preview.retire(id)
        options.onRegisteredBotsChanged()
        void directory.syncNow()
      },
      retireDeleted: options.canonicalBotHost
        ? async (id: BotId) => {
            await preview.retire(id, true)
            options.onRegisteredBotsChanged()
            void directory.syncNow()
          }
        : undefined
    },
    onBotsWritten() {
      directory.scheduleSync()
    }
  }
}
