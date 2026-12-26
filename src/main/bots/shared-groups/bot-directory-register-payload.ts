// Registers local Bots to `POST /v1/cloud/bots/register` on sign-in and on Bot create/edit/delete.
// Strictly publishes public metadata + host binding only (never prompts, memory, or local paths).
import { avatarPresetReference } from '../../../shared/avatars/drawing/avatar-preset-reference'
import { botFaceSeed } from '../../../shared/bot-avatar'
import type { Bot } from '../../../shared/bot-types'
import { BotIdSchema, type BotId } from '../../../shared/conversations/chat-view'
import { BOT_DISCUSSION_PROTOCOL_VERSION } from '../../../shared/conversations/discussion'
import type { BotAccessScope, BotAvatarDescriptor } from '../../../shared/conversations/chat-wire'
import type { RegisterBotsResponse } from '../../../shared/conversations/group-wire'
import type { BotDirectoryBlock, RefusedBot } from '../../../shared/conversations/bot-host-wire'
import type { SyncAuth } from '../../people/people-sync-client'
import type {
  RegisterBotPayload,
  RegisterBotsRequest
} from '../../people/chat/chat-sync-agent-run-routes'
import {
  keepReference,
  type DirectoryPictureAnswer,
  type SharedPictureSend
} from './bot-picture-share'

export type BotDirectoryRegisterFn = (
  auth: SyncAuth,
  body: RegisterBotsRequest
) => Promise<Pick<RegisterBotsResponse, 'bots' | 'bot_pictures'>>

export type BotDirectoryRegistration = {
  ids: readonly BotId[]
  blockedBy: BotDirectoryBlock | null
  /** Only the signed host protocol says which bots it refused. */
  refused?: { ids: readonly BotId[]; bots?: readonly RefusedBot[] }
  /** What the answer says about the bots' own pictures. */
  pictures?: DirectoryPictureAnswer
}

const MAX_DISPLAY_NAME_LENGTH = 120
const FORBIDDEN_PATH_PATTERN =
  /(?:^|[\s"'`])(?:\/Users\/|\/home\/|\/private\/|\/var\/|\/tmp\/|~\/|file:\/\/|[A-Za-z]:[/\\])|\.\.[/\\]/i

function sanitizeDisplayName(name: string, fallbackId: string): string {
  const cleaned = name
    .replace(/[\r\n\t\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || FORBIDDEN_PATH_PATTERN.test(cleaned)) {
    return fallbackId.slice(0, MAX_DISPLAY_NAME_LENGTH)
  }
  return cleaned.slice(0, MAX_DISPLAY_NAME_LENGTH)
}

function sanitizeSeed(bot: Pick<Bot, 'id' | 'avatar'>): string {
  const raw = botFaceSeed(bot)
  const candidate =
    FORBIDDEN_PATH_PATTERN.test(raw) || raw.includes('/') || raw.includes('\\') ? bot.id : raw
  const cleaned = candidate
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
  return cleaned || 'bot-seed'
}

/** The face every app can draw, plus the picture the owner shares, which apps that can draw it show
 *  instead: a shipped drawing by name, a picture's small copy, or the server's own copy by its digest.
 *  The seed stays, so an app that can't draw the picture shows the face it showed before. */
function avatarDescriptor(
  bot: Pick<Bot, 'id' | 'avatar'>,
  picture: SharedPictureSend | null
): BotAvatarDescriptor {
  const face: BotAvatarDescriptor = {
    source: 'generated',
    style: 'gaze-3d',
    seed: sanitizeSeed(bot),
    renderer_version: 'gaze-3d-v1',
    uploaded_asset: null,
    version: 1
  }
  if (!picture) {
    return face
  }
  const uploaded =
    picture.kind === 'drawing'
      ? avatarPresetReference(picture.name)
      : picture.kind === 'picture'
        ? picture.dataUrl
        : keepReference(picture.digest)
  return { ...face, source: 'uploaded', uploaded_asset: uploaded }
}

/** Projects a local Bot record into the strict public registration payload. */
export function buildPublicBotRegisterPayload(
  bot: Pick<Bot, 'id' | 'name' | 'avatar' | 'agent' | 'paused' | 'fallbacks'>,
  isDefaultAgent = false,
  picture: SharedPictureSend | null = null
): RegisterBotPayload {
  const botId = BotIdSchema.parse(bot.id)
  const accessScope: BotAccessScope = bot.paused ? 'private' : 'participant_conversations'
  return {
    bot_id: botId,
    display_name: sanitizeDisplayName(bot.name, botId),
    avatar_descriptor: avatarDescriptor(bot, picture),
    agent_kind: bot.agent,
    access_scope: accessScope,
    is_default_agent: isDefaultAgent,
    capabilities: {
      web_search: true,
      // Whatever agent the bot runs on: every provider takes part in discussions alike.
      bot_discussion: BOT_DISCUSSION_PROTOCOL_VERSION
    }
  }
}

/** Builds the batch registration request for all local Bots plus any removed IDs. */
export function buildRegisterBotsRequest(args: {
  bots: readonly Bot[]
  /** What each bot sends of its picture, by bot id; the rest show their generated face. */
  pictures?: ReadonlyMap<string, SharedPictureSend>
  previousBotIds: ReadonlySet<BotId>
  deviceId?: string | null
  replaceHostBindings?: boolean
}): { request: RegisterBotsRequest; currentBotIds: Set<BotId> } {
  const localBots = args.bots.filter((bot) => !bot.hostId || bot.hostId === 'local')
  const payloads: RegisterBotPayload[] = []
  const currentBotIds = new Set<BotId>()

  for (let i = 0; i < localBots.length; i += 1) {
    const bot = localBots[i]!
    const payload = buildPublicBotRegisterPayload(bot, i === 0, args.pictures?.get(bot.id) ?? null)
    payloads.push(payload)
    currentBotIds.add(payload.bot_id)
  }

  const removedBotIds: BotId[] = []
  for (const prevId of args.previousBotIds) {
    if (!currentBotIds.has(prevId)) {
      removedBotIds.push(prevId)
    }
  }

  const request: RegisterBotsRequest = {
    ...(args.deviceId ? { device_id: args.deviceId } : {}),
    replace_host_bindings: args.replaceHostBindings ?? true,
    ...(removedBotIds.length > 0 ? { removed_bot_ids: removedBotIds } : {}),
    bots: payloads
  }
  return { request, currentBotIds }
}
