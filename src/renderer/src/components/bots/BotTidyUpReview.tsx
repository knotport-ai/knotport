// "Last night's tidy-up": a glass popover on whatever opened it, one tagged row per change, and Undo
// for the whole run (its one History row). The caller owns the Popover and its trigger.
import { useId, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, History, Undo2 } from 'lucide-react'
import { formatAutomationDateTime } from '@/components/automations/automation-page-parts'
import { PopoverContent } from '@/components/ui/popover'
import { StatusBadge } from '@/components/ui/status-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { tidyUpChangeCount, type BotTidyUpView } from '../../../../shared/bot-memory/views'
import { tidyUpChangeRows, tidyUpKindCounts, type TidyUpChangeRow } from './bot-tidy-up-review-rows'

type TidyUpRun = NonNullable<BotTidyUpView['last']>

/** "Today, 3:12 AM · read 4 chats · took 2 min". */
export function tidyUpRunMeta(run: TidyUpRun, withChats = true): string {
  return [
    formatAutomationDateTime(run.at),
    ...(withChats ? [readChats(run.chats)] : []),
    took(run)
  ].join(' · ')
}

function took(run: TidyUpRun): string {
  const minutes = Math.max(1, Math.round(run.tookMs / 60_000))
  return translate('settings.bots.tidyUp.took', 'took {{value}} min', { value: minutes })
}

function readChats(count: number): string {
  return translate('settings.bots.tidyUp.readChats', 'read {{count}} chats', {
    count,
    defaultValue_one: 'read {{count}} chat'
  })
}

const ROW_GRID =
  'grid w-full grid-cols-[64px_minmax(0,1fr)_14px] gap-2 rounded-[7px] px-2 text-left'

function ChangeRow({
  row,
  first,
  open,
  undone,
  onToggle
}: {
  row: TidyUpChangeRow
  first: boolean
  open: boolean
  /** The run was undone: its rows read as no longer in effect. */
  undone: boolean
  onToggle: () => void
}): React.JSX.Element {
  // Only the first row of a kind shows its tag; the rest say it to screen readers alone.
  const tag = first ? (
    <StatusBadge variant="tag" className="mt-px">
      {row.tag}
    </StatusBadge>
  ) : (
    <span className="sr-only">{row.tag}</span>
  )
  const text = (
    <span
      className={cn(
        'min-w-0',
        open ? 'whitespace-normal break-words' : 'truncate',
        undone && 'text-muted-foreground'
      )}
    >
      {row.text}
      {open && row.note ? (
        <span className="mt-0.5 block text-settings-caption text-muted-foreground">{row.note}</span>
      ) : null}
    </span>
  )
  if (!row.expandable) {
    return (
      <li className={cn(ROW_GRID, 'min-h-6.5 items-center', first && 'mt-1 first:mt-0')}>
        <span>{tag}</span>
        {text}
      </li>
    )
  }
  const Chevron = open ? ChevronUp : ChevronDown
  return (
    <li className={cn(first && 'mt-1 first:mt-0')}>
      <button
        type="button"
        data-tidy-up-row=""
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          ROW_GRID,
          'group min-h-6.5 hover:bg-modal-tonal-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          open ? 'items-start bg-modal-tonal-surface-hover py-1.5' : 'items-center'
        )}
      >
        <span>{tag}</span>
        {text}
        <Chevron
          aria-hidden
          className={cn(
            'size-3.5 text-muted-foreground',
            open ? 'mt-0.5' : 'invisible group-hover:visible group-focus-visible:visible'
          )}
        />
      </button>
    </li>
  )
}

/** Arrow keys, Home and End move between the rows that open. */
function moveRowFocus(event: React.KeyboardEvent<HTMLUListElement>): void {
  const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
  if (!keys.includes(event.key)) {
    return
  }
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-tidy-up-row]')]
  if (rows.length === 0) {
    return
  }
  event.preventDefault()
  const at = rows.indexOf(document.activeElement as HTMLButtonElement)
  const next =
    event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? rows.length - 1
        : event.key === 'ArrowDown'
          ? Math.min(rows.length - 1, at + 1)
          : Math.max(0, at - 1)
  rows[next]?.focus()
}

export function BotTidyUpReview({
  run,
  onUndo,
  onOpenHistory,
  side = 'top'
}: {
  run: TidyUpRun
  onUndo: () => void
  /** Absent where History is already on screen. */
  onOpenHistory?: () => void
  side?: 'top' | 'bottom'
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const content = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<ReadonlySet<number>>(() => new Set())
  const rows = tidyUpChangeRows(run, t)
  const count = tidyUpChangeCount(run)
  // A nightly run reads as last night's; one from Tidy now during the day doesn't.
  const title =
    new Date(run.at).getHours() < 9
      ? t('settings.bots.tidyUp.reviewTitleNight', 'Last night’s tidy-up')
      : t('settings.bots.tidyUp.reviewTitle', 'Last tidy-up')
  const changes = t('settings.bots.tidyUp.changes', '{{count}} changes', {
    count,
    defaultValue_one: '{{count}} change'
  })
  const toggle = (at: number): void =>
    setOpened((current) => {
      const next = new Set(current)
      if (!next.delete(at)) {
        next.add(at)
      }
      return next
    })
  const canUndo = !run.undone && run.rowId !== null && count > 0
  return (
    <PopoverContent
      side={side}
      align="start"
      sideOffset={6}
      collisionPadding={12}
      aria-labelledby={titleId}
      ref={content}
      tabIndex={-1}
      // The first row, never Undo: opening the review must not leave a whole-run Undo one key away.
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        const node = content.current
        const target = node?.querySelector<HTMLElement>('[data-tidy-up-row]') ?? node
        target?.focus()
      }}
      className="flex max-h-[min(var(--radix-popover-content-available-height),520px)] w-[368px] max-w-[calc(100vw-24px)] flex-col"
    >
      <div className="px-3.5 pt-3 pb-2">
        <div className="flex items-baseline gap-2">
          <h2 id={titleId} className="min-w-0 truncate text-settings-heading font-semibold">
            {title}
          </h2>
          {run.undone ? (
            <StatusBadge>{t('settings.bots.tidyUp.undoneBadge', 'Undone')}</StatusBadge>
          ) : null}
          <span className="ml-auto shrink-0 text-settings-detail text-muted-foreground">
            {formatAutomationDateTime(run.at)} · {changes}
          </span>
        </div>
        <p className="mt-0.5 text-pretty text-settings-caption text-muted-foreground">
          {count > 0
            ? [...tidyUpKindCounts(run, t), readChats(run.chats)].join(' · ')
            : [readChats(run.chats), took(run)].join(' · ')}
        </p>
      </div>
      {rows.length > 0 ? (
        <ul
          className="scrollbar-sleek min-h-0 max-h-[340px] flex-1 overflow-y-auto px-1.5 pb-1.5 text-settings-body"
          onKeyDown={moveRowFocus}
        >
          {rows.map((row, at) => (
            <ChangeRow
              key={`${row.kind}:${at}`}
              row={row}
              first={at === 0 || rows[at - 1].kind !== row.kind}
              open={opened.has(at)}
              undone={run.undone}
              onToggle={() => toggle(at)}
            />
          ))}
        </ul>
      ) : (
        <p className="px-3.5 pb-3 text-settings-detail text-muted-foreground">
          {t(
            'settings.bots.tidyUp.nothingChanged',
            'Nothing changed. The new chats had nothing worth keeping and memory was already tidy.'
          )}
        </p>
      )}
      <div className="mt-0.5 flex min-h-9 items-center justify-between gap-3 px-3.5 pt-0.5 pb-1.5">
        {run.undone ? (
          <p className="text-settings-caption text-muted-foreground">
            {t('settings.bots.tidyUp.undoneShort', 'MEMORY.md is back as it was before.')}
          </p>
        ) : canUndo ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className={TEXT_ACTION} onClick={onUndo}>
                <Undo2 aria-hidden className="size-3.5" />
                {t('settings.bots.tidyUp.undoAll', 'Undo tidy-up')}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              {t(
                'settings.bots.tidyUp.undoNote',
                'Undo puts MEMORY.md back as it was before this tidy-up, all at once. The copies in topic files and the archive stay.'
              )}
            </TooltipContent>
          </Tooltip>
        ) : (
          <span />
        )}
        {onOpenHistory ? (
          <button type="button" className={TEXT_ACTION} onClick={onOpenHistory}>
            <History aria-hidden className="size-3.5" />
            {t('settings.bots.tidyUp.openHistory', 'Open history')}
          </button>
        ) : null}
      </div>
    </PopoverContent>
  )
}

const TEXT_ACTION =
  '-mx-1.5 inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-settings-detail font-medium whitespace-nowrap text-muted-foreground hover:bg-modal-tonal-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
