// The bot settings picture: an upload or a drawing, or the generated face. Choices save one after another,
// in order.
import { useRef } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { readBotUpload } from '@/components/bots/bot-avatar-image'
import { uploadBotAvatar, type BotAvatarImage } from '@/lib/bot-catalog'
import { serializeAvatarDrawing } from '../../../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import { botUploadVersion, isFaceAvatar } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { withSlackIconPublish } from '../../bots/use-bot-slack-icons'

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

/** What a new picture replaced: a face, by the bot's `avatar`, or the earlier picture, read before it was
 *  overwritten. */
type Replaced = { face: string | null } | { image: BotAvatarImage }

export type BotPictureSetting = {
  /** The bot shows a picture of its own rather than its generated face. */
  uploaded: boolean
  save: (image: BotAvatarImage) => Promise<boolean>
  /** Back to the face the bot had with no picture. */
  useFace: () => void
  /** Puts back the picture the last `save` replaced. */
  undo: () => void
}

export function useBotPictureSetting(
  bot: Bot,
  save: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
): BotPictureSetting {
  // Back on the face, Slack gets its drawing at once, without waiting for the Bots sidebar.
  const update = withSlackIconPublish(save, bot.hostId)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const replaced = useRef<Replaced | null>(null)
  const then = <T>(step: () => Promise<T>): Promise<T | null> => {
    const pending = queue.current.then(step).catch((error: unknown) => {
      toast.error(botErrorMessage(error))
      return null
    })
    queue.current = pending
    return pending
  }
  const sendFace = (face: string | null): Promise<Bot | null> => update({ avatar: face })
  return {
    uploaded: botUploadVersion(bot.avatar) !== null,
    save: (image) =>
      then(async () => {
        const version = botUploadVersion(bot.avatar)
        const before = version ? await readBotUpload(bot, version) : null
        await uploadBotAvatar(bot, image)
        if (!version) {
          replaced.current = { face: isFaceAvatar(bot.avatar) ? bot.avatar : null }
        } else if (before?.src?.startsWith(PNG_DATA_URL_PREFIX)) {
          replaced.current = {
            image: {
              png: before.src.slice(PNG_DATA_URL_PREFIX.length),
              ...(before.drawing ? { svg: serializeAvatarDrawing(before.drawing) } : {})
            }
          }
        } else {
          // An earlier picture whose bytes could not be read can't be put back.
          replaced.current = null
        }
        return true
      }).then((saved) => saved === true),
    useFace: () => {
      replaced.current = null
      then(() => sendFace(null))
    },
    undo: () => {
      const before = replaced.current
      replaced.current = null
      if (before) {
        then(() => ('image' in before ? uploadBotAvatar(bot, before.image) : sendFace(before.face)))
      }
    }
  }
}
