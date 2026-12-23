import type { ReactNode, Ref } from 'react'
import { ChevronLeft } from 'lucide-react'
import { BreadcrumbButton } from '../../ui/breadcrumb-button'

type SettingsHeaderProps = {
  hostPicker?: ReactNode
}

// The sidebar owns Back to app. The host selector stays visible while the page scrolls.
export function SettingsHeader({ hostPicker }: SettingsHeaderProps): React.JSX.Element {
  return (
    <header className="flex h-12 shrink-0 items-center justify-end gap-3 px-5 text-settings-detail text-muted-foreground">
      {hostPicker ? <div className="min-w-0">{hostPicker}</div> : null}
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
  parent,
  action
}: {
  title: ReactNode
  parent?: SettingsParent
  /** A page-level control on the title's own line, such as a scope switcher. */
  action?: ReactNode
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
      {action ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="settings-page-title wrap-anywhere">{title}</h1>
          <div className="max-w-full shrink-0">{action}</div>
        </div>
      ) : (
        <h1 className="settings-page-title wrap-anywhere">{title}</h1>
      )}
    </div>
  )
}
