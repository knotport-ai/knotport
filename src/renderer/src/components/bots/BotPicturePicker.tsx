import React, { useRef } from 'react'
import { Check, ImageUp, ScanFace, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { BotAvatarTile } from './BotAvatar'
import { BOT_AVATAR_ACCEPT } from './bot-avatar-intake'
import { BotPictureIntakeLine } from './BotPictureIntakeLine'
import {
  useBotAvatarIntakeHost,
  useBotAvatarIntakeState,
  type BotAvatarIntake
} from './use-bot-avatar-intake'

/** For the popover's content around a picker: outlined while a picture is dragged over it. */
export const BOT_PICTURE_DROP_OUTLINE =
  'rounded-md in-data-[bot-picture-drop]:ring-[1.5px] in-data-[bot-picture-drop]:ring-foreground/35 in-data-[bot-picture-drop]:ring-inset'

/** A bot's picture menu: its current picture, then upload one (or paste or drop it), use its generated
 *  face, or roll another face. */
export function BotPicturePicker({
  previewSrc,
  preview,
  uploaded,
  onUpload,
  onUseFace,
  onShuffle,
  onUndo,
  intake: sharedIntake,
  onIntakeStart
}: {
  /** What the bot shows now: its upload or its generated face, never empty. */
  previewSrc: string
  /** Optional custom preview node (e.g. reactive Dawn Puff SVG for Chief-of-Staff bots). */
  preview?: React.ReactNode
  /** The bot shows an upload; otherwise its generated face is the current choice. */
  uploaded: boolean
  /** A square 512 px PNG, base64. */
  onUpload: (png: string) => void
  onUseFace: () => void
  /** Rolls another generated face, from an upload too. */
  onShuffle: () => void
  /** Where a new picture saves at once: puts the previous one back. */
  onUndo?: () => void
  /** An intake that outlives this picker (New bot's picture button), so a decode survives the popover
   *  closing; its owner places the picture. */
  intake?: BotAvatarIntake
  /** A picture starts being taken in by this picker's own intake; see useBotAvatarIntakeState's onTake. */
  onIntakeStart?: () => () => void
}): React.JSX.Element {
  const t = useTranslate()
  const rootRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const ownIntake = useBotAvatarIntakeState({
    onPicture: onUpload,
    undoable: onUndo !== undefined,
    onTake: onIntakeStart
  })
  const intake = sharedIntake ?? ownIntake
  const outlinePicker = useBotAvatarIntakeHost(rootRef, intake)
  const { line } = intake
  return (
    <div
      ref={rootRef}
      data-dropping={(line.kind === 'drop' && outlinePicker) || undefined}
      className="relative flex flex-col gap-0.5 before:pointer-events-none before:absolute before:-inset-1.5 before:hidden before:rounded-[10px] before:border-[1.5px] before:border-dashed before:border-foreground/35 data-dropping:before:block"
    >
      {preview ?? (
        <BotAvatarTile src={previewSrc} fallback={null} className="mx-auto mt-1 mb-2 size-16" />
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        onClick={() => fileRef.current?.click()}
      >
        <ImageUp />
        {t('avatars.menu.upload', 'Upload a picture')}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        disabled={!uploaded}
        onClick={() => {
          intake.dismiss()
          onUseFace()
        }}
      >
        <ScanFace />
        {t('avatars.menu.useFace', 'Use the generated face')}
        {uploaded ? null : <Check className="ml-auto" />}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="w-full justify-start"
        onClick={() => {
          intake.dismiss()
          onShuffle()
        }}
      >
        <Shuffle />
        {t('avatars.menu.shuffle', 'Randomize face')}
      </Button>
      <BotPictureIntakeLine
        line={line}
        onUndo={() => {
          intake.dismiss()
          onUndo?.()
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
