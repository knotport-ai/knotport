// A bot's picture, edited where it shows: a click opens the picture menu in a popover.
import { useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import { BotAvatar } from './BotAvatar'
import type { ChiefOfStaffAvatarState } from './chief-of-staff-avatar'
import { BOT_EDIT_HINT } from './bot-edit-hint'
import { BOT_PICTURE_DROP_OUTLINE, BotPicturePicker } from './BotPicturePicker'

export function BotPictureButton({
  bot,
  picture,
  state,
  avatarClassName,
  className,
  disabled = false
}: {
  bot: Bot
  picture: BotPictureSetting
  /** What the bot is doing, for a picture that acts it out. */
  state?: ChiefOfStaffAvatarState
  avatarClassName: string
  className?: string
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  if (disabled && open) {
    setOpen(false)
  }
  const contentRef = useRef<HTMLDivElement>(null)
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
          <BotAvatar bot={bot} reactiveState={state} lively large className={avatarClassName} />
          <span
            aria-hidden
            className={cn(
              'pointer-events-none absolute inset-0 flex items-center justify-center rounded-[inherit] bg-black/55 text-white',
              BOT_EDIT_HINT
            )}
          >
            <Pencil className="size-1/2 max-h-4 max-w-4" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        tone="status"
        // A stray click elsewhere doesn't throw away a drawing under way; Esc does.
        onInteractOutside={(event) => {
          if (contentRef.current?.querySelector('[data-avatar-drawing]')) {
            event.preventDefault()
          }
        }}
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
          <BotPicturePicker key={botRefKey(bot)} bot={bot} picture={picture} />
        </div>
      </PopoverContent>
    </Popover>
  )
}
