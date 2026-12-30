import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, X } from 'lucide-react'
import { Search } from '@/components/icons/motion-line-icons'
import { getBotPurpose } from '@/components/bots/bot-purpose-cache'
import { refreshBotPurposes, useKnownBotPurposes } from '@/components/bots/use-bot-purposes'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { useTranslate } from '@/i18n/use-translate'
import { useOptionalShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import {
  matchBotSearchText,
  splitBotSearchText,
  type BotSearchRange
} from '../../../../../shared/bots/bot-sidebar-search'
import {
  openSidebarDirectoryEntry,
  revealSidebarDirectoryEntry,
  useSidebarDirectory,
  type SidebarDirectoryEntry
} from './sidebar-directory'
import { SIDEBAR_PAGE_DETAILS } from './sidebar-page-details'
import { SidebarEntryPicture } from './SidebarEntryPicture'

const RESULTS_ID = 'sidebar-search-results'
const RESULTS_PER_PAGE = 3
/** The tint on a found row waits for the page to have arrived. */
const FLASH_DELAY_MS = 380

/** A round button at rest; open, a field over the whole row with live results from every page. */
export function SidebarSearch({
  open,
  inputRef,
  onOpenChange,
  onBeforePageChange
}: {
  open: boolean
  inputRef: React.RefObject<HTMLInputElement | null>
  onOpenChange: (open: boolean) => void
  /** A result on another page was picked; the field closes first. */
  onBeforePageChange: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const keys = useOptionalShortcutLabel('worktree.palette')
  const label = t('auto.components.sidebar.SidebarNav.80611a8b10', 'Search')
  const placeholder = t('sidebar.search.placeholder', 'Search bots, people, groups…')
  const close = (focusButton: boolean): void => {
    setQuery('')
    onOpenChange(false)
    if (focusButton) {
      buttonRef.current?.focus({ preventScroll: true })
    }
  }
  const pick = (entry: SidebarDirectoryEntry): void => {
    if (useAppStore.getState().sidebarPage !== entry.page) {
      onBeforePageChange()
    }
    close(false)
    useAppStore.getState().setSidebarPage(entry.page)
    openSidebarDirectoryEntry(entry)
    revealSidebarDirectoryEntry(entry, FLASH_DELAY_MS)
  }
  const searchEverything = (): void => {
    close(false)
    useAppStore.getState().openModal('worktree-palette')
  }
  return (
    <div
      ref={rootRef}
      className="contents"
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        // Switching to another app keeps the field as it was.
        if (event.currentTarget.contains(event.relatedTarget) || !document.hasFocus()) {
          return
        }
        setFocused(false)
        if (open && query.trim() === '') {
          close(false)
        }
      }}
    >
      <div data-part="search" data-open={open ? '' : undefined} className="sidebar-search">
        <span data-part="search-fill" aria-hidden className="sidebar-search-fill" />
        <Tooltip open={open ? false : undefined}>
          <TooltipTrigger asChild>
            <button
              ref={buttonRef}
              type="button"
              aria-label={label}
              aria-expanded={open}
              tabIndex={open ? -1 : undefined}
              className="sidebar-search-button"
              onClick={() => (open ? inputRef.current?.focus() : onOpenChange(true))}
            >
              <Search size={16} strokeWidth={1.75} aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {keys ? `${label} ${keys}` : label}
          </TooltipContent>
        </Tooltip>
        <div data-part="search-field" inert={!open || undefined} className="sidebar-search-field">
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={open && query.trim() !== ''}
            aria-controls={RESULTS_ID}
            aria-autocomplete="list"
            aria-label={placeholder}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.stopPropagation()
                close(true)
              }
            }}
          />
          {query ? (
            <button
              type="button"
              aria-label={t('sidebar.search.clear', 'Close search')}
              className="sidebar-search-clear"
              onClick={() => close(true)}
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : (
            <kbd aria-hidden className="sidebar-search-esc">
              Esc
            </kbd>
          )}
        </div>
      </div>
      {open && query.trim() ? (
        <SidebarSearchResults
          query={query}
          shown={focused}
          inputRef={inputRef}
          onPick={pick}
          onSearchEverything={searchEverything}
        />
      ) : null}
    </div>
  )
}

type Result = {
  entry: SidebarDirectoryEntry
  name: readonly BotSearchRange[]
  /** What matched when the name did not: a bot's purpose or a person's account name. */
  detail: { text: string; ranges: readonly BotSearchRange[] } | null
}

function useResults(
  query: string
): { page: (typeof SIDEBAR_PAGE_DETAILS)[number]; results: Result[] }[] {
  const directory = useSidebarDirectory()
  const purposes = useKnownBotPurposes()
  useEffect(() => void refreshBotPurposes(), [])
  return useMemo(() => {
    const match = (entry: SidebarDirectoryEntry): Result | null => {
      const name = matchBotSearchText(entry.name, query)
      if (name) {
        return { entry, name, detail: null }
      }
      const other =
        entry.kind === 'bot'
          ? (getBotPurpose(botRefKey(entry.bot)) ?? purposes.get(botRefKey(entry.bot)))
          : entry.kind === 'person'
            ? entry.contact.name
            : null
      const ranges = other ? matchBotSearchText(other, query) : null
      return other && ranges ? { entry, name: [], detail: { text: other, ranges } } : null
    }
    return SIDEBAR_PAGE_DETAILS.map((page) => ({
      page,
      results: directory
        .filter((entry) => entry.page === page.id)
        .flatMap((entry) => match(entry) ?? [])
        .sort((a, b) => Number(a.detail !== null) - Number(b.detail !== null))
        .slice(0, RESULTS_PER_PAGE)
    })).filter(({ results }) => results.length > 0)
  }, [directory, purposes, query])
}

function SidebarSearchResults({
  query,
  shown,
  inputRef,
  onPick,
  onSearchEverything
}: {
  query: string
  /** Hidden, with the query kept, while focus is elsewhere. */
  shown: boolean
  inputRef: React.RefObject<HTMLInputElement | null>
  onPick: (entry: SidebarDirectoryEntry) => void
  onSearchEverything: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const currentPage = useAppStore((s) => s.sidebarPage)
  const sections = useResults(query)
  const flat = sections.flatMap(({ results }) => results)
  // The last row, after every result, opens the palette.
  const rowCount = flat.length + 1
  const [marked, setMarked] = useState({ query, index: 0 })
  if (marked.query !== query) {
    setMarked({ query, index: 0 })
  }
  const index = Math.min(marked.index, rowCount - 1)
  const mark = (next: number): void => setMarked({ query, index: next })
  const run = (row: number): void => {
    const result = flat[row]
    if (result) {
      onPick(result.entry)
    } else {
      onSearchEverything()
    }
  }
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {})
  useEffect(() => {
    keyHandler.current = (event) => {
      if (event.isComposing) {
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        mark((index + (event.key === 'ArrowDown' ? 1 : rowCount - 1)) % rowCount)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        run(index)
      }
    }
  })
  useEffect(() => {
    const input = inputRef.current
    const onKeyDown = (event: KeyboardEvent): void => keyHandler.current(event)
    input?.addEventListener('keydown', onKeyDown)
    return () => input?.removeEventListener('keydown', onKeyDown)
  }, [inputRef])
  useEffect(() => {
    inputRef.current?.setAttribute('aria-activedescendant', `${RESULTS_ID}-${index}`)
    const input = inputRef.current
    return () => input?.removeAttribute('aria-activedescendant')
  }, [index, inputRef])
  let row = -1
  return (
    <div
      id={RESULTS_ID}
      role="listbox"
      aria-label={t('auto.components.sidebar.SidebarNav.80611a8b10', 'Search')}
      data-shown={shown ? '' : undefined}
      inert={!shown || undefined}
      className="sidebar-search-results"
      // The field keeps focus, so a click never blurs it before it lands.
      onMouseDown={(event) => event.preventDefault()}
    >
      {sections.length === 0 ? (
        <p className="px-2 pt-2 pb-1.5 text-[11.5px] text-muted-foreground">
          {t('sidebar.search.none', 'No matches in Bots, People or Groups')}
        </p>
      ) : null}
      {sections.map(({ page, results }) => (
        <div key={page.id} role="group" aria-label={page.label(t)}>
          <div className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
            {page.label(t)}
          </div>
          {results.map(({ entry, name, detail }) => {
            row += 1
            const at = row
            return (
              <ResultRow key={entry.star} id={at} marked={at === index} onMark={mark} onRun={run}>
                <SidebarEntryPicture entry={entry} className="size-5.5 rounded-md text-[10px]" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <Marked text={entry.name} ranges={name} className="text-[12.5px] leading-4" />
                  {detail ? (
                    <Marked
                      text={detail.text}
                      ranges={detail.ranges}
                      className="text-[11px] leading-3.5 text-muted-foreground"
                    />
                  ) : null}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                  {page.id === currentPage
                    ? t('sidebar.search.thisPage', 'This page')
                    : t('sidebar.search.opensPage', 'Opens {{page}}', { page: page.label(t) })}
                  {at === index ? <CornerDownLeft className="size-3" aria-hidden /> : null}
                </span>
              </ResultRow>
            )
          })}
        </div>
      ))}
      <div className="mt-1 border-t border-foreground/8 pt-1">
        <ResultRow id={flat.length} marked={index === flat.length} onMark={mark} onRun={run}>
          <Search size={14} strokeWidth={1.75} className="mx-1 text-muted-foreground" aria-hidden />
          <SidebarRowName withTooltip={false} className="flex-1 text-[12.5px]">
            {t('sidebar.search.everything', 'Search repositories, tabs and more')}
          </SidebarRowName>
        </ResultRow>
      </div>
      <div aria-hidden className="sidebar-search-keys">
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          {t('sidebar.search.keyMove', 'Move')}
        </span>
        <span>
          <kbd>↵</kbd>
          {t('sidebar.search.keyOpen', 'Open')}
        </span>
        <span>
          <kbd>Esc</kbd>
          {t('sidebar.search.keyClose', 'Close')}
        </span>
      </div>
    </div>
  )
}

function ResultRow({
  id,
  marked,
  onMark,
  onRun,
  children
}: {
  id: number
  marked: boolean
  onMark: (row: number) => void
  onRun: (row: number) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      id={`${RESULTS_ID}-${id}`}
      role="option"
      aria-selected={marked}
      className={cn(
        'flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-2 py-1',
        marked && 'bg-foreground/7'
      )}
      onMouseMove={() => {
        if (!marked) {
          onMark(id)
        }
      }}
      onClick={() => onRun(id)}
    >
      {children}
    </div>
  )
}

function Marked({
  text,
  ranges,
  className
}: {
  text: string
  ranges: readonly BotSearchRange[]
  className: string
}): React.JSX.Element {
  return (
    <SidebarRowName withTooltip={false} className={className}>
      {splitBotSearchText(text, ranges).map((part, index) =>
        part.marked ? (
          <b key={index} className="font-semibold text-foreground">
            {part.text}
          </b>
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
        )
      )}
    </SidebarRowName>
  )
}
