import type { KeyboardEvent, RefObject, UIEvent } from 'react'
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type {
  SettingsNavIcon,
  SettingsNavInstallStatus
} from '@/components/settings/navigation/settings-navigation-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { cn } from '@/lib/class-names'
import {
  useSettingsSetupGuideProgress,
  type SettingsSetupGuideProgress
} from '../setup-guide/settings-setup-guide-progress'

import { useTranslate } from '@/i18n/use-translate'
import { resolveLeftSidebarStyleVariables } from '@/app-shell/appearance/left-sidebar-appearance'
import { useAppStore } from '@/store/index'
import { BotAvatar } from '../../bots/BotAvatar'
import type { Bot } from '../../../../../shared/bot-types'
import {
  rankSettingsSearchResults,
  SETTINGS_SEARCH_RESULT_LIMIT,
  type SettingsSearchResult
} from './settings-search-results'
import { WorkspaceCleanupNavProgress } from '../../workspace-cleanup/removal/run/WorkspaceCleanupNavProgress'
import { scrollActiveSettingsNavItemIntoView } from './settings-navigation-foundations'
import { SettingsSearchField, SettingsSearchResultsList } from './SettingsSidebarSearch'
import { SettingsSetupGuideNavRow } from './SettingsSetupGuideNavRow'
import { SETTINGS_SIDEBAR_WIDTH } from './settings-sidebar-width'
import { StatusBadge } from '@/components/ui/status-badge'
import { WeightStableLabel } from '@/components/ui/weight-stable-label'

type NavSection = {
  id: string
  title: string
  icon: SettingsNavIcon
  badge?: string
  installStatus?: SettingsNavInstallStatus
  bot?: Pick<Bot, 'id' | 'name' | 'avatar' | 'hostId'>
}

type NavGroup = {
  id: string
  title: string
  sections: NavSection[]
}

type SettingsSidebarProps = {
  activeSectionId: string
  revealRequestTick?: number
  settings: GlobalSettings | null
  generalGroups: NavGroup[]
  searchCandidates: readonly SettingsSearchResult[]
  searchInputRef?: RefObject<HTMLInputElement | null>
  searchAutoFocus?: boolean
  setupGuideProgress?: SettingsSetupGuideProgress
  onBack: () => void
  onSelectSection: (sectionId: string) => void
  onOpenSearchResult: (result: SettingsSearchResult) => void
}

type VisibleInstallStatus = Extract<
  SettingsNavInstallStatus,
  'update-available' | 'needs-attention'
>

function isVisibleInstallStatus(
  status: SettingsNavInstallStatus | undefined
): status is VisibleInstallStatus {
  return status === 'update-available' || status === 'needs-attention'
}

export function SettingsSidebar({
  activeSectionId,
  revealRequestTick = 0,
  settings,
  generalGroups,
  searchCandidates,
  searchInputRef,
  searchAutoFocus = false,
  setupGuideProgress: setupGuideProgressProp,
  onBack,
  onSelectSection,
  onOpenSearchResult
}: SettingsSidebarProps): React.JSX.Element {
  const t = useTranslate()
  const searchQuery = useAppStore((state) => state.settingsSearchInputQuery)
  const setSearchQuery = useAppStore((state) => state.setSettingsSearchQuery)
  const navScrollRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  // Ranking follows the deferred query so a large catalog never blocks typing.
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const rankedResults = useMemo(
    () => rankSettingsSearchResults(deferredSearchQuery, searchCandidates),
    [searchCandidates, deferredSearchQuery]
  )
  const searchResults = rankedResults.slice(0, SETTINGS_SEARCH_RESULT_LIMIT)
  const hiddenResultCount = rankedResults.length - searchResults.length
  const isSearching = searchQuery.trim() !== ''
  // The first result is highlighted until the user moves or picks, so Enter opens it.
  const [selectedResultKey, setSelectedResultKey] = useState<string | null>(null)
  const [isListScrolled, setIsListScrolled] = useState(false)
  const [prevIsSearching, setPrevIsSearching] = useState(isSearching)
  if (prevIsSearching !== isSearching) {
    setPrevIsSearching(isSearching)
    if (isListScrolled) {
      setIsListScrolled(false)
    }
  }
  const handleListScroll = (event: UIEvent<HTMLDivElement>): void => {
    const scrolled = event.currentTarget.scrollTop > 0
    if (scrolled !== isListScrolled) {
      setIsListScrolled(scrolled)
    }
  }
  const selectedResultIndex = Math.max(
    0,
    searchResults.findIndex((result) => result.key === selectedResultKey)
  )
  const selectedResult = isSearching ? searchResults[selectedResultIndex] : undefined
  const groupTitleById = useMemo(
    () => new Map(generalGroups.map((group) => [group.id, group.title] as const)),
    [generalGroups]
  )
  const getOptionId = (index: number): string => `${listboxId}-option-${index}`

  const pickResult = (result: SettingsSearchResult): void => {
    setSelectedResultKey(result.key)
    onOpenSearchResult(result)
  }
  const changeSearchQuery = (query: string): void => {
    setSearchQuery(query)
    setSelectedResultKey(null)
  }
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (event.key === 'Escape' && searchQuery !== '') {
      // Keep the page-level Escape from closing Settings while clearing search.
      event.preventDefault()
      changeSearchQuery('')
      return
    }
    if (!selectedResult) {
      return
    }
    const count = searchResults.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const nextIndex = (selectedResultIndex + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
      setSelectedResultKey(searchResults[nextIndex].key)
      document.getElementById(getOptionId(nextIndex))?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      pickResult(selectedResult)
    }
  }
  const liveSetupGuideProgress = useSettingsSetupGuideProgress(setupGuideProgressProp === undefined)
  const setupGuideProgress = setupGuideProgressProp ?? liveSetupGuideProgress
  const leftSidebarStyle = useMemo(() => resolveLeftSidebarStyleVariables(settings), [settings])
  const sidebarStyle = useMemo(
    () => ({ ...leftSidebarStyle, width: SETTINGS_SIDEBAR_WIDTH }),
    [leftSidebarStyle]
  )
  const setupActive = activeSectionId === 'setup-guide'
  // Keep the tips reachable while progress loads and after the last one is complete.
  const showOnboardingHairline = !isSearching && isListScrolled
  const showSearchHairline = isListScrolled && !showOnboardingHairline
  useEffect(() => {
    if (isSearching) {
      return
    }
    scrollActiveSettingsNavItemIntoView(navScrollRef.current)
    const frameId = requestAnimationFrame(() =>
      scrollActiveSettingsNavItemIntoView(navScrollRef.current)
    )
    return () => cancelAnimationFrame(frameId)
  }, [activeSectionId, revealRequestTick, isSearching])
  const navItemClassName = (isActive: boolean): string =>
    cn(
      'flex min-h-7 w-full items-center gap-2 rounded-lg px-3 py-1 text-left text-sm outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50',
      isActive
        ? 'bg-worktree-sidebar-accent font-semibold text-worktree-sidebar-accent-foreground'
        : 'text-worktree-sidebar-foreground/90 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground'
    )
  const installStatusLabel = (status: VisibleInstallStatus): string => {
    switch (status) {
      case 'update-available':
        return t(
          'auto.components.skills.SkillFreshnessStatusPill.updateAvailable',
          'Update available'
        )
      case 'needs-attention':
        return t('auto.components.skills.SkillFreshnessStatusPill.needsAttention', 'Review skill')
    }
  }

  return (
    <aside
      data-settings-sidebar=""
      // Sweeping the pointer down this long list shouldn't play one icon after another.
      data-kubai-still=""
      // Like the workspace list: a tint paints its own fill; otherwise the nav sits on the sidebar glass.
      data-sidebar-tinted={leftSidebarStyle ? '' : undefined}
      className="flex shrink-0 flex-col bg-worktree-sidebar"
      style={sidebarStyle}
    >
      {/* Match SettingsHeader's 48px height so Back to app aligns across the sidebar edge. */}
      <div className="box-border flex h-12 shrink-0 items-center px-3">
        {/* Raw button matches navItemClassName's 12/24/48px rail geometry without Button restyle overrides. */}
        <button
          type="button"
          onClick={onBack}
          className="flex h-7 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium text-muted-foreground outline-none transition-colors hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50"
        >
          <ArrowLeft className="size-4 shrink-0" />
          <span className="truncate">
            {t('auto.components.settings.SettingsSidebar.60f8a673a7', 'Back to app')}
          </span>
        </button>
      </div>

      <SettingsSearchField
        searchInputRef={searchInputRef}
        searchAutoFocus={searchAutoFocus}
        query={searchQuery}
        listboxId={listboxId}
        expanded={isSearching && searchResults.length > 0}
        activeOptionId={selectedResult ? getOptionId(selectedResultIndex) : undefined}
        showScrollHairline={showSearchHairline}
        onQueryChange={changeSearchQuery}
        onKeyDown={handleSearchKeyDown}
      />

      {isSearching ? (
        <SettingsSearchResultsList
          results={searchResults}
          selectedIndex={selectedResultIndex}
          query={searchQuery}
          listboxId={listboxId}
          getOptionId={getOptionId}
          groupTitleById={groupTitleById}
          hiddenResultCount={hiddenResultCount}
          // The deferred ranking can trail typing by a frame; don't announce a false empty state.
          pending={deferredSearchQuery !== searchQuery}
          onSelect={pickResult}
          onScroll={handleListScroll}
        />
      ) : null}

      {!isSearching ? (
        <div
          className={cn(
            'border-b px-3 pb-2 transition-colors',
            showOnboardingHairline ? 'border-worktree-sidebar-divider' : 'border-transparent'
          )}
        >
          <SettingsSetupGuideNavRow
            progress={setupGuideProgress}
            setupActive={setupActive}
            onSelect={() => onSelectSection('setup-guide')}
          />
        </div>
      ) : null}

      {/* Not rendered while searching so typing never re-renders every project row. */}
      {isSearching ? null : (
        <div
          ref={navScrollRef}
          onScroll={handleListScroll}
          className="min-h-0 flex-1 overflow-y-auto scroll-stable scrollbar-sleek px-3 pt-1 pb-4"
        >
          <div className="space-y-2">
            {generalGroups.map((group) => (
              <div key={group.id}>
                <p className="flex h-8 items-center px-3 text-xs font-semibold text-muted-foreground">
                  {group.title}
                </p>
                <div>
                  {group.sections
                    .filter((section) => section.id !== 'setup-guide')
                    .map((section) => {
                      const Icon = section.icon
                      const isActive = activeSectionId === section.id

                      return (
                        <button
                          key={section.id}
                          aria-current={isActive ? 'page' : undefined}
                          data-settings-nav-item={section.id}
                          data-current={isActive ? 'true' : undefined}
                          onClick={() => onSelectSection(section.id)}
                          className={navItemClassName(isActive)}
                        >
                          {section.bot ? (
                            <BotAvatar
                              bot={section.bot}
                              className="size-4 rounded-[4px] text-3xs"
                            />
                          ) : (
                            <Icon strokeWidth={1.65} className="size-4 shrink-0" />
                          )}
                          <WeightStableLabel block className="min-w-0 wrap-anywhere">
                            {section.title}
                          </WeightStableLabel>
                          {section.id === 'workspace-cleanup' ? (
                            <WorkspaceCleanupNavProgress />
                          ) : null}
                          {isVisibleInstallStatus(section.installStatus) ? (
                            <StatusBadge tone="warning" className="ml-auto">
                              {installStatusLabel(section.installStatus)}
                            </StatusBadge>
                          ) : section.badge ? (
                            <StatusBadge variant="tag" className="ml-auto">
                              {section.badge}
                            </StatusBadge>
                          ) : null}
                        </button>
                      )
                    })}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
}
