import type { ReactNode } from 'react'
import { ChevronLeft, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { BreadcrumbButton } from '../../ui/breadcrumb-button'
import { Button } from '../../ui/button'

type SettingsHeaderProps = {
  groupTitle?: string
  title: string
  subPageTitle?: string
  hostPicker?: ReactNode
  /** The root crumb: back to the top-level Settings overview. */
  onRoot?: () => void
  /** The middle crumb: back from a sub-page to its section. */
  onParent: () => void
  onClose: () => void
}

export function SettingsHeader({
  groupTitle,
  title,
  subPageTitle,
  hostPicker,
  onRoot,
  onParent,
  onClose
}: SettingsHeaderProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 px-5 text-settings-detail text-muted-foreground">
      {onRoot || subPageTitle ? (
        <nav
          aria-label={t('settings.breadcrumb.label', 'Settings breadcrumb')}
          className="flex min-w-0 items-center gap-2"
        >
          {onRoot ? (
            <BreadcrumbButton onClick={onRoot}>
              <ChevronLeft className="mr-1 inline size-4" />
              {t('settings.breadcrumb.settings', 'Settings')}
            </BreadcrumbButton>
          ) : null}
          {groupTitle ? <span>{groupTitle}</span> : null}
          {subPageTitle ? (
            <>
              <span aria-hidden="true">/</span>
              <BreadcrumbButton onClick={onParent}>{title}</BreadcrumbButton>
              <span aria-hidden="true">/</span>
              <span aria-current="page" className="truncate text-foreground">
                {subPageTitle}
              </span>
            </>
          ) : null}
        </nav>
      ) : null}
      <div className="ml-auto min-w-0">{hostPicker}</div>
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
