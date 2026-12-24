// A new bot's picture before it exists: one of the app's own drawings at once, or one drawn or uploaded
// for it, saved after it is made. New bot and Import from another app share it.
import { useState } from 'react'
import { toast } from 'sonner'
import { uploadBotAvatar } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import { lookImage, type AvatarLook } from './avatar-studio/avatar-look'
import { randomPreset } from './avatar-studio/avatar-presets'
import { botErrorMessage } from './bot-presentation'

export type NewBotPicture = {
  /** What shows now and the bot will get. */
  look: AvatarLook
  /** Still the picture it opened on, as a shared bot's own, which Create writes itself. */
  initial: boolean
  onUpload: (png: string) => void
  onLook: (look: AvatarLook) => void
  /** Another of the app's drawings. */
  onShuffle: () => void
  /** Whether the owner changed the picture, so leaving must confirm the discard. */
  dirty: boolean
  /** Saves the picture to the bot just made; the bot as it is afterwards. */
  save: (bot: Bot) => Promise<Bot>
  reset: () => void
}

/** `initialPng` (base64) opens on that picture, as a shared bot's own. */
export function useNewBotPicture(initialPng?: string): NewBotPicture {
  const open = (): AvatarLook =>
    initialPng ? { kind: 'picture', png: initialPng } : randomPreset()
  const [dirty, setDirty] = useState(false)
  const [look, setLook] = useState(open)
  const change = (next: AvatarLook | ((current: AvatarLook) => AvatarLook)): void => {
    setDirty(true)
    setLook(next)
  }
  return {
    look,
    initial: initialPng !== undefined && look.kind === 'picture' && look.png === initialPng,
    onUpload: (png) => change({ kind: 'picture', png }),
    onLook: change,
    onShuffle: () => change((current) => randomPreset(current)),
    dirty,
    save: (bot) =>
      // Settings can try again if the picture is refused.
      lookImage(look)
        .then((image) => uploadBotAvatar(bot, image))
        .catch((error: unknown) => {
          toast.error(botErrorMessage(error))
          return bot
        }),
    reset: () => {
      setDirty(false)
      setLook(open())
    }
  }
}
