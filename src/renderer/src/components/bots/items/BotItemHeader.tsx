// The open item's top: number and title, when and where it was made, its status (and snooze) and its links. It
// stays at the top of the item's scroll the whole time (CSS sticky, nothing read on scroll), so the
// links are in view while the owner reads the activity or answers a question below.
import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useNow } from '@/lib/window-activity/use-now'
import { useTranslate } from '@/i18n/use-translate'
import { sanitizeChatDisplayTitle } from '../../../../../shared/agent-status/presentation/internal-turn-xml'
import type { Bot } from '../../../../../shared/bot-types'
import {
  botItemPickerStatuses,
  formatBotItemNumber,
  isBotItemSnoozed,
  isOpenBotItemStatus,
  type BotItem,
  type BotItemStatus
} from '../../../../../shared/bots/bot-items'
import { BotItemLinkChips } from './BotItemLinkChips'
import { BotItemUcpLinks } from './BotItemUcpLinks'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { BotItemSnoozeMenuItems, type BotItemSnoozing } from './BotItemSnooze'
import { formatBotItemSnoozeTime } from './bot-item-snooze-time'
import { botItemPickName, botItemStatusName } from './bot-item-status-name'
import { botHostTakes } from '../bot-host-capability'
import {
  BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY,
  BOTS_ITEM_WAITING_CAPABILITY
} from '../../../../../shared/bot-runtime-capabilities'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { cn } from '@/lib/class-names'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { BOT_ITEM_GUTTER } from './bot-item-gutter'
import { BotItemDeliveryTrail } from './BotItemDeliveryMark'
import { BotItemRenameDialog } from './BotItemRenameDialog'

export function BotItemHeader({
  bot,
  item,
  chatTitle,
  deleted,
  onStatus,
  onAutoClose,
  snoozing,
  scrollRef
}: {
  bot: Bot
  item: BotItem
  chatTitle: string
  /** Gone from the host: its status can no longer change. */
  deleted: boolean
  onStatus: (to: BotItemStatus) => void
  /** The owner lets the bot close this item itself once its work clears, or takes that back. */
  onAutoClose?: (autoClose: boolean) => void
  snoozing: BotItemSnoozing
  /** The item's scroller: a control Tab reaches is scrolled clear of this header, not under it. */
  scrollRef: React.RefObject<HTMLDivElement | null>
}): React.JSX.Element {
  const t = useTranslate()
  const header = useRef<HTMLDivElement | null>(null)
  useScrollPaddingBelow(scrollRef, header)
  const now = useNow(60_000)
  const snoozed = isBotItemSnoozed(item, now)
  // The host takes a rename only from the bot's owner.
  const canRename = useSharedBotHostOf(bot.hostId) === null
  const [renaming, setRenaming] = useState(false)
  const statusButton = useRef<HTMLButtonElement | null>(null)
  const displayChatTitle =
    sanitizeChatDisplayTitle(chatTitle) ?? t('bots.items.chatFallback', 'Chat')
  return (
    <div
      ref={header}
      className={cn(
        'sticky top-0 z-10 flex shrink-0 flex-col gap-1 border-b border-border/60 bg-[var(--bot-item-surface,var(--sidebar))] pt-0.5 pb-2',
        BOT_ITEM_GUTTER
      )}
    >
      <div>
        <h2
          title={item.title}
          className="line-clamp-2 break-words text-sm font-semibold leading-[19px] text-foreground [@media(max-height:620px)]:line-clamp-1"
        >
          <span className="font-normal tabular-nums text-muted-foreground">
            {formatBotItemNumber(item.number)}
          </span>{' '}
          {item.title}
        </h2>
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          <StatusMenu
            triggerRef={statusButton}
            item={item}
            bot={bot}
            waiting={botHostTakes(bot, BOTS_ITEM_WAITING_CAPABILITY)}
            disabled={deleted}
            onStatus={onStatus}
            onRename={canRename ? () => setRenaming(true) : undefined}
            onAutoClose={
              onAutoClose && botHostTakes(bot, BOTS_ITEM_ACCEPTANCE_RUNTIME_CAPABILITY)
                ? onAutoClose
                : undefined
            }
            snoozing={snoozing}
          />
          {/* The date stays whole; the chat title truncates, and a narrow pane drops it (the title's
              number and the Chat row already say both). */}
          <p className="flex min-w-0 gap-1 text-2xs text-muted-foreground">
            <span className="min-w-0 truncate @max-[360px]:hidden">
              {t('bots.items.view.subWhere', 'Item {{number}} · {{chat}}', {
                number: item.number,
                chat: displayChatTitle
              })}
              {Number.isNaN(new Date(item.createdAt).getTime()) ? null : ' ·'}
            </span>
            <NativeChatMessageTimestamp
              timestamp={item.createdAt}
              className="shrink-0 text-2xs text-muted-foreground"
            />
          </p>
        </div>
        {item.deliveries?.length ? (
          <div className="mt-0.5">
            <BotItemDeliveryTrail deliveries={item.deliveries} />
          </div>
        ) : null}
        {snoozed && item.snoozedUntil !== null ? (
          <div className="flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground">
            <BotItemStatusGlyph status="snoozed" />
            <span className="min-w-0 truncate">
              {t('bots.items.snooze.until', 'Snoozed until {{when}}', {
                when: formatBotItemSnoozeTime(item.snoozedUntil, now)
              })}
            </span>
            <Button
              variant="outline"
              size="xs"
              className="ml-auto h-[22px]"
              disabled={deleted}
              onClick={() => snoozing.snooze([item], null)}
            >
              {t('bots.items.snooze.unsnooze', 'Unsnooze')}
            </Button>
          </div>
        ) : null}
      </div>
      <BotItemLinkChips bot={bot} links={item.links} chat={displayChatTitle} />
      <BotItemUcpLinks links={item.links} />
      {renaming ? (
        <BotItemRenameDialog
          bot={bot}
          item={item}
          returnFocusRef={statusButton}
          onClose={() => setRenaming(false)}
        />
      ) : null}
    </div>
  )
}

/** Keyboard focus and scroll-into-view stop below the header rather than under it. Measured when the
 *  header changes size, never on scroll. */
function useScrollPaddingBelow(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  header: React.RefObject<HTMLDivElement | null>
): void {
  useEffect(() => {
    const root = scrollRef.current
    const node = header.current
    if (!root || !node || typeof ResizeObserver === 'undefined') {
      return
    }
    const previous = root.style.scrollPaddingTop
    const measure = (): void => {
      // offsetHeight is immune to ancestor transform animations (e.g. popover zoom-in-95).
      root.style.scrollPaddingTop = `${node.offsetHeight}px`
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => {
      observer.disconnect()
      root.style.scrollPaddingTop = previous
    }
  }, [scrollRef, header])
}

function StatusMenu({
  triggerRef,
  item,
  bot,
  waiting,
  disabled,
  onStatus,
  onRename,
  onAutoClose,
  snoozing
}: {
  triggerRef: React.RefObject<HTMLButtonElement | null>
  item: BotItem
  bot: Bot
  /** The item's host has Waiting. */
  waiting: boolean
  disabled: boolean
  onStatus: (to: BotItemStatus) => void
  onRename?: () => void
  /** Offered only where the item's host has the acceptance gate. */
  onAutoClose?: (autoClose: boolean) => void
  snoozing: BotItemSnoozing
}): React.JSX.Element {
  const t = useTranslate()
  const botName = bot.name || t('bots.items.view.theBot', 'the bot')
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={triggerRef}
          variant="ghost"
          size="xs"
          className="-ml-1.5 shrink-0"
          disabled={disabled}
        >
          <BotItemStatusGlyph status={item.status} />
          {botItemStatusName(item.status, t)}
          <ChevronDown className="size-3 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {botItemPickerStatuses(waiting).map((status) => (
          <DropdownMenuItem
            key={status}
            // Waiting again edits what it waits on.
            disabled={status === item.status && status !== 'waiting'}
            onSelect={() => onStatus(status)}
          >
            <span className="flex w-4 justify-center">
              <BotItemStatusGlyph status={status} size="menu" />
            </span>
            <span className="flex-1">{botItemPickName(status, t)}</span>
            {status === item.status ? <Check className="size-3" /> : null}
          </DropdownMenuItem>
        ))}
        {isOpenBotItemStatus(item.status) ? (
          <>
            <DropdownMenuSeparator />
            <BotItemSnoozeMenuItems items={[item]} snoozing={snoozing} />
          </>
        ) : null}
        {onRename ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onRename}>
              <span className="flex w-4 justify-center">
                <Pencil className="size-3.5" />
              </span>
              {t('bots.items.rename.action', 'Rename item')}
            </DropdownMenuItem>
          </>
        ) : null}
        {onAutoClose && isOpenBotItemStatus(item.status) ? (
          <>
            <DropdownMenuSeparator />
            {/* The one grant that lets the bot mark a deliverable item done without the owner's Accept. */}
            <DropdownMenuCheckboxItem
              checked={item.autoClose === true}
              onCheckedChange={(checked) => onAutoClose(checked === true)}
              data-bot-item-auto-close={item.autoClose === true ? 'on' : 'off'}
            >
              {t('bots.items.view.autoClose', 'Let {{bot}} close this when its work is done', {
                bot: botName
              })}
            </DropdownMenuCheckboxItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
