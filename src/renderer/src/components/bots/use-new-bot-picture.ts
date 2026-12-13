// A new bot's picture before it exists: a face rolled at once (shown, and saved with the bot), or an upload
// saved after it is made. New bot and Import from another app share it.
import { useState } from 'react'
import { toast } from 'sonner'
import { uploadBotAvatar } from '@/lib/bot-catalog'
import { faceAvatar, rollFaceSeed } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { botFaceSrc } from './bot-avatar-image'
import { botErrorMessage } from './bot-presentation'

export type NewBotPicture = {
  /** The upload shown, as base64 PNG; null while the bot is to get its generated face. */
  upload: string | null
  /** What shows now: the upload or the rolled face, never empty. */
  src: string
  /** The bot's `avatar` for Create while it takes the face. */
  face: string
  onUpload: (png: string) => void
  onUseFace: () => void
  /** Rolls another face, dropping an upload. */
  onShuffle: () => void
  /** Whether the owner changed the picture, so leaving must confirm the discard. */
  dirty: boolean
  /** Saves an upload to the bot just made; the bot as it is afterwards. */
  saveUpload: (bot: Bot) => Promise<Bot>
  reset: () => void
}

/** `initialUpload` (base64 PNG) opens on that picture, as a shared bot's own. */
export function useNewBotPicture(initialUpload?: string): NewBotPicture {
  const [dirty, setDirty] = useState(false)
  const [upload, setUpload] = useState<string | null>(initialUpload ?? null)
  const [seed, setSeed] = useState(() => rollFaceSeed(null))
  return {
    upload,
    src: upload ? `data:image/png;base64,${upload}` : botFaceSrc(seed),
    face: faceAvatar(seed),
    onUpload: (png) => {
      setDirty(true)
      setUpload(png)
    },
    onUseFace: () => {
      setDirty(true)
      setUpload(null)
    },
    onShuffle: () => {
      setDirty(true)
      setUpload(null)
      setSeed((current) => rollFaceSeed(current))
    },
    dirty,
    saveUpload: async (bot) =>
      upload
        ? // Settings can try again if the upload is refused.
          uploadBotAvatar(bot, upload).catch((error: unknown) => {
            toast.error(botErrorMessage(error))
            return bot
          })
        : bot,
    reset: () => {
      setDirty(false)
      setUpload(initialUpload ?? null)
      setSeed(rollFaceSeed(null))
    }
  }
}
