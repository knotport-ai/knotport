// A bot chat's one Needs you entry: a pill floated in the sky over the composer card, the same raised
// chip the worker dock draws, so it adds no height under the transcript. It counts everything the chat
// waits on the owner for; one item opens straight into the Items panel, more open a list over the
// pill to pick from. Without a composer slot (a chat with no docked composer) it sits in flow.
import { ChevronRight } from 'lucide-react'
import { useContext, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  botItemOwnerActionGroupName,
  botItemOwnerActionLabel,
  groupByBotItemOwnerAction,
  type BotItemOwnerActionGroup
} from '../../../../../shared/bots/bot-item-owner-action'
import { ComposerFloatSlotContext } from '../../native-chat/composer/holiday/composer-float-slot'
import { WORKER_DOCK_SURFACE_CLASS } from '../../native-chat/tools/tasks/dock/chat-status-chip'
import { openBotItem } from './bot-item-open'
import type { ChatNeedsYouEntry } from './chat-needs-you'
import { openSharedTask } from './SharedTaskLink'

/** The static amber mark of something waiting on the owner: no glow, no pulse. */
const NEEDS_YOU_DOT_CLASS = 'size-1.5 shrink-0 rounded-full bg-(--bot-activity-pill-needs-dot)'

async function openEntry(entry: ChatNeedsYouEntry): Promise<boolean> {
  if (entry.open.kind === 'item') {
    openBotItem(entry.open.bot, entry.open.uid)
    return true
  }
  // A chat-only mirror has no task of its own. The origin owns the pending question.
  return openSharedTask(entry.open.view, 'origin').catch(() => false)
}

export function PendingDecisionPill({
  entries
}: {
  entries: readonly ChatNeedsYouEntry[]
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const slot = useContext(ComposerFloatSlotContext)?.element ?? null
  const label = t('bots.chats.needsYouCount', '{{count}} needs you', { count: entries.length })
  const single = entries.length === 1 ? entries[0]! : null

  const review = async (entry: ChatNeedsYouEntry): Promise<void> => {
    setOpen(false)
    const opened = await openEntry(entry)
    setFailed((current) => {
      if (opened !== current.has(entry.ask)) {
        return current
      }
      const next = new Set(current)
      if (opened) {
        next.delete(entry.ask)
      } else {
        next.add(entry.ask)
      }
      return next
    })
  }

  const pill = (
    <button
      type="button"
      data-decision-needed-pill=""
      className={cn(
        WORKER_DOCK_SURFACE_CLASS,
        'flex h-7 max-w-full items-center gap-[7px] rounded-full px-[11px] text-xs font-medium whitespace-nowrap hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent'
      )}
      onClick={single ? () => void review(single) : undefined}
    >
      <span aria-hidden className={NEEDS_YOU_DOT_CLASS} />
      <span className="truncate" aria-live="polite">
        {label}
      </span>
      <span aria-hidden className="-mx-px text-muted-foreground/70">
        ·
      </span>
      <span className="inline-flex shrink-0 items-center gap-px text-muted-foreground">
        {single && failed.has(single.ask)
          ? t('sharedTask.unavailable', 'Task unavailable')
          : t('sharedTask.review', 'Review')}
        <ChevronRight className="size-3.5" aria-hidden />
      </span>
    </button>
  )
  const entry = single ? (
    pill
  ) : (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{pill}</PopoverTrigger>
      <PopoverContent
        aria-label={label}
        side="top"
        align="center"
        sideOffset={8}
        collisionPadding={8}
        // No fade or zoom: the glass fading over the transcript showed its text through the rows.
        className="scrollbar-sleek max-h-(--radix-popover-content-available-height) w-80 max-w-[min(calc(100vw-1rem),var(--radix-popover-content-available-width))] overflow-y-auto data-[state=closed]:animate-none data-[state=open]:animate-none"
      >
        <div data-needs-you-list="" className="flex flex-col p-1.5">
          <div className="px-2 pt-0.5 pb-1 text-xs text-muted-foreground">{label}</div>
          {groupByBotItemOwnerAction(entries, (row) => row.intent).map(({ group, rows }) => (
            <NeedsYouGroup
              key={group}
              group={group}
              rows={rows}
              failed={failed}
              onOpen={(row) => void review(row)}
            />
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
  return slot ? (
    createPortal(entry, slot)
  ) : (
    <div className="flex shrink-0 justify-center px-3 pb-2 sm:px-4">{entry}</div>
  )
}

function NeedsYouGroup({
  group,
  rows,
  failed,
  onOpen
}: {
  group: BotItemOwnerActionGroup
  rows: readonly ChatNeedsYouEntry[]
  failed: ReadonlySet<string>
  onOpen: (entry: ChatNeedsYouEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  return (
    <div role="group" aria-labelledby={nameId} className="flex flex-col">
      <div
        data-needs-you-group={group}
        className="flex h-6 min-w-0 items-end gap-1 px-2 pb-0.5 text-xs select-none"
      >
        <span id={nameId} className="truncate font-medium text-muted-foreground">
          {botItemOwnerActionGroupName(group, t)}
        </span>
        <span className="tabular-nums text-muted-foreground/70">{rows.length}</span>
      </div>
      {rows.map((entry) => {
        const tag = failed.has(entry.ask)
          ? t('sharedTask.unavailable', 'Task unavailable')
          : entry.delivery
            ? botItemOwnerActionLabel('verify', t, true)
            : entry.from
        return (
          <button
            key={entry.key}
            type="button"
            data-needs-you-row=""
            className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] outline-none hover:bg-accent focus-visible:bg-accent"
            onClick={() => onOpen(entry)}
          >
            <span aria-hidden className={NEEDS_YOU_DOT_CLASS} />
            <span className="min-w-0 flex-1 truncate text-foreground">
              {entry.title || `#${entry.number}`}
            </span>
            {tag ? (
              <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">
                {tag}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
