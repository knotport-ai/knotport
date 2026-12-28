import { useTranslate } from '@/i18n/use-translate'
import { Skeleton } from '../../../ui/skeleton'

/** Height of the full emoji picker, without the 1px border around it. */
export const REPOSITORY_EMOJI_PICKER_HEIGHT = 340

/** The line under the picker that repeats the chosen emoji; the placeholder already shows it. */
export function RepositoryIconCurrentEmoji({ emoji }: { emoji: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p className="mt-2 text-[11px] text-muted-foreground">
      {t(
        'auto.components.settings.RepositoryIconPicker.currentEmojiSelection',
        'Current: {{value0}}',
        { value0: emoji }
      )}
    </p>
  )
}

/** The emoji picker's own box, with its search field and first rows as quiet bars, while its code loads. */
export function RepositoryIconEmojiPickerSkeleton({
  selectedEmoji
}: {
  selectedEmoji: string
}): React.JSX.Element {
  return (
    <>
      <div
        aria-busy
        className="flex flex-col gap-3 overflow-hidden rounded-md bg-muted/40 p-2.5"
        style={{ height: REPOSITORY_EMOJI_PICKER_HEIGHT + 2 }}
      >
        <Skeleton shape="control" className="h-10 shrink-0" />
        <Skeleton className="h-3 w-24 shrink-0" />
        <div className="grid grid-cols-10 gap-3">
          {Array.from({ length: 30 }, (_, index) => (
            <Skeleton key={index} shape="control" className="mx-auto size-7" />
          ))}
        </div>
      </div>
      {selectedEmoji ? <RepositoryIconCurrentEmoji emoji={selectedEmoji} /> : null}
    </>
  )
}
