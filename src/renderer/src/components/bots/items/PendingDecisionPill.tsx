// A bot chat's Needs you pill sits above the composer card. One item opens straight into
// the Items panel, while several open a list. A chat without a composer shows it below the transcript.
import { ChevronRight } from 'lucide-react'
import { useContext, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { FadeText } from '@/components/ui/fade-text'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  botItemOwnerActionGroupName,
  botItemOwnerActionLabel,
  groupByBotItemOwnerAction,
  type BotItemOwnerActionGroup
} from '../../../../../shared/bots/bot-item-owner-action'
import { ComposerFloatSlotContext } from '../../native-chat/composer/editor/composer-float-slot'
import { WORKER_DOCK_SURFACE_CLASS } from '../../native-chat/tools/tasks/dock/chat-status-chip'
import { formatBotItemNumber } from '../../../../../shared/bots/bot-items'
import { openBotItem } from './bot-item-open'
import type { ChatNeedsYouEntry } from './chat-needs-you'
import { openSharedTask } from './SharedTaskLink'

import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { AttentionDot } from '../AttentionDot'
import { BotItemSubgroupHeading } from '../BotItemSubgroupHeading'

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
  const titleEscape = useRef<KeyboardEvent | null>(null)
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
      <BotItemStatusGlyph status="needs_you" size="compact" />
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
        tone="list"
        // A title showing whole is the topmost layer and takes the Escape. One press still closes the
        // list, once it gets here: closing both at once would leave the tooltip provider thinking one
        // is open.
        onKeyDown={(event) => {
          if (event.nativeEvent === titleEscape.current && !isImeOwnedKeyboardEvent(event)) {
            setOpen(false)
          }
        }}
        className="max-h-(--radix-popover-content-available-height) w-[min(460px,calc(100vw-32px))] max-w-(--radix-popover-content-available-width)"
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
              onTitleEscape={(event) => {
                titleEscape.current = event
              }}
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
  onOpen,
  onTitleEscape
}: {
  group: BotItemOwnerActionGroup
  rows: readonly ChatNeedsYouEntry[]
  failed: ReadonlySet<string>
  onOpen: (entry: ChatNeedsYouEntry) => void
  onTitleEscape: (event: KeyboardEvent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  return (
    <div role="group" aria-labelledby={nameId} className="flex flex-col">
      <BotItemSubgroupHeading
        data-needs-you-group={group}
        icon={<BotItemStatusGlyph status="needs_you" className="mr-1" />}
        name={botItemOwnerActionGroupName(group, t)}
        nameId={nameId}
        count={rows.length}
      />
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
            // Lines as tall as the row, so moving down the list never leaves the titles.
            className="flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-[13px] leading-7 text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
            onClick={() => onOpen(entry)}
          >
            {/* As wide as the heading's hand, so numbers start under the group's name. */}
            <span className="flex w-3.5 shrink-0 justify-center">
              <AttentionDot />
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {formatBotItemNumber(entry.number)}
            </span>
            <FadeText
              withTooltip
              tooltipAlign="start"
              onTooltipEscape={onTitleEscape}
              className="min-w-[45%] flex-1"
            >
              {entry.title}
            </FadeText>
            {tag ? (
              <span className="min-w-0 text-xs text-muted-foreground">
                <FadeText fadeWidth={16}>{tag}</FadeText>
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
