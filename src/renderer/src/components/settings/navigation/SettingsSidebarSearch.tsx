import { useState, type KeyboardEvent, type RefObject, type UIEvent } from 'react'
import { X } from 'lucide-react'
import { Search } from '@/components/icons/motion-line-icons'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { ShortcutKeyCombo } from '../../ui/ShortcutKeyCombo'
import { cn } from '@/lib/class-names'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { HighlightedText } from '../../worktree-jump/rows/worktree-jump-palette-row-content'
import {
  getSettingsSearchTitleMatchRanges,
  type SettingsSearchResult
} from './settings-search-results'

type SettingsSearchFieldProps = {
  searchInputRef?: RefObject<HTMLInputElement | null>
  searchAutoFocus?: boolean
  query: string
  listboxId: string
  expanded: boolean
  activeOptionId: string | undefined
  showScrollHairline?: boolean
  onQueryChange: (query: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}

export function SettingsSearchField({
  searchInputRef,
  searchAutoFocus = false,
  query,
  listboxId,
  expanded,
  activeOptionId,
  showScrollHairline = false,
  onQueryChange,
  onKeyDown
}: SettingsSearchFieldProps): React.JSX.Element {
  const t = useTranslate()
  const searchShortcutCombos = useShortcutKeyComboDetails('settings.search')
  // The focus Settings opens with, or a click, changes nothing; keyboard focus darkens the 1px border.
  const [showFocusRing, setShowFocusRing] = useState(!searchAutoFocus)

  return (
    <div
      className={cn(
        'border-b px-3 pt-1 pb-2.5 transition-colors',
        showScrollHairline ? 'border-worktree-sidebar-divider' : 'border-transparent'
      )}
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchInputRef}
          autoFocus={searchAutoFocus}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onKeyDown}
          variant="sidebarSearch"
          inset="sidebarSearchIcon"
          adornment={query === '' ? 'shortcutStatic' : 'clearButton'}
          focusFeedback={showFocusRing ? 'border' : 'quiet'}
          onPointerDown={() => setShowFocusRing(false)}
          // Leaving the app also blurs the field; coming back is not a new keyboard focus.
          onBlur={() => {
            if (document.hasFocus()) {
              setShowFocusRing(true)
            }
          }}
          placeholder={t('common.search', 'Search')}
          aria-label={t('auto.components.settings.SettingsSidebar.dbceaa8840', 'Search settings')}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={expanded ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
        />
        {query === '' ? (
          <span className="pointer-events-none absolute right-2 top-1/2 flex -translate-y-1/2 items-center">
            {searchShortcutCombos.map((combo) => (
              <ShortcutKeyCombo
                key={combo.keys.join('-')}
                keys={combo.keys}
                doubleTap={combo.doubleTap}
                size="compact"
              />
            ))}
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            // Keep focus in the field so a click on clear doesn't bring back the keyboard ring.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              onQueryChange('')
              searchInputRef?.current?.focus()
            }}
            aria-label={t('settings.search.clear', 'Clear search')}
            className="absolute right-1.5 top-1/2 -translate-y-1/2"
          >
            <X />
          </Button>
        )}
      </div>
    </div>
  )
}

type SettingsSearchResultsListProps = {
  results: readonly SettingsSearchResult[]
  selectedIndex: number
  query: string
  listboxId: string
  getOptionId: (index: number) => string
  groupTitleById: ReadonlyMap<string, string>
  hiddenResultCount: number
  pending: boolean
  onSelect: (result: SettingsSearchResult) => void
  onScroll?: (event: UIEvent<HTMLDivElement>) => void
}

export function SettingsSearchResultsList({
  results: searchResults,
  selectedIndex: selectedResultIndex,
  query: searchQuery,
  listboxId,
  getOptionId,
  groupTitleById,
  hiddenResultCount,
  pending,
  onSelect,
  onScroll
}: SettingsSearchResultsListProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      onScroll={onScroll}
      className="min-h-0 flex-1 overflow-y-auto scroll-stable scrollbar-sleek px-3 pt-1 pb-4"
    >
      {searchResults.length > 0 ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={t('settings.search.results', 'Settings search results')}
          className="space-y-0.5"
        >
          {searchResults.map((result, index) => {
            const isSelected = index === selectedResultIndex
            const Icon = result.section.icon
            return (
              <button
                key={result.key}
                id={getOptionId(index)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                data-current={isSelected ? 'true' : undefined}
                // Keep focus in the search field so arrows keep moving through results.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(result)}
                className={cn(
                  'flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-1 text-left outline-none transition-colors duration-150',
                  isSelected
                    ? 'bg-worktree-sidebar-accent ring-1 ring-worktree-sidebar-ring/25'
                    : 'hover:bg-worktree-sidebar-accent/60'
                )}
              >
                <Icon
                  className={cn(
                    'size-4 shrink-0',
                    isSelected ? 'text-worktree-sidebar-accent-foreground' : 'text-muted-foreground'
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm text-worktree-sidebar-foreground">
                    <HighlightedText
                      text={result.entry.title}
                      matchRanges={getSettingsSearchTitleMatchRanges(
                        result.entry.title,
                        searchQuery
                      )}
                    />
                  </span>
                  <span className="block break-words text-xs leading-4 text-muted-foreground">
                    {result.isPane
                      ? (groupTitleById.get(result.section.group) ?? result.section.title)
                      : result.section.title}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      ) : null}
      {searchResults.length > 0 && hiddenResultCount > 0 ? (
        <p className="px-3 pt-3 text-xs text-muted-foreground">
          {t('settings.search.moreResults', '{{value0}} more · keep typing to narrow', {
            value0: hiddenResultCount
          })}
        </p>
      ) : null}
      {searchResults.length === 0 && !pending ? (
        <p role="status" className="px-3 py-6 text-center text-xs text-muted-foreground">
          {t('settings.search.noResults', 'No settings match “{{value0}}”', {
            value0: searchQuery.trim()
          })}
        </p>
      ) : null}
    </div>
  )
}
