import React from 'react'
import { Search, X } from 'lucide-react'
import { isClipboardTextByteLengthOverLimit } from '../../../../../shared/clipboard/clipboard-text'
import { formatKeybindingList } from '../../../../../shared/keybindings/formatting'
import type { KeybindingDefinition } from '../../../../../shared/keybindings/types'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { WeightStableLabel } from '../../ui/weight-stable-label'
import { SettingsSegmentedControl } from '../form-controls/SettingsSegmentedControl'
import type { ShortcutTerminalStatus } from './shortcut-terminal-status'
import { matchesSettingsSearch, type SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'

export type ShortcutFilter = 'all' | 'modified' | 'unassigned' | 'conflicts'

export type ShortcutRowModel = {
  item: KeybindingDefinition
  groupTitle: string
  effective: readonly string[]
  modified: boolean
  clearOnly: boolean
  warnings: readonly string[]
  terminalStatus?: ShortcutTerminalStatus
}

export type ShortcutRowsByGroup = {
  title: string
  rows: ShortcutRowModel[]
}

const SHORTCUT_FILTER_ORDER: readonly ShortcutFilter[] = [
  'all',
  'modified',
  'unassigned',
  'conflicts'
]

export const SHORTCUT_LOCAL_SEARCH_QUERY_MAX_BYTES = 2 * 1024

export function isShortcutLocalSearchQueryTooLarge(
  query: string,
  maxBytes = SHORTCUT_LOCAL_SEARCH_QUERY_MAX_BYTES
): boolean {
  return isClipboardTextByteLengthOverLimit(query, maxBytes)
}

export function normalizeShortcutLocalSearchQuery(query: string): string | null {
  if (isShortcutLocalSearchQueryTooLarge(query)) {
    return null
  }
  return query.trim().toLowerCase()
}

export function getShortcutSearchEntry(row: ShortcutRowModel): SettingsSearchEntry {
  return {
    title: row.item.title,
    description: translate(
      'auto.components.settings.ShortcutFilterRail.1d5634ba31',
      '{{value0}} shortcut',
      { value0: row.groupTitle }
    ),
    keywords: [...row.item.searchKeywords]
  }
}

// Title-only sidebar queries can select the pane without matching rows; keep all rows rather than blanking it.
export function buildShortcutGlobalSearchMatcher(
  rows: readonly ShortcutRowModel[],
  searchQuery: string
): (row: ShortcutRowModel) => boolean {
  const rowMatches = (row: ShortcutRowModel): boolean =>
    matchesSettingsSearch(searchQuery, getShortcutSearchEntry(row))
  return rows.some(rowMatches) ? rowMatches : () => true
}

export function matchesShortcutFilter(row: ShortcutRowModel, filter: ShortcutFilter): boolean {
  switch (filter) {
    case 'modified':
      return row.modified
    case 'unassigned':
      return row.effective.length === 0
    case 'conflicts':
      return row.warnings.length > 0
    case 'all':
      return true
  }
}

export function matchesShortcutLocalSearch(
  row: ShortcutRowModel,
  query: string,
  platform: NodeJS.Platform
): boolean {
  if (!query) {
    return true
  }
  if (isShortcutLocalSearchQueryTooLarge(query)) {
    return false
  }
  const searchableText = [
    row.item.title,
    row.item.id,
    row.groupTitle,
    ...row.item.searchKeywords,
    formatKeybindingList(row.effective, platform)
  ]
  return searchableText.some((value) => value.toLowerCase().includes(query))
}

export function ShortcutFilterToolbar({
  searchInputRef,
  query,
  onQueryChange,
  filter,
  onFilterChange,
  filterCounts,
  visibleCount,
  totalCount
}: {
  searchInputRef: React.Ref<HTMLInputElement>
  query: string
  onQueryChange: (value: string) => void
  filter: ShortcutFilter
  onFilterChange: (value: ShortcutFilter) => void
  filterCounts: Record<ShortcutFilter, number>
  visibleCount: number
  totalCount: number
}): React.JSX.Element {
  const t = useTranslate()
  const filterLabels: Record<ShortcutFilter, string> = {
    all: t('auto.components.settings.ShortcutFilterRail.filterAll', 'All'),
    modified: t('auto.components.settings.ShortcutCommandBlock.287e07ddde', 'Modified'),
    unassigned: t('auto.components.settings.ShortcutFilterRail.filterUnassigned', 'Unassigned'),
    conflicts: t('auto.components.settings.ShortcutFilterRail.filterConflicts', 'Conflicts')
  }
  const filterOptions = SHORTCUT_FILTER_ORDER.map((id) => {
    const label = filterLabels[id]
    const count = filterCounts[id]
    return {
      value: id,
      ariaLabel: `${label} (${count})`,
      label: (
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <WeightStableLabel weight={500}>{label}</WeightStableLabel>
          <span className="text-2xs tabular-nums text-muted-foreground">
            <WeightStableLabel weight={500}>{count}</WeightStableLabel>
          </span>
        </span>
      )
    }
  })

  return (
    <div
      data-shortcut-filter-toolbar=""
      className="flex w-full shrink-0 flex-wrap items-center justify-between gap-2"
    >
      <div className="relative min-w-[12rem] flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchInputRef}
          id="shortcut-filter-search"
          aria-label={t('auto.components.settings.ShortcutFilterRail.02dc7d4251', 'Find shortcuts')}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={t(
            'auto.components.settings.ShortcutFilterRail.f733c4b89f',
            'Search command or keys'
          )}
          density="row"
          inset="leadingIcon"
          adornment={query ? 'warningAndClear' : 'shortcutStatic'}
          className="h-8"
        />
        <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-1">
          <span
            data-shortcut-filter-count=""
            className="pointer-events-none px-1 text-2xs tabular-nums text-muted-foreground"
          >
            {visibleCount}/{totalCount}
          </span>
          {query ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t(
                'auto.components.settings.ShortcutFilterRail.df8466f3fc',
                'Clear shortcut search'
              )}
              onClick={() => onQueryChange('')}
            >
              <X className="size-3" />
            </Button>
          ) : null}
        </div>
      </div>

      <SettingsSegmentedControl
        value={filter}
        onChange={onFilterChange}
        options={filterOptions}
        size="md"
        wrap
        ariaLabel={t(
          'auto.components.settings.ShortcutFilterRail.8a1e78c14b',
          'Shortcut status filters'
        )}
      />
    </div>
  )
}
