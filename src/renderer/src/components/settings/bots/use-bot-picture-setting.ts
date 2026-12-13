// The bot settings picture: an upload, or the generated face. Choices save one after another, in order.
import { useRef } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { readBotUploadSrc } from '@/components/bots/bot-avatar-image'
import { uploadBotAvatar } from '@/lib/bot-catalog'
import {
  botFaceSeed,
  botUploadVersion,
  faceAvatar,
  rollFaceSeed
} from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { withSlackIconPublish } from '../../bots/use-bot-slack-icons'

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,'

/** What an upload replaced: the face (null), or the earlier upload's PNG, read before it was overwritten. */
type Replaced = { png: string | null }

export type BotPictureSetting = {
  /** The bot shows an upload rather than its generated face. */
  uploaded: boolean
  /** A square 512 px PNG, base64. */
  upload: (png: string) => void
  useFace: () => void
  /** Rolls another generated face, whatever the bot shows now. */
  shuffle: () => void
  /** Puts back the picture the last upload replaced. */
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
  const then = (step: () => Promise<unknown>): void => {
    queue.current = queue.current.then(step).catch((error: unknown) => {
      toast.error(botErrorMessage(error))
    })
  }
  const sendUpload = (png: string): Promise<Bot> => uploadBotAvatar(bot, png)
  const sendFace = (): Promise<Bot | null> => update({ avatar: null })
  return {
    uploaded: botUploadVersion(bot.avatar) !== null,
    upload: (png) =>
      then(async () => {
        const version = botUploadVersion(bot.avatar)
        const before = version ? await readBotUploadSrc(bot, version) : null
        replaced.current = {
          png: before?.startsWith(PNG_DATA_URL_PREFIX)
            ? before.slice(PNG_DATA_URL_PREFIX.length)
            : null
        }
        // An earlier upload whose bytes could not be read can't be put back.
        if (version && replaced.current.png === null) {
          replaced.current = null
        }
        await sendUpload(png)
      }),
    useFace: () => {
      replaced.current = null
      then(sendFace)
    },
    shuffle: () => {
      replaced.current = null
      then(() => update({ avatar: faceAvatar(rollFaceSeed(botFaceSeed(bot))) }))
    },
    undo: () => {
      const before = replaced.current
      replaced.current = null
      if (before) {
        then(() => (before.png ? sendUpload(before.png) : sendFace()))
      }
    }
  }
}
