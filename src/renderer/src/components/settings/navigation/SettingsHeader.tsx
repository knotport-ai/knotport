import type { ReactNode, Ref } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { BreadcrumbButton } from '../../ui/breadcrumb-button'
import { Button } from '../../ui/button'

type SettingsHeaderProps = {
  hostPicker?: ReactNode
  onClose: () => void
}

// The sidebar owns Back to app. These window actions stay visible while the page scrolls.
export function SettingsHeader({ hostPicker, onClose }: SettingsHeaderProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <header className="flex h-12 shrink-0 items-center justify-end gap-3 px-5 text-settings-detail text-muted-foreground">
      {hostPicker ? <div className="min-w-0">{hostPicker}</div> : null}
      <Button
        variant="ghost"
        size="icon-sm"
        onClick={onClose}
        aria-label={t('settings.breadcrumb.close', 'Close settings')}
      >
        <X className="size-4" />
      </Button>
    </header>
  )
}

export type SettingsParent = {
  label: string
  onBack: () => void
  buttonRef?: Ref<HTMLButtonElement>
}

// Reserve the same space above every title so opening a child never shifts the column.
export function SettingsPageHeading({
  title,
  parent
}: {
  title: ReactNode
  parent?: SettingsParent
}): React.JSX.Element {
  return (
    <div data-settings-page-heading="">
      <div className="flex h-7 min-w-0 items-start text-settings-detail">
        {parent ? (
          <BreadcrumbButton
            className="inline-flex max-w-full items-center"
            ref={parent.buttonRef}
            onClick={parent.onBack}
          >
            <ChevronLeft aria-hidden className="mr-1 size-4 shrink-0" />
            <span className="truncate">{parent.label}</span>
          </BreadcrumbButton>
        ) : null}
      </div>
      <h1 className="settings-page-title wrap-anywhere">{title}</h1>
    </div>
  )
}
