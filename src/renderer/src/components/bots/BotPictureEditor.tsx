import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImageUp, ScanFace, Shuffle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { rollFaceSeed } from '../../../../shared/bot-avatar'
import { BotAvatarTile } from './BotAvatar'
import { botFaceSrc } from './bot-avatar-image'

export type BotPictureEditorOptions = {
  currentKey: string | null
  saveFaceSeed?: (seed: string) => Promise<boolean>
}

export function BotPictureEditor({
  currentPicture,
  uploaded,
  onUpload,
  onUseFace,
  onShuffle,
  options
}: {
  currentPicture: React.ReactNode
  uploaded: boolean
  onUpload: () => void
  onUseFace: () => void
  onShuffle: () => void
  options: BotPictureEditorOptions
}): React.JSX.Element {
  const t = useTranslate()
  const restoreUploadFocus = useRef(false)
  const uploadRef = useRef<HTMLButtonElement>(null)
  const [status, setStatus] = useState<'idle' | 'saving' | 'saveFailed'>('idle')
  const [seeds] = useState(() => {
    const choices = new Set<string>()
    while (choices.size < 4) {
      choices.add(rollFaceSeed(null))
    }
    return [null, ...choices]
  })
  const [choice, setChoice] = useState({ key: options.currentKey, index: 0 })
  const currentIndex = choice.key === options.currentKey ? choice.index : 0
  const adjacent = (offset: number): number => (currentIndex + offset + seeds.length) % seeds.length
  const seed = seeds[currentIndex]
  const saving = status === 'saving'
  const reviewing = Boolean(seed) || saving

  useLayoutEffect(() => {
    if (!reviewing && restoreUploadFocus.current) {
      restoreUploadFocus.current = false
      uploadRef.current?.focus()
    }
  }, [reviewing])

  const cancel = (): void => {
    setStatus('idle')
    setChoice({ key: options.currentKey, index: 0 })
    restoreUploadFocus.current = true
  }

  const browse = (offset: number): void => {
    setStatus('idle')
    setChoice({ key: options.currentKey, index: adjacent(offset) })
  }

  const save = async (): Promise<void> => {
    setStatus('saving')
    try {
      if (seed && (await options.saveFaceSeed?.(seed))) {
        cancel()
        return
      }
    } catch {
      // The preview stays open so it can be saved again.
    }
    setStatus('saveFailed')
  }

  const avatar = (at: number, className: string): React.ReactNode => {
    const faceSeed = seeds[at]
    return faceSeed ? (
      <BotAvatarTile src={botFaceSrc(faceSeed)} fallback={null} className={className} />
    ) : (
      currentPicture
    )
  }

  return (
    <div className="compact-type-scale space-y-2 px-1.5 pt-3 pb-1">
      <div
        role="group"
        aria-label={t('avatars.menu.avatarChoices', 'Avatar choices')}
        className={cn(
          'mx-auto grid max-w-72 items-center gap-2',
          options.saveFaceSeed
            ? 'grid-cols-[minmax(44px,1fr)_minmax(0,7rem)_minmax(44px,1fr)]'
            : 'grid-cols-[minmax(0,1fr)_minmax(0,7rem)_minmax(0,1fr)]'
        )}
      >
        {options.saveFaceSeed &&
          ([-1, 1] as const).map((offset) => {
            const previous = offset === -1
            const label = previous
              ? t('avatars.menu.previousFace', 'Previous face')
              : t('avatars.menu.nextFace', 'Next face')
            const Chevron = previous ? ChevronLeft : ChevronRight
            return (
              <button
                key={offset}
                type="button"
                aria-label={label}
                title={label}
                disabled={saving}
                onClick={() => browse(offset)}
                className={cn(
                  'group/face-choice row-start-1 grid min-h-12 w-full cursor-pointer place-items-center justify-center gap-1 text-muted-foreground outline-none disabled:pointer-events-none disabled:opacity-50',
                  previous
                    ? 'col-start-1 grid-cols-[1.5rem_minmax(0,3rem)]'
                    : 'col-start-3 grid-cols-[minmax(0,3rem)_1.5rem]'
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    'row-start-1 flex size-6 items-center justify-center rounded-full ring-ring ring-inset group-hover/face-choice:bg-foreground/11 group-hover/face-choice:text-foreground group-focus-visible/face-choice:text-foreground group-focus-visible/face-choice:ring-[1.5px]',
                    previous ? 'col-start-1' : 'col-start-2'
                  )}
                >
                  <Chevron className="size-3.5 rtl:rotate-180" />
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'row-start-1 aspect-square w-full max-w-12 min-w-0 overflow-hidden rounded-[17%] opacity-45',
                    previous ? 'col-start-2' : 'col-start-1'
                  )}
                >
                  {avatar(adjacent(offset), 'size-full')}
                </span>
              </button>
            )
          })}
        <div
          role="img"
          aria-label={
            seed
              ? t('avatars.menu.preview', 'Generated face preview')
              : t('avatars.menu.currentAvatar', 'Current avatar')
          }
          className="col-start-2 row-start-1 aspect-square w-full"
        >
          {avatar(currentIndex, 'size-full')}
        </div>
      </div>

      {status === 'saveFailed' ? (
        <p role="alert" className="text-xs leading-4 text-destructive">
          {t('avatars.menu.saveFailed', 'Couldn’t save the face. Try again.')}
        </p>
      ) : null}

      <div className="flex items-center justify-center gap-0.5">
        {reviewing ? (
          <>
            <span role="status" className="text-xs leading-4 text-muted-foreground">
              {saving ? t('avatars.menu.saving', 'Saving face…') : ''}
            </span>
            {seed ? (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                disabled={saving}
                onClick={() => void save()}
              >
                {t('avatars.menu.apply', 'Use this face')}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={saving}
              onClick={cancel}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('avatars.menu.useFace', 'Use the generated face')}
              aria-pressed={!uploaded}
              title={t('avatars.menu.useFace', 'Use the generated face')}
              disabled={!uploaded}
              onClick={onUseFace}
            >
              <ScanFace className="size-3.5" aria-hidden />
            </Button>
            <Button ref={uploadRef} type="button" variant="ghost" size="xs" onClick={onUpload}>
              <ImageUp className="size-3.5" aria-hidden />
              {t('avatars.menu.uploadShort', 'Upload')}
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('avatars.menu.shuffle', 'Randomize face')}
              title={t('avatars.menu.shuffle', 'Randomize face')}
              onClick={onShuffle}
            >
              <Shuffle className="size-3.5" aria-hidden />
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
