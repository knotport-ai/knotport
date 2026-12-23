import type React from 'react'
import { SettingsPageHeading, type SettingsParent } from '../navigation/SettingsHeader'
import { createContext, useContext } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '../../../store/index'
import type { SettingsSearchEntry } from '../search/settings-search'
import { matchesSettingsSearch } from '../search/settings-search'
import { StatusBadge } from '@/components/ui/status-badge'
import { SettingsSurfaceProvider, type SettingsSurface } from './settings-surface'

// Share active section through context to avoid threading it through every section call.
const ActiveSettingsSectionContext = createContext<string | null>(null)

export const ActiveSettingsSectionProvider = ActiveSettingsSectionContext.Provider

type SettingsSectionProps = {
  id: string
  title: React.ReactNode
  parent?: SettingsParent
  description: React.ReactNode
  searchEntries?: SettingsSearchEntry[]
  children?: React.ReactNode
  className?: string
  bodyClassName?: string
  badge?: string
  badgeAccessory?: React.ReactNode
  forceVisible?: boolean
  /** Mount only the selected section, even when search lists several matches. */
  isActive?: boolean
  /** Header-scoped actions, such as Import from Ghostty. */
  headerAction?: React.ReactNode
  fullWidthDescriptionOnNarrow?: boolean
  /** Drops the title block while the body shows its own page header (a plugin's page). */
  hideHeader?: boolean
  /** `open` drops the card fill from every group on the page (see settings-surface). */
  surface?: SettingsSurface
  /** Hidden staff affordance on the subtitle: Option-click, or Option+Enter while it has focus. */
  onTitleClick?: (event: { altKey: boolean }) => void
}

export function SettingsSection({
  id,
  title,
  parent,
  description,
  searchEntries,
  children,
  className,
  bodyClassName,
  badge,
  badgeAccessory,
  forceVisible = false,
  isActive,
  headerAction,
  fullWidthDescriptionOnNarrow = false,
  hideHeader = false,
  surface = 'card',
  onTitleClick
}: SettingsSectionProps): React.JSX.Element | null {
  const query = useAppStore((state) => state.settingsSearchQuery)
  const activeFromContext = useContext(ActiveSettingsSectionContext)
  const sectionIsActive = isActive ?? activeFromContext === id
  const hasQuery = query.trim() !== ''
  const matchesQuery = !searchEntries || matchesSettingsSearch(query, searchEntries)
  if (!forceVisible) {
    if (hasQuery) {
      if (!sectionIsActive || !matchesQuery) {
        return null
      }
    } else if (!sectionIsActive) {
      return null
    }
  }

  const showsVisibleHeader =
    !hideHeader && Boolean(description || badge || badgeAccessory || headerAction)
  return (
    <section
      id={id}
      data-settings-section={id}
      data-settings-surface={surface}
      className={cn(
        'scroll-mt-8 space-y-3',
        fullWidthDescriptionOnNarrow && '@container/settings-section',
        className
      )}
    >
      {hideHeader ? null : <SettingsPageHeading title={title} parent={parent} />}
      {showsVisibleHeader ? (
        <div
          data-settings-section-header=""
          className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2"
        >
          <div
            className="flex min-w-[min(15rem,100%)] flex-1 flex-wrap items-center gap-x-2 gap-y-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onClick={onTitleClick}
            // The same action from the keyboard; plain Enter stays inert, as a plain click does.
            {...(onTitleClick
              ? {
                  tabIndex: 0,
                  'aria-keyshortcuts': 'Alt+Enter',
                  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
                    if (event.key === 'Enter' && event.altKey) {
                      event.preventDefault()
                      onTitleClick(event)
                    }
                  }
                }
              : {})}
          >
            {description ? (
              <p
                data-settings-section-subtitle=""
                className="max-w-3xl text-settings-subtitle wrap-anywhere text-muted-foreground"
              >
                {description}
              </p>
            ) : null}
            {badge ? <StatusBadge variant="tag">{badge}</StatusBadge> : null}
            {badgeAccessory}
          </div>
          {headerAction ? <div className="max-w-full shrink-0">{headerAction}</div> : null}
        </div>
      ) : null}
      {/* Panes are built from SettingsGroup cards; the body draws no card of its own. */}
      <SettingsSurfaceProvider value={surface}>
        <div className={cn('flex flex-col gap-7', bodyClassName)}>{children}</div>
      </SettingsSurfaceProvider>
    </section>
  )
}
