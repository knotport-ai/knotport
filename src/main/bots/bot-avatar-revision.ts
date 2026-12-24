import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  BOT_AVATAR_DRAWING_FILE,
  BOT_AVATAR_FILE,
  botUploadVersion,
  isBotAvatarImage,
  isUploadAvatar,
  uploadAvatar
} from '../../shared/bot-avatar'
import { safeAvatarDrawing } from '../../shared/avatars/drawing/avatar-drawing-sanitizer'
import type { Bot } from '../../shared/bot-types'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { type BotHomeFilesystem, botHomeFolder, writeBotHome } from './bot-home'

type RevisionHomes = { filesystem: BotHomeFilesystem; botsRoot: () => string }
type Workspaces = () => readonly FolderWorkspace[]
type HomePicture = { bot: Bot; known: boolean; ownership: 'manifest' | 'workspace' | 'unreadable' }

const homePicture = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    agent: z.string(),
    members: z.array(z.unknown()),
    avatar: z.string().nullable(),
    avatarRevision: z.number().int().nonnegative().optional(),
    avatarRevisionEpoch: z.uuid().optional()
  })
)

const storedDrawing = lazyZodSchema(() => z.object({ version: z.string(), svg: z.string() }))
type StoredDrawing = z.infer<typeof storedDrawing>

/** The uploaded picture's PNG; null when the bot shows its generated face. */
export async function readBotAvatarPng(homes: RevisionHomes, bot: Bot): Promise<Buffer | null> {
  return isUploadAvatar(bot.avatar)
    ? homes.filesystem.readBytes(join(botHomeFolder(bot, homes.botsRoot()), BOT_AVATAR_FILE))
    : null
}

/** The moving drawing of the bot's current upload; null when it has none, or none that is whole. */
export async function readBotAvatarDrawing(homes: RevisionHomes, bot: Bot): Promise<string | null> {
  const version = botUploadVersion(bot.avatar)
  if (!version) {
    return null
  }
  const path = join(botHomeFolder(bot, homes.botsRoot()), BOT_AVATAR_DRAWING_FILE)
  const text = await homes.filesystem.readText(path).catch(() => null)
  try {
    const stored = storedDrawing.safeParse(JSON.parse(text ?? 'null'))
    // The home is the user's own folder, so what is read back is checked again.
    return stored.success && stored.data.version === version
      ? safeAvatarDrawing(stored.data.svg)
      : null
  } catch {
    return null
  }
}

export async function readBotHomePicture(homes: RevisionHomes, bot: Bot): Promise<HomePicture> {
  const path = join(botHomeFolder(bot, homes.botsRoot()), 'bot.json')
  const text = await homes.filesystem.readText(path).catch(() => null)
  let record: unknown
  try {
    record = JSON.parse(text ?? 'null')
  } catch {
    record = null
  }
  const owner = record && typeof record === 'object' && 'id' in record ? record.id : undefined
  if (typeof owner === 'string' && owner !== bot.id) {
    throw new Error('bot_folder_not_owned')
  }
  const parsed = homePicture.safeParse(record)
  if (!parsed.success) {
    // An existing file that could not be read might identify a different owner.
    if (text === null && (await homes.filesystem.statFile(path))) {
      return { bot, known: false, ownership: 'unreadable' }
    }
    return { bot, known: false, ownership: owner === bot.id ? 'manifest' : 'workspace' }
  }
  const home = parsed.data
  const samePicture = home.avatar === bot.avatar
  const revision = home.avatarRevision ?? 0
  const profileRevision = bot.avatarRevision ?? 0
  if (
    (home.avatarRevisionEpoch !== undefined && home.avatarRevision === undefined) ||
    (!home.avatarRevisionEpoch && bot.avatarRevisionEpoch) ||
    (home.avatarRevisionEpoch === bot.avatarRevisionEpoch &&
      !samePicture &&
      (home.avatarRevision === undefined || revision === profileRevision))
  ) {
    return { bot, known: false, ownership: 'manifest' }
  }
  if (home.avatarRevisionEpoch === bot.avatarRevisionEpoch && revision <= profileRevision) {
    return { bot, known: true, ownership: 'manifest' }
  }
  return {
    known: true,
    ownership: 'manifest',
    bot: {
      ...bot,
      avatar: home.avatar,
      avatarRevision: revision,
      avatarRevisionEpoch: home.avatarRevisionEpoch
    }
  }
}

/** Explicit choices may restart a damaged revision history in the bot's registered home. */
export function botForManualPicture(
  homes: RevisionHomes,
  home: HomePicture,
  workspaces: Workspaces
): Bot {
  if (home.known) {
    return home.bot
  }
  const bot = home.bot
  if (home.ownership === 'unreadable') {
    throw new Error('bot_avatar_home_unreadable')
  }
  if (home.ownership === 'workspace') {
    const folder = botHomeFolder(bot, homes.botsRoot())
    const workspace = workspaces().find((w) => w.id === bot.folderWorkspaceId)
    if (
      !workspace ||
      workspace.connectionId ||
      normalizeRuntimePathForComparison(workspace.folderPath) !==
        normalizeRuntimePathForComparison(folder)
    ) {
      throw new Error('bot_folder_not_owned')
    }
  }
  return { ...bot, avatarRevisionEpoch: randomUUID() }
}

export async function writeBotAvatarImage(
  homes: RevisionHomes,
  bot: Bot,
  image: { png: Uint8Array; svg?: string },
  store: { getFolderWorkspaces: Workspaces }
): Promise<Bot> {
  const { png } = image
  const drawing = image.svg === undefined ? null : safeAvatarDrawing(image.svg)
  if (!isBotAvatarImage(png) || (image.svg !== undefined && !drawing)) {
    throw new Error('bot_avatar_invalid')
  }
  const folder = botHomeFolder(bot, homes.botsRoot())
  const home = await readBotHomePicture(homes, bot)
  const current = botForManualPicture(homes, home, () => store.getFolderWorkspaces())
  const revision = current.avatarRevision ?? 0
  const hash = createHash('sha256').update(png)
  const version = (drawing ? hash.update(drawing) : hash).digest('hex').slice(0, 16)
  const next: Bot = {
    ...current,
    avatar: uploadAvatar(version),
    avatarRevision: revision + 1,
    updatedAt: Date.now()
  }
  await homes.filesystem.writeBytes(join(folder, BOT_AVATAR_FILE), png)
  if (drawing) {
    // Names the upload it belongs to, so a picture saved over it later never plays the old drawing.
    const stored: StoredDrawing = { version, svg: drawing }
    await homes.filesystem.writeBytes(
      join(folder, BOT_AVATAR_DRAWING_FILE),
      Buffer.from(JSON.stringify(stored))
    )
  }
  await writeBotHome(homes.filesystem, folder, next)
  return next
}
