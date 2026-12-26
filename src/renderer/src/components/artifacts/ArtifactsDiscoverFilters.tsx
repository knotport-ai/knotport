// The Discover search and filters. Every filter is sent to the Knotport Network search, so a
// filtered list pages through the whole network rather than one already-loaded page.
import { Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { RAIL_PAGE_GUTTER_X } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  CONTENT_SUBTYPES,
  SERVICE_SUBTYPES,
  type PublishCategory,
  type PublishSubtype
} from '../../../../shared/ucp/publish-taxonomy'
import { formatCapabilityLabel, getPublishSubtypeShortLabel } from '../ucp/ucp-format'
import {
  ArtifactsDiscoverMachineFilters,
  type DiscoverMachineFilterState
} from './ArtifactsDiscoverMachineFilters'

export type DiscoverCategoryFilter = 'all' | PublishCategory
export type DiscoverScope = 'public' | 'contacts' | 'groups' | 'all'

export type DiscoverFilterState = DiscoverMachineFilterState & {
  category: DiscoverCategoryFilter
  subtype: PublishSubtype | null
  scope: DiscoverScope
  onlineOnly: boolean
  capability: string | null
}

export const DEFAULT_DISCOVER_FILTERS: DiscoverFilterState = {
  category: 'all',
  subtype: null,
  scope: 'public',
  onlineOnly: false,
  capability: null,
  artifactKind: null,
  transport: null,
  maxRisk: null
}

function Pill({
  active,
  onClick,
  children,
  small = false,
  ...data
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
  small?: boolean
} & Record<`data-${string}`, string>): React.JSX.Element {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      {...data}
      className={cn(
        'rounded-md px-2 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring',
        small ? 'h-5 text-2xs' : 'h-6 text-xs',
        active
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
      )}
    >
      {children}
    </button>
  )
}

export function ArtifactsDiscoverFilters({
  query,
  onQueryChange,
  onSubmitQuery,
  filters,
  onFiltersChange
}: {
  query: string
  onQueryChange: (query: string) => void
  onSubmitQuery: () => void
  filters: DiscoverFilterState
  onFiltersChange: (next: DiscoverFilterState) => void
}): React.JSX.Element {
  const t = useTranslate()
  const set = (patch: Partial<DiscoverFilterState>): void =>
    onFiltersChange({ ...filters, ...patch })
  const categoryPills: { id: DiscoverCategoryFilter; label: string }[] = [
    { id: 'all', label: t('artifacts.network.filterAll', 'All') },
    { id: 'content', label: t('artifacts.network.filterContent', 'Content') },
    { id: 'service', label: t('artifacts.network.filterServices', 'Services') }
  ]
  const scopePills: { id: DiscoverScope; label: string }[] = [
    { id: 'public', label: t('artifacts.discover.scopePublic', 'Public') },
    { id: 'contacts', label: t('artifacts.discover.scopeContacts', 'Contacts') },
    { id: 'groups', label: t('artifacts.discover.scopeGroups', 'Groups') },
    { id: 'all', label: t('artifacts.discover.scopeAll', 'Everywhere') }
  ]
  const subtypePills: readonly PublishSubtype[] =
    filters.category === 'content'
      ? CONTENT_SUBTYPES
      : filters.category === 'service'
        ? SERVICE_SUBTYPES
        : []
  const placeholder = t(
    'artifacts.discover.searchPlaceholder',
    'Search by title, tag, or custom domain…'
  )

  return (
    <div
      className={cn(
        'flex shrink-0 flex-col gap-1.5 border-b border-border py-2',
        RAIL_PAGE_GUTTER_X
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-52 flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onSubmitQuery()
              }
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            density="compact"
            inset="leadingIcon"
            adornment="trailing"
          />
          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label={t('artifacts.network.clearSearch', 'Clear search')}
              className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          data-discover-category-filters=""
        >
          {categoryPills.map((pill) => (
            <Pill
              key={pill.id}
              data-discover-filter={pill.id}
              active={filters.category === pill.id}
              onClick={() => set({ category: pill.id, subtype: null })}
            >
              {pill.label}
            </Pill>
          ))}
        </div>
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          aria-label={t('artifacts.discover.scopeLabel', 'Where to search')}
          data-discover-scope-filters=""
        >
          {scopePills.map((pill) => (
            <Pill
              key={pill.id}
              data-discover-scope={pill.id}
              active={filters.scope === pill.id}
              onClick={() => set({ scope: pill.id })}
            >
              {pill.label}
            </Pill>
          ))}
        </div>
        <Pill
          data-discover-online-only=""
          active={filters.onlineOnly}
          onClick={() => set({ onlineOnly: !filters.onlineOnly })}
        >
          {t('artifacts.discover.onlineOnly', 'Online now')}
        </Pill>
        <ArtifactsDiscoverMachineFilters filters={filters} onChange={set} />
      </div>

      {subtypePills.length > 0 || filters.capability ? (
        <div
          className="flex flex-wrap items-center gap-1"
          role="group"
          data-discover-subtype-filters=""
        >
          {subtypePills.map((subtype) => (
            <Pill
              key={subtype}
              small
              data-discover-subtype-filter={subtype}
              active={filters.subtype === subtype}
              onClick={() => set({ subtype: filters.subtype === subtype ? null : subtype })}
            >
              {getPublishSubtypeShortLabel(subtype, t)}
            </Pill>
          ))}
          {filters.capability ? (
            <Badge variant="compactOutline" data-discover-capability-filter={filters.capability}>
              <span title={filters.capability}>
                {t('artifacts.discover.capabilityFilter', 'Offers {{capability}}', {
                  capability: formatCapabilityLabel(filters.capability)
                })}
              </span>
              <button
                type="button"
                onClick={() => set({ capability: null })}
                aria-label={t('artifacts.discover.clearCapability', 'Clear capability filter')}
                className="text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" aria-hidden />
              </button>
            </Badge>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
