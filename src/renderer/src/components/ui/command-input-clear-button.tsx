import { XIcon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

const PILL_INPUT_CLASS =
  'h-full py-0 text-[13px] leading-[18px] tracking-[-0.006em] placeholder:text-muted-foreground/60 selection:bg-[#007aff]/20 dark:selection:bg-[#0a84ff]/25'
const PILL_ICON_CLASS =
  'mr-0 size-[13.5px] text-muted-foreground/65 opacity-100 transition-colors group-focus-within/pill:text-muted-foreground/80'

/** SwiftUI-style circular clear control inside a pill search field; never takes focus from the input. */
function CommandInputClearButton({
  value,
  onValueChange
}: {
  value?: string
  onValueChange?: (value: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!value || !onValueChange) {
    return null
  }
  return (
    <button
      type="button"
      aria-label={t('agentPicker.clearSearch', 'Clear search')}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        onValueChange('')
        event.currentTarget.parentElement
          ?.querySelector<HTMLInputElement>('[cmdk-input]')
          ?.focus({ preventScroll: true })
      }}
      className="flex size-[15px] shrink-0 items-center justify-center rounded-full bg-muted-foreground/28 text-background transition-colors hover:bg-muted-foreground/45"
    >
      <XIcon className="size-2.5 stroke-[2.5]" />
    </button>
  )
}

export const pill = {
  input: PILL_INPUT_CLASS,
  icon: PILL_ICON_CLASS,
  Clear: CommandInputClearButton
}
