// New bot's first row: its picture, large, its name beside it, and the ways to change the picture. An
// image pasted or dropped anywhere in the dialog becomes the picture too.
import React, { useId, useRef } from 'react'
import { CircleAlert, ImageUp, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AvatarStage } from './avatar-studio/AvatarStage'
import { AvatarStudioBar } from './avatar-studio/AvatarStudioBar'
import type { AvatarStudio } from './avatar-studio/use-avatar-studio'
import { Paintbrush } from '../icons/motion-line-icons'
import { BOT_AVATAR_ACCEPT } from './bot-avatar-intake'
import { BotPictureVeil, useIntakeErrorMessage } from './BotPictureIntakeLine'
import { useBotAvatarIntakeHost, type BotAvatarIntake } from './use-bot-avatar-intake'
import type { NewBotPicture } from './use-new-bot-picture'

export function NewBotHero({
  picture,
  studio,
  intake,
  submitted,
  disabled = false,
  readOnly,
  children
}: {
  picture: NewBotPicture
  /** The dialog's studio, whose looks land with `picture.onLook`. */
  studio: AvatarStudio
  /** The dialog's intake, which places a picture with `picture.onUpload`. */
  intake: BotAvatarIntake
  submitted: boolean
  /** While Create runs: the picture it took stays as it is. */
  disabled?: boolean
  /** Shown in place of the picture, e.g. the bot an update goes to, whose picture this dialog can't change. */
  readOnly?: React.ReactNode
  /** The name field. */
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const studioId = useId()
  const errorMessage = useIntakeErrorMessage()
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useBotAvatarIntakeHost(rootRef, intake, !readOnly)
  const { line } = intake
  const drawing = studio.status.kind === 'drawing'
  const locked = disabled || drawing
  if (readOnly) {
    return (
      <div ref={rootRef} className="flex items-center gap-4">
        {readOnly}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    )
  }
  return (
    <div ref={rootRef} className="space-y-2.5">
      <div className="flex items-center gap-4">
        <div
          role="img"
          aria-label={
            drawing
              ? t('bots.avatar.studio.beingDrawn', 'A new picture is being drawn')
              : t('bots.new.picture', 'Bot picture')
          }
          className="relative size-21 shrink-0"
        >
          <AvatarStage look={picture.look} drawing={drawing} className="size-21" />
          {line.kind === 'drop' ? (
            <span className="absolute inset-0 overflow-hidden rounded-[17%] [&>span]:rounded-[inherit]">
              <BotPictureVeil />
            </span>
          ) : null}
        </div>
        <div className="min-w-0 flex-1">
          {children}
          <div className="mt-1.5 -ml-2 flex flex-wrap gap-0.5">
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={disabled}
              aria-expanded={studio.open}
              aria-controls={studio.open ? studioId : undefined}
              onClick={() => studio.setOpen(!studio.open)}
            >
              <Paintbrush className="size-3.5" strokeWidth={1.6} aria-hidden />
              {t('bots.avatar.studio.generate', 'Generate')}
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={locked}
              onClick={() => fileRef.current?.click()}
            >
              <ImageUp className="size-3.5" aria-hidden />
              {t('avatars.menu.uploadShort', 'Upload')}
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={locked}
              onClick={() => {
                intake.dismiss()
                picture.onShuffle()
              }}
            >
              <Shuffle className="size-3.5" aria-hidden />
              {t('avatars.menu.randomize', 'Randomize')}
            </Button>
          </div>
          <div aria-live="polite" className="text-xs">
            {line.kind === 'error' ? (
              <span role="alert" className="mt-1 inline-flex items-center gap-1.5 text-destructive">
                <CircleAlert className="size-3.5 shrink-0" />
                {errorMessage(line.error)}
              </span>
            ) : submitted && intake.reading ? (
              <span role="status" className="mt-1 inline-block text-muted-foreground">
                {t('bots.new.validation.pictureLoading', 'Picture loading…')}
              </span>
            ) : submitted && drawing ? (
              <span role="status" className="mt-1 inline-block text-muted-foreground">
                {t('bots.new.validation.pictureDrawing', 'Wait for the new picture, or stop it.')}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div id={studioId}>
        <AvatarStudioBar
          studio={studio}
          current={picture.look}
          onChoose={picture.onLook}
          disabled={disabled}
        />
      </div>
      <input
        ref={fileRef}
        type="file"
        accept={BOT_AVATAR_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            intake.take(file)
          }
        }}
      />
    </div>
  )
}
