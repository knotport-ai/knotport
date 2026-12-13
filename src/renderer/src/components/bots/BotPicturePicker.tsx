import React, { useRef } from 'react'
import { Check, ImageUp, ScanFace, Shuffle } from 'lucide-react'
import { menuItemVariants } from '@/components/ui/menu-item'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotAvatarTile } from './BotAvatar'
import { BOT_AVATAR_ACCEPT } from './bot-avatar-intake'
import { BotPictureEditor, type BotPictureEditorOptions } from './BotPictureEditor'
import { BotPictureIntakeLine } from './BotPictureIntakeLine'
import {
  useBotAvatarIntakeHost,
  useBotAvatarIntakeState,
  type BotAvatarIntake
} from './use-bot-avatar-intake'

/** For the popover's content around a picker: outlined while a picture is dragged over it. */
export const BOT_PICTURE_DROP_OUTLINE =
  'rounded-md in-data-[bot-picture-drop]:ring-[1.5px] in-data-[bot-picture-drop]:ring-foreground/35 in-data-[bot-picture-drop]:ring-inset'

function PictureAction(props: Omit<React.ComponentProps<'button'>, 'type' | 'className'>) {
  return (
    <button
      {...props}
      type="button"
      className={cn(
        menuItemVariants(),
        'min-h-7 w-full text-start enabled:hover:bg-black/8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-50 disabled:aria-pressed:text-muted-foreground disabled:aria-pressed:opacity-100 dark:enabled:hover:bg-white/14'
      )}
    />
  )
}

export function BotPicturePicker({
  previewSrc,
  preview,
  uploaded,
  onUpload,
  onUseFace,
  onShuffle,
  editor,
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
  editor?: BotPictureEditorOptions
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
  const currentPicture = preview ?? (
    <BotAvatarTile src={previewSrc} fallback={null} className="mx-auto mt-1 mb-2 size-16" />
  )

  const upload = (): void => fileRef.current?.click()
  const useFace = (): void => {
    intake.dismiss()
    onUseFace()
  }
  const shuffle = (): void => {
    intake.dismiss()
    onShuffle()
  }

  return (
    <div
      ref={rootRef}
      data-dropping={(line.kind === 'drop' && outlinePicker) || undefined}
      className="relative flex flex-col before:pointer-events-none before:absolute before:-inset-1.5 before:hidden before:rounded-[10px] before:border-[1.5px] before:border-dashed before:border-foreground/35 data-dropping:before:block"
    >
      {editor ? (
        <BotPictureEditor
          currentPicture={currentPicture}
          uploaded={uploaded}
          onUpload={upload}
          onUseFace={useFace}
          onShuffle={shuffle}
          options={editor}
        />
      ) : (
        <>
          {currentPicture}
          <PictureAction onClick={upload}>
            <ImageUp aria-hidden="true" />
            {t('avatars.menu.upload', 'Upload a picture')}
          </PictureAction>
          <PictureAction disabled={!uploaded} aria-pressed={!uploaded} onClick={useFace}>
            <ScanFace aria-hidden="true" />
            {t('avatars.menu.useFace', 'Use the generated face')}
            {uploaded ? null : <Check aria-hidden="true" className="ms-auto" />}
          </PictureAction>
          <PictureAction onClick={shuffle}>
            <Shuffle aria-hidden="true" />
            {t('avatars.menu.shuffle', 'Randomize face')}
          </PictureAction>
        </>
      )}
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
