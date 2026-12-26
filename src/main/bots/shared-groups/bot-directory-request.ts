import type { BotId } from '../../../shared/conversations/chat-view'
import type { RegisterBotsRequest } from '../../people/chat/chat-sync-agent-run-routes'
import { readSharedPictures } from '../bot-shared-picture'
import { buildRegisterBotsRequest } from './bot-directory-register-payload'
import type { BotDirectorySyncDeps } from './bot-directory-sync-deps'
import type { BotPictureShare, PicturePass } from './bot-picture-share'

/** One pass's registration of every local bot, with what each sends of its own picture. */
export async function directoryRequest(
  deps: Pick<BotDirectorySyncDeps, 'listBots' | 'sharedPictures' | 'getDeviceId'>,
  share: BotPictureShare,
  previousBotIds: ReadonlySet<BotId>
): Promise<{ request: RegisterBotsRequest; currentBotIds: Set<BotId>; pictures: PicturePass }> {
  const bots = deps.listBots()
  const pictures = share.plan(bots, await readSharedPictures(deps.sharedPictures, bots))
  const built = buildRegisterBotsRequest({
    bots,
    pictures: pictures.sends,
    previousBotIds,
    deviceId: deps.getDeviceId?.() ?? null,
    replaceHostBindings: true
  })
  return { ...built, pictures }
}
