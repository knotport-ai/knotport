import { useRef } from 'react'
import { Camera, Dice5, Loader2 } from 'lucide-react'
import { AccountAvatar } from '@/components/knotport-profiles/AccountAvatar'
import { useTranslate } from '@/i18n/use-translate'
import type { AvatarDescriptor } from '../../../../../../shared/conversations/people'

export function EditableProfileAvatar({
  avatar,
  fallbackSeed,
  name,
  disabled,
  isUpdating,
  onRandomize,
  onUploadFile
}: {
  avatar: AvatarDescriptor
  fallbackSeed: string
  name: string
  disabled: boolean
  isUpdating: boolean
  onRandomize: () => void
  onUploadFile: (file: File) => void
}): React.JSX.Element {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pillButtonClassName =
    'grid min-h-6 flex-1 place-items-center transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50'

  return (
    <div className="flex shrink-0 items-stretch gap-1.5">
      <AccountAvatar
        avatar={avatar}
        fallbackSeed={fallbackSeed}
        name={name}
        className="size-14 text-lg"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        data-avatar-file-input=""
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            onUploadFile(file)
          }
        }}
      />
      <div className="flex w-7 shrink-0 flex-col overflow-hidden rounded-full border border-border bg-card text-muted-foreground">
        <button
          type="button"
          data-randomize-avatar=""
          disabled={disabled}
          title={t('settings.knotportAccount.randomizeAvatar', 'Randomize avatar')}
          aria-label={t('settings.knotportAccount.randomizeAvatar', 'Randomize avatar')}
          onClick={onRandomize}
          className={`${pillButtonClassName} border-b border-border`}
        >
          {isUpdating ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Dice5 className="size-3.5" strokeWidth={2} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          data-upload-avatar=""
          disabled={disabled}
          title={t('settings.knotportAccount.uploadAvatar', 'Upload avatar')}
          aria-label={t('settings.knotportAccount.uploadAvatar', 'Upload avatar')}
          onClick={() => fileInputRef.current?.click()}
          className={pillButtonClassName}
        >
          <Camera className="size-3.5" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
