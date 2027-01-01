import { useLayoutEffect, useRef, useState } from 'react'
import { Loader2, Search, X } from 'lucide-react'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '../../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { NumericText } from '../../ui/numeric-text'
import { Skeleton } from '../../ui/skeleton'
import { SwapLabel } from '../../ui/swap-label'
import {
  useRememberedRowCount,
  useRememberedRowShapes
} from '../section-layout/use-remembered-row-count'
import { accountCardLines, AccountCardSkeleton } from './account-card'
import { SortableAccountRows, type SavedAccountReorder } from './sortable-account-rows'

export function AccountRowActionButton({
  icon,
  label,
  onClick,
  disabled = false,
  pending = false,
  destructive = false,
  pressed,
  className
}: {
  icon: React.ReactNode
  label: string
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
  pending?: boolean
  destructive?: boolean
  pressed?: boolean
  className?: string
}): React.JSX.Element {
  const isDisabled = disabled || pending
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* aria-disabled keeps the button focusable/hoverable for tooltip access while guarding activation. */}
        <Button
          variant={destructive ? 'ghost-muted-destructive' : 'ghost-muted'}
          size="icon-xs"
          onClick={(event) => {
            if (isDisabled) {
              event.preventDefault()
              event.stopPropagation()
              return
            }
            onClick(event)
          }}
          aria-disabled={isDisabled || undefined}
          aria-label={label}
          aria-pressed={pressed}
          className={cn('size-[26px] aria-disabled:cursor-default', className)}
        >
          <SwapLabel
            align="center"
            active={pending ? 'pending' : 'idle'}
            options={{
              idle: icon,
              pending: <Loader2 className={cn('size-3.5', pending && 'animate-spin')} />
            }}
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function SavedAccountList<T extends { id: string }>({
  list,
  loaded = true,
  loading = !loaded,
  accounts,
  getSearchText,
  renderAccount,
  emptyState,
  failure,
  resetKey,
  t = translate,
  searchPlaceholder,
  searchAriaLabel,
  className,
  reorder
}: {
  /** Names the list in the remembered row counts, for the places its first load holds. */
  list: string
  /** False until the accounts were read once. A refresh keeps the ones already shown. */
  loaded?: boolean
  /** Holds places for the accounts; false once a first load has failed. */
  loading?: boolean
  accounts: readonly T[]
  getSearchText: (account: T) => string
  renderAccount: (account: T, orderHandle?: React.ReactNode) => React.ReactNode
  /** Also holds the place of a first load that is expected to find no accounts. */
  emptyState?: React.ReactNode
  /** The read answered without these accounts: shown over the place the first load held. */
  failure?: React.ReactNode
  resetKey?: string
  t?: Translate
  searchPlaceholder?: string
  searchAriaLabel?: string
  className?: string
  reorder?: SavedAccountReorder<T>
}): React.JSX.Element | null {
  const cards = useRef<HTMLDivElement>(null)
  const placeholderCount = useRememberedRowCount(list, loaded, accounts.length) ?? 0
  const cardLines = useRememberedRowShapes(list, loaded, accounts.length, cards, accountCardLines)
  if (failure) {
    // An unseen copy of the placeholders keeps their height, so the failed answer moves nothing.
    return (
      <div className="grid">
        <div aria-hidden className="invisible col-start-1 row-start-1">
          {placeholderCount > 0 ? (
            <SavedAccountListSkeleton
              rowCount={placeholderCount}
              cardLines={cardLines}
              className={className}
            />
          ) : (
            emptyState
          )}
        </div>
        <div className="col-start-1 row-start-1 self-center">{failure}</div>
      </div>
    )
  }
  if (loading && placeholderCount > 0) {
    return (
      <SavedAccountListSkeleton
        rowCount={placeholderCount}
        cardLines={cardLines}
        className={className}
      />
    )
  }
  if (accounts.length === 0) {
    return emptyState ? <>{emptyState}</> : null
  }

  // Keying by resetKey (and unmounting at 0 accounts) discards search state cleanly on scope switches.
  return (
    <SavedAccountListBody
      key={resetKey ?? 'default'}
      cards={cards}
      accounts={accounts}
      getSearchText={getSearchText}
      renderAccount={renderAccount}
      t={t}
      searchPlaceholder={searchPlaceholder}
      searchAriaLabel={searchAriaLabel}
      className={className}
      reorder={reorder}
    />
  )
}

function SavedAccountListSkeleton({
  rowCount,
  cardLines,
  className
}: {
  rowCount: number
  cardLines: readonly number[] | null
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('@container space-y-2', className)}>
      <Skeleton shape="panel" className="h-[34px]" />
      {/* The list's own inset plus the scrollbar lane it always keeps. */}
      <div className="-mr-3 max-h-[296px] overflow-hidden pr-3">
        {Array.from({ length: rowCount }, (_, index) => (
          <AccountCardSkeleton key={index} index={index} lines={cardLines?.[index]} />
        ))}
      </div>
    </div>
  )
}

function normalizeSearchValue(value: string): string {
  return value.normalize('NFKC').toLowerCase()
}

type ScrollEdges = { above: boolean; below: boolean }

function readScrollEdges(el: HTMLElement, current: ScrollEdges): ScrollEdges {
  const next = {
    above: el.scrollTop > 1,
    below: el.scrollTop + el.clientHeight < el.scrollHeight - 1
  }
  return next.above === current.above && next.below === current.below ? current : next
}

// Isolates scroll-edge state so fade transitions never re-render account row children.
function AccountListScroller({
  listRef,
  children
}: {
  listRef: React.RefObject<HTMLDivElement | null>
  children: React.ReactNode
}): React.JSX.Element {
  const [edges, setEdges] = useState<ScrollEdges>({ above: false, below: false })

  useLayoutEffect(() => {
    const el = listRef.current
    if (!el) {
      return
    }
    const update = (): void => setEdges((current) => readScrollEdges(el, current))
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [children, listRef])

  const fadeEdge =
    edges.above && edges.below ? 'both' : edges.above ? 'top' : edges.below ? 'bottom' : undefined

  return (
    <div
      ref={listRef}
      data-account-scroll-list=""
      data-scroll-fade={fadeEdge}
      onScroll={(event) => {
        const el = event.currentTarget
        setEdges((current) => readScrollEdges(el, current))
      }}
      className="-mr-3 max-h-[296px] scroll-py-4 overflow-y-auto pr-1.5 account-list-scrollbar"
    >
      {children}
    </div>
  )
}

function SavedAccountListBody<T extends { id: string }>({
  cards,
  accounts,
  getSearchText,
  renderAccount,
  t,
  searchPlaceholder,
  searchAriaLabel,
  className,
  reorder
}: {
  /** Holds the drawn cards. */
  cards: React.RefObject<HTMLDivElement | null>
  accounts: readonly T[]
  getSearchText: (account: T) => string
  renderAccount: (account: T, orderHandle?: React.ReactNode) => React.ReactNode
  t: Translate
  searchPlaceholder?: string
  searchAriaLabel?: string
  className?: string
  reorder?: SavedAccountReorder<T>
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  // As tall as every account was when the search began, so fewer matches pull nothing up below.
  const [fullHeight, setFullHeight] = useState<number>()

  const trimmedQuery = query.trim()
  const normalizedQuery = normalizeSearchValue(trimmedQuery)
  const filteredAccounts = normalizedQuery
    ? accounts.filter((account) =>
        normalizeSearchValue(getSearchText(account)).includes(normalizedQuery)
      )
    : accounts
  const canReorder = reorder && accounts.length > 1 && !normalizedQuery

  const matchCount = (matches: number): string =>
    t('accounts.search.matchCount', '{{value0}} of {{value1}}', {
      value0: matches,
      value1: accounts.length
    })
  const placeholder = searchPlaceholder ?? t('accounts.search.placeholder', 'Search accounts…')
  const ariaLabel = searchAriaLabel ?? t('accounts.search.ariaLabel', 'Search accounts')
  const liveStatus = trimmedQuery
    ? filteredAccounts.length === 0
      ? t('accounts.search.noMatches', 'No accounts match “{{value0}}”', { value0: trimmedQuery })
      : t('accounts.search.resultsStatus', '{{value0}} of {{value1}} accounts', {
          value0: filteredAccounts.length,
          value1: accounts.length
        })
    : ''

  return (
    <div className={cn('@container space-y-2', className)}>
      <div className="flex h-[34px] w-full items-center gap-2 rounded-lg bg-settings-control pl-3 pr-2 transition-colors focus-within:bg-settings-control-hover focus-within:ring-2 focus-within:ring-ring/40">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => {
            if (!query) {
              setFullHeight(bodyRef.current?.offsetHeight)
            }
            setQuery(event.target.value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault()
              event.stopPropagation()
              setQuery('')
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div className="flex shrink-0 text-[11px] text-muted-foreground">
          <SwapLabel
            align="end"
            className="items-center"
            active={query ? 'search' : 'all'}
            options={{
              all: (
                <span aria-hidden="true" className="tabular-nums">
                  {accounts.length}
                </span>
              ),
              search: (
                <span className="flex items-center gap-2">
                  <NumericText
                    aria-hidden="true"
                    value={matchCount(filteredAccounts.length)}
                    reserve={matchCount(accounts.length)}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      inputRef.current?.focus()
                    }}
                    aria-label={t('accounts.search.clear', 'Clear search')}
                    className="grid size-[18px] shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              )
            }}
          />
        </div>
      </div>
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveStatus}
      </span>

      <div ref={bodyRef} style={{ minHeight: query ? fullHeight : undefined }}>
        {filteredAccounts.length === 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-3 py-4 text-center text-xs text-muted-foreground">
            <span>
              {t('accounts.search.noMatches', 'No accounts match “{{value0}}”', {
                value0: trimmedQuery
              })}
            </span>
            <Button
              variant="outline"
              size="xs"
              onClick={() => {
                setQuery('')
                inputRef.current?.focus()
              }}
            >
              {t('accounts.search.clearButton', 'Clear')}
            </Button>
          </div>
        ) : (
          <AccountListScroller listRef={cards}>
            {canReorder ? (
              <SortableAccountRows
                accounts={filteredAccounts}
                renderAccount={renderAccount}
                reorder={reorder}
                t={t}
              />
            ) : (
              filteredAccounts.map((account) => renderAccount(account))
            )}
          </AccountListScroller>
        )}
      </div>
    </div>
  )
}
