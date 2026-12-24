// The picture menu of a bot that exists: what it shows now, others to browse, and the studio to draw one.
// Browsing only looks; Use This One saves. An uploaded image saves at once, with Undo.
import React, { useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageUp, ScanFace, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import { Paintbrush } from '../icons/motion-line-icons'
import type { BotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import { lookImage, type AvatarLook } from './avatar-studio/avatar-look'
import { AVATAR_PRESETS, randomPresets } from './avatar-studio/avatar-presets'
import { AvatarLookTile } from './avatar-studio/AvatarLookTile'
import { AvatarStage } from './avatar-studio/AvatarStage'
import { AvatarStudioBar } from './avatar-studio/AvatarStudioBar'
import { useAvatarStudio } from './avatar-studio/use-avatar-studio'
import { BotAvatar } from './BotAvatar'
import { BOT_AVATAR_ACCEPT } from './bot-avatar-intake'
import { BotPictureIntakeLine } from './BotPictureIntakeLine'
import { useBotAvatarIntakeHost, useBotAvatarIntakeState } from './use-bot-avatar-intake'

/** For the popover's content around a picker: outlined while a picture is dragged over it. */
export const BOT_PICTURE_DROP_OUTLINE =
  'rounded-md in-data-[bot-picture-drop]:ring-[1.5px] in-data-[bot-picture-drop]:ring-foreground/35 in-data-[bot-picture-drop]:ring-inset'

export function BotPicturePicker({
  bot,
  picture
}: {
  bot: Bot
  picture: BotPictureSetting
}): React.JSX.Element {
  const t = useTranslate()
  const studioId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const generateRef = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saveFailed'>('idle')
  const [presets] = useState(() => randomPresets(AVATAR_PRESETS.length))
  const [made, setMade] = useState<readonly AvatarLook[]>([])
  // What the bot shows now, then the looks drawn here, then the app's own.
  const choices: readonly (AvatarLook | null)[] = [null, ...made, ...presets]
  const [browsing, setBrowsing] = useState<AvatarLook | null>(null)
  const index = Math.max(0, choices.indexOf(browsing))
  const at = (offset: number): AvatarLook | null =>
    choices[(index + offset + choices.length) % choices.length] ?? null

  const browse = (look: AvatarLook | null): void => {
    setStatus('idle')
    intake.dismiss()
    setBrowsing(look)
  }
  const studio = useAvatarStudio((look) => {
    setMade((earlier) => [look, ...earlier])
    browse(look)
  }, status === 'saving')
  const intake = useBotAvatarIntakeState({
    onPicture: (png) => {
      setBrowsing(null)
      void picture.save({ png })
    },
    undoable: true
  })
  const outlinePicker = useBotAvatarIntakeHost(rootRef, intake)
  const drawing = studio.status.kind === 'drawing'
  const saving = status === 'saving'
  const reviewing = browsing !== null && !drawing

  useLayoutEffect(() => {
    if (!reviewing && restoreFocus.current) {
      restoreFocus.current = false
      generateRef.current?.focus()
    }
  }, [reviewing])

  const leaveReview = (): void => {
    restoreFocus.current = true
    setStatus('idle')
    setBrowsing(null)
  }
  const save = async (): Promise<void> => {
    if (!browsing) {
      return
    }
    setStatus('saving')
    const saved = await lookImage(browsing)
      .then(picture.save)
      .catch(() => false)
    if (saved) {
      leaveReview()
    } else {
      setStatus('saveFailed')
    }
  }
  const shuffle = (): void => {
    const others = presets.filter((look) => look !== browsing)
    browse(others[Math.floor(Math.random() * others.length)] ?? null)
  }

  const current = <BotAvatar bot={bot} lively large className="size-full text-[18px]" />
  const canReset = isChiefOfStaffBot(bot) && picture.uploaded
  return (
    <div
      ref={rootRef}
      data-dropping={(intake.line.kind === 'drop' && outlinePicker) || undefined}
      className="compact-type-scale relative flex flex-col gap-2 px-1.5 pt-3 pb-1 before:pointer-events-none before:absolute before:-inset-1.5 before:hidden before:rounded-[10px] before:bg-foreground/8 data-dropping:before:block"
    >
      <div
        role="group"
        aria-label={t('avatars.menu.avatarChoices', 'Avatar choices')}
        className="mx-auto grid w-full max-w-72 grid-cols-[minmax(44px,1fr)_minmax(0,7rem)_minmax(44px,1fr)] items-center gap-2"
      >
        <BrowseButton
          previous
          label={t('avatars.menu.previousPicture', 'Previous picture')}
          disabled={saving || drawing}
          onClick={() => browse(at(-1))}
        >
          <Neighbor look={at(-1)} current={current} />
        </BrowseButton>
        <div
          role="img"
          aria-label={
            drawing
              ? t('bots.avatar.studio.beingDrawn', 'A new picture is being drawn')
              : browsing
                ? t('avatars.menu.picturePreview', 'Picture preview')
                : t('avatars.menu.currentAvatar', 'Current avatar')
          }
          className="col-start-2 row-start-1 aspect-square w-full"
        >
          {browsing || drawing ? (
            <AvatarStage look={browsing} drawing={drawing} className="size-full" />
          ) : (
            current
          )}
        </div>
        <BrowseButton
          label={t('avatars.menu.nextPicture', 'Next picture')}
          disabled={saving || drawing}
          onClick={() => browse(at(1))}
        >
          <Neighbor look={at(1)} current={current} />
        </BrowseButton>
      </div>

      {status === 'saveFailed' ? (
        <p role="alert" className="text-center text-xs leading-4 text-destructive">
          {t('avatars.menu.pictureSaveFailed', 'Couldn’t save the picture. Try again.')}
        </p>
      ) : null}

      {reviewing ? (
        <div className="flex items-center justify-center gap-1">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={saving}
            onClick={() => void save()}
          >
            {saving
              ? t('avatars.menu.savingPicture', 'Saving…')
              : t('avatars.menu.usePicture', 'Use This One')}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            disabled={saving}
            onClick={leaveReview}
          >
            {t('common.cancel', 'Cancel')}
          </Button>
        </div>
      ) : null}

      <div id={studioId}>
        <AvatarStudioBar
          studio={studio}
          current={browsing}
          onChoose={browse}
          disabled={saving}
          compact
        />
      </div>

      <div className="flex items-center justify-center gap-0.5">
        <Button
          ref={generateRef}
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={saving}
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
          disabled={saving || drawing}
          onClick={() => fileRef.current?.click()}
        >
          <ImageUp className="size-3.5" aria-hidden />
          {t('avatars.menu.uploadShort', 'Upload')}
        </Button>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          disabled={saving || drawing}
          onClick={shuffle}
        >
          <Shuffle className="size-3.5" aria-hidden />
          {t('avatars.menu.randomize', 'Randomize')}
        </Button>
        {canReset ? (
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            aria-label={t('avatars.menu.useDefault', 'Use the default picture')}
            title={t('avatars.menu.useDefault', 'Use the default picture')}
            disabled={saving || drawing}
            onClick={() => {
              browse(null)
              picture.useFace()
            }}
          >
            <ScanFace className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>

      <BotPictureIntakeLine
        line={intake.line}
        onUndo={() => {
          intake.dismiss()
          picture.undo()
        }}
      />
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

/** The picture one step away, or the bot's own. */
function Neighbor({
  look,
  current
}: {
  look: AvatarLook | null
  current: React.ReactNode
}): React.ReactNode {
  return look ? <AvatarLookTile look={look} className="size-full" /> : current
}

function BrowseButton({
  previous = false,
  label,
  disabled,
  onClick,
  children
}: {
  previous?: boolean
  label: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const Chevron = previous ? ChevronLeft : ChevronRight
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'group/browse row-start-1 grid min-h-12 w-full cursor-pointer place-items-center justify-center gap-1 text-muted-foreground outline-none disabled:pointer-events-none disabled:opacity-50',
        previous
          ? 'col-start-1 grid-cols-[1.5rem_minmax(0,2.5rem)]'
          : 'col-start-3 grid-cols-[minmax(0,2.5rem)_1.5rem]'
      )}
    >
      <span
        aria-hidden
        className={cn(
          'row-start-1 flex size-6 items-center justify-center rounded-full ring-ring ring-inset group-hover/browse:bg-foreground/11 group-hover/browse:text-foreground group-focus-visible/browse:text-foreground group-focus-visible/browse:ring-[1.5px]',
          previous ? 'col-start-1' : 'col-start-2'
        )}
      >
        <Chevron className="size-3.5 rtl:rotate-180" />
      </span>
      <span
        aria-hidden
        className={cn(
          'row-start-1 aspect-square w-full max-w-10 min-w-0 overflow-hidden rounded-[17%] opacity-45 transition-opacity group-hover/browse:opacity-70',
          previous ? 'col-start-2' : 'col-start-1'
        )}
      >
        {children}
      </span>
    </button>
  )
}
