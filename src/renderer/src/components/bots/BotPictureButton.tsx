// A bot's picture, edited where it shows: a click opens the picture menu in a popover.
import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import type { BotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import { BotAvatar } from './BotAvatar'
import { useBotAvatarSrc } from './bot-avatar-image'
import { BOT_EDIT_HINT } from './bot-edit-hint'
import { BOT_PICTURE_DROP_OUTLINE, BotPicturePicker } from './BotPicturePicker'

export function BotPictureButton({
  bot,
  picture,
  avatarClassName,
  className,
  disabled = false,
  children
}: {
  bot: Bot
  picture: BotPictureSetting
  avatarClassName: string
  className?: string
  disabled?: boolean
  /** Drawn over the picture, such as its status. */
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  if (disabled && open) {
    setOpen(false)
  }
  const previewSrc = useBotAvatarSrc(bot)
  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            'group/edit relative shrink-0 cursor-pointer rounded-[17%] outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default',
            className
          )}
          aria-label={t('settings.bots.editPicture', 'Edit bot picture')}
          disabled={disabled}
        >
          <BotAvatar bot={bot} className={avatarClassName} />
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit] bg-black/55 text-white',
              BOT_EDIT_HINT
            )}
          >
            <Pencil className="size-1/2 max-h-4 max-w-4" />
          </span>
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        tone="menu"
        collisionPadding={8}
        wheelScroll
        className="flex w-80 max-w-(--radix-popover-content-available-width) flex-col"
      >
        {/* The whole popover takes a dropped picture, so all of it is outlined while one is dragged. */}
        <div
          className={cn(
            BOT_PICTURE_DROP_OUTLINE,
            'scrollbar-sleek min-h-0 overflow-y-auto overscroll-contain'
          )}
        >
          <BotPicturePicker
            key={botRefKey(bot)}
            previewSrc={previewSrc}
            preview={<BotAvatar bot={bot} className="size-full text-[18px]" />}
            uploaded={picture.uploaded}
            onUpload={picture.upload}
            onUseFace={picture.useFace}
            onShuffle={picture.shuffle}
            onUndo={picture.undo}
            editor={{
              currentKey: bot.avatar,
              saveFaceSeed: isChiefOfStaffBot(bot) ? undefined : picture.saveFaceSeed
            }}
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
