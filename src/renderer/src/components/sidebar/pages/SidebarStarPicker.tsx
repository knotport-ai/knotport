import React, { useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Search } from '@/components/icons/motion-line-icons'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { matchBotSearchText } from '../../../../../shared/bots/bot-sidebar-search'
import type { SidebarDirectoryEntry } from './sidebar-directory'
import { SIDEBAR_PAGE_DETAILS } from './sidebar-page-details'
import { SidebarEntryPicture } from './SidebarEntryPicture'
import { moveRowFocus } from './sidebar-row-focus'

/** The grid's next empty slot: one click picks what goes in it. */
export function SidebarStarPicker({
  entries,
  hint
}: {
  entries: readonly SidebarDirectoryEntry[]
  /** Said beside the slot while the grid is empty. */
  hint: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const label = t('sidebar.star.add', 'Add a favorite')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={open ? false : undefined}>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={label}
              data-sidebar-star-add=""
              className="sidebar-favorite group/star-add"
            >
              <span className="sidebar-favorite-slot">
                <Plus className="size-3.5" strokeWidth={1.75} aria-hidden />
              </span>
              <span className="sidebar-favorite-name">{t('sidebar.star.addShort', 'Add')}</span>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
      {hint ? <p className="sidebar-favorites-hint">{hint}</p> : null}
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={12}
        tone="status"
        aria-label={label}
        className="flex w-[248px] flex-col"
      >
        <StarPickerList entries={entries} onPicked={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  )
}

function StarPickerList({
  entries,
  onPicked
}: {
  entries: readonly SidebarDirectoryEntry[]
  onPicked: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const stars = useAppStore((s) => s.sidebarStars)
  const listRef = useRef<HTMLDivElement>(null)
  const sections = useMemo(() => {
    const starred = new Set(stars)
    const open = entries.filter(
      (entry) =>
        !starred.has(entry.star) &&
        (query.trim() === '' || matchBotSearchText(entry.name, query) !== null)
    )
    return SIDEBAR_PAGE_DETAILS.map((page) => ({
      page,
      entries: open.filter((entry) => entry.page === page.id)
    })).filter((section) => section.entries.length > 0)
  }, [entries, stars, query])
  const pick = (entry: SidebarDirectoryEntry): void => {
    useAppStore.getState().toggleSidebarStar(entry.star)
    onPicked()
  }
  const placeholder = t('sidebar.star.filter', 'Filter bots, people, groups')
  return (
    <>
      <label className="flex h-7.5 shrink-0 items-center gap-2 rounded-lg bg-foreground/5 px-2">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="text"
          value={query}
          placeholder={placeholder}
          aria-label={placeholder}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-[12.5px] leading-5 outline-none placeholder:text-muted-foreground"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) {
              return
            }
            if (event.key === 'Enter' && sections[0]) {
              event.preventDefault()
              pick(sections[0].entries[0]!)
            } else if (event.key === 'ArrowDown') {
              event.preventDefault()
              listRef.current?.querySelector('button')?.focus()
            }
          }}
        />
      </label>
      <div
        ref={listRef}
        onKeyDown={moveRowFocus}
        className="scrollbar-sleek -mr-1 mt-1 max-h-[280px] overflow-y-auto overscroll-contain pr-1"
      >
        {sections.length === 0 ? (
          <p className="px-2 py-3 text-[11.5px] text-muted-foreground">
            {query.trim()
              ? t('sidebar.search.none', 'No matches in Bots, People or Groups')
              : t('sidebar.star.nothingLeft', 'Everything here is already starred.')}
          </p>
        ) : (
          sections.map(({ page, entries: rows }) => (
            <section key={page.id} aria-label={page.label(t)}>
              <h3 className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
                {page.label(t)}
              </h3>
              {rows.map((entry) => (
                <button
                  key={entry.star}
                  type="button"
                  className="flex h-7.5 w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] outline-none hover:bg-foreground/6 focus-visible:bg-foreground/8"
                  onClick={() => pick(entry)}
                >
                  <SidebarEntryPicture entry={entry} className="size-5 rounded-md text-[10px]" />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                </button>
              ))}
            </section>
          ))
        )}
      </div>
    </>
  )
}
