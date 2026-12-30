// Dream review, with grouped changes and Undo for the run's History entry.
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
import {
  tidyUpChangeGroups,
  tidyUpKindCounts,
  type TidyUpChangeRow
} from './bot-tidy-up-review-rows'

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
  'grid min-h-6.5 w-full grid-cols-[minmax(0,1fr)_0.875rem] items-start gap-2 rounded-md px-2 py-1 text-left'

function ChangeRow({
  row,
  open,
  undone,
  onToggle
}: {
  row: TidyUpChangeRow
  open: boolean
  /** The run was undone: its rows read as no longer in effect. */
  undone: boolean
  onToggle: () => void
}): React.JSX.Element {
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
    return <li className={ROW_GRID}>{text}</li>
  }
  const Chevron = open ? ChevronUp : ChevronDown
  return (
    <li>
      <button
        type="button"
        data-tidy-up-row=""
        aria-expanded={open}
        onClick={onToggle}
        className={cn(
          ROW_GRID,
          'hover:bg-modal-tonal-surface-hover focus-visible:bg-modal-tonal-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        )}
      >
        {text}
        <Chevron aria-hidden className="mt-0.5 size-3.5 text-muted-foreground" />
      </button>
    </li>
  )
}

/** Arrow keys, Home and End move between the rows that open. */
function moveRowFocus(event: React.KeyboardEvent<HTMLDivElement>): void {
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
  side?: 'top' | 'bottom' | 'left'
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  const content = useRef<HTMLDivElement>(null)
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set())
  const groups = tidyUpChangeGroups(run, t)
  const count = tidyUpChangeCount(run)
  // A nightly run reads as last night's; one from Run now during the day doesn't.
  const title =
    (run.trigger === 'night' || run.trigger === undefined) && new Date(run.at).getHours() < 9
      ? t('settings.bots.tidyUp.reviewTitleNight', 'Last night’s Dream')
      : t('settings.bots.tidyUp.reviewTitle', 'Latest Dream')
  const changes = t('settings.bots.tidyUp.changes', '{{count}} changes', {
    count,
    defaultValue_one: '{{count}} change'
  })
  const toggle = (key: string): void =>
    setOpened((current) => {
      const next = new Set(current)
      if (!next.delete(key)) {
        next.add(key)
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
      {groups.length > 0 ? (
        <div
          className="scrollbar-sleek min-h-0 max-h-[340px] flex-1 space-y-2 overflow-y-auto scroll-stable px-1.5 pb-1.5 text-settings-body"
          onKeyDown={moveRowFocus}
        >
          {groups.map(({ kind, caption, rows }) => {
            const captionId = `${titleId}-${kind}`
            return (
              <div key={kind}>
                <h3
                  id={captionId}
                  className="px-2 pb-0.5 text-settings-caption font-medium text-muted-foreground"
                >
                  {caption}
                </h3>
                <ul aria-labelledby={captionId}>
                  {rows.map((row) => (
                    <ChangeRow
                      key={row.id}
                      row={row}
                      open={opened.has(row.id)}
                      undone={run.undone}
                      onToggle={() => toggle(row.id)}
                    />
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      ) : (
        <p className="px-3.5 pb-3 text-settings-detail text-muted-foreground">
          {t(
            'settings.bots.tidyUp.nothingChanged',
            'Dream found no new lessons or memory changes.'
          )}
        </p>
      )}
      <div className="mt-0.5 flex min-h-9 items-center justify-between gap-3 px-3.5 pt-0.5 pb-1.5">
        {run.undone ? (
          <p className="text-settings-caption text-muted-foreground">
            {t('settings.bots.tidyUp.undoneShort', 'This Dream run’s memory changes were undone.')}
          </p>
        ) : canUndo ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className={TEXT_ACTION} onClick={onUndo}>
                <Undo2 aria-hidden className="size-3.5" />
                {t('settings.bots.tidyUp.undoAll', 'Undo Dream')}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              {t('settings.bots.tidyUp.undoNote', 'Reverts this Dream run’s changes to memory.')}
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
