// One chat in the Chats tab: one folded row; its chevron shows the workers it started, capped and stepped.
import { useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { WorktreeTitleInlineRename } from '@/components/sidebar/workspace-card/identity/WorktreeTitleInlineRename'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBotChatInlineRename } from '@/lib/agent-session/naming/knotport-chat-rename'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { OverflowTooltip } from '@/components/ui/overflow-tooltip'
import { chatTreeRead } from './use-bot-chat-tree'
import { useBotUsageLimitStopIndex } from './use-bot-usage-limit-stops'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import type { Bot } from '../../../../shared/bot-types'
import { botChatUnreadMark } from '../../../../shared/bots/bot-chat-unread-marks'
import {
  CHAT_TREE_CAPS,
  chatRunningCount,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import {
  CHATS_TAB_FIRST_WORKERS,
  chatsTabWorkers
} from '../../../../shared/bots/bot-chat-tree-view'
import { shownRowCount } from '../../../../shared/list-overflow'
import { CONNECTOR_SOURCE_NAMES } from '../../../../shared/connectors/external-conversation-link'
import {
  BotChatGroupActivity,
  chatNeedsYou,
  useChatGroupActivityLabel
} from './BotChatGroupActivity'
import { BotChatStatusSlot, useBotChatLabel } from './BotChatOriginIcon'
import { BotChatPaging, FOLD_TOGGLE_CLASS, MENU_TAKES_PLACE } from './BotChatRowControls'
import { BotChatTreeWorkerRow } from './BotChatTreeWorkerRow'
import {
  BotChatPinButton,
  BotChatContextMenu,
  BotChatMoreButton,
  botChatHasMenu
} from './BotChatRowMenu'
import { openWorkspaceChatRow } from './bot-session-open'
import { BotChatRestoreButton } from './bot-chat-archive-actions'
import { BotChatLine, ChatRowLive, ChatRowWork } from './BotChatLine'
export { BotChatLine } from './BotChatLine'

export function BotChatTreeGroup({
  bot,
  workspaceId,
  chat,
  unfolded,
  onFold,
  loadMore,
  hidePerson = false
}: {
  bot: Bot
  workspaceId?: string
  chat: BotChatTreeChat
  hidePerson?: boolean
  /** The panel's own fold, apart from the sidebar's; null for a search's chat hit, which lists no workers. */
  unfolded: boolean | null
  onFold: (open: boolean) => void
  loadMore: (chatId: string) => void
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const pinned = useAppStore((s) => isBotChatPinned(s.pinnedBotChatIds, chat))
  const stopIndex = useBotUsageLimitStopIndex()
  const [limit, setLimit] = useState(CHATS_TAB_FIRST_WORKERS)
  const titleRef = useRef<HTMLSpanElement>(null)
  const foldable = unfolded !== null && chat.runningTotal + chat.finishedTotal > 0
  const open = foldable && unfolded === true
  const { workers, more, read } = chatsTabWorkers(chat, limit)
  const source =
    chat.origin === 'slack' || chat.origin === 'linear' || chat.origin === 'github'
      ? CONNECTOR_SOURCE_NAMES[chat.origin]
      : null
  // A side chat has no title until its first turn.
  const serverTitle = formatPlainTextPreview(chat.title) || t('bots.chats.untitled', 'New chat')
  const {
    title,
    canRename,
    renaming,
    setRenaming,
    beginRename,
    requestRename,
    consumeBeginRename,
    handleRename
  } = useBotChatInlineRename({
    bot,
    chat,
    serverTitle,
    onCommitted: () => chatTreeRead.request({ hostId: bot.hostId, id: bot.id })
  })
  const moreLabel =
    more > 0
      ? t('bots.chats.showMoreCount', 'Show {{count}} more', {
          count: shownRowCount(more, CHAT_TREE_CAPS.step)
        })
      : null
  const label = useBotChatLabel(chat, title)
  const toggleFold = (): void => {
    if (!open && read) {
      loadMore(chat.chatId)
    }
    onFold(!open)
  }
  const showMore = (): void => {
    const next = limit + CHAT_TREE_CAPS.step
    if (chatsTabWorkers(chat, next).read) {
      loadMore(chat.chatId)
    }
    setLimit(next)
  }
  // A press only opens the chat, the open one too; the chevron alone folds. A double-click opens once.
  const pressRow = (event: { detail: number }): void => {
    if (!renaming && event.detail <= 1) {
      openWorkspaceChatRow(bot, chat, workspaceId)
    }
  }
  const stop = stopIndex.bySession.get(chat.chatId)
  const mark = botChatUnreadMark(chat)
  const activity = {
    needsYou: Number(chatNeedsYou(chat) || Boolean(stop && !stop.auto)),
    unread: mark.count,
    quiet: mark.dot,
    running: Number(chat.live === 'replying' || chatRunningCount(chat) > 0)
  }
  const attentionLabel = useChatGroupActivityLabel(activity)
  const menuProps = {
    bot,
    chat,
    workspaceId,
    onOpen: () => openWorkspaceChatRow(bot, chat, workspaceId),
    onRename: requestRename
  }
  return (
    <div className="flex flex-col">
      <BotChatContextMenu {...menuProps}>
        <div className="group/bot-chat relative flex w-full min-w-0 items-start gap-1 rounded-md py-1.5 pr-2 pl-2 hover:bg-accent">
          {/* The title takes no pointer under this button, so the button shows it whole. */}
          <OverflowTooltip label={titleRef} content={title} align="start">
            <button
              type="button"
              aria-label={[label, attentionLabel].filter(Boolean).join(' · ')}
              className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              onClick={pressRow}
              // A held key repeats its click; it must not open the chat again and again.
              onKeyDown={(event) => {
                if (event.repeat) {
                  event.preventDefault()
                }
              }}
            />
          </OverflowTooltip>
          {/* A chat with workers: its source icon turns into the fold chevron on hover, and stays one while unfolded. */}
          <span className="relative flex h-5 w-4 shrink-0 items-center justify-center">
            <BotChatStatusSlot
              chat={chat}
              stop={stop ?? null}
              className={cn(
                'h-5 w-4',
                // Hidden exactly while the chevron over it shows: on hover, or while it has focus.
                foldable &&
                  'group-hover/bot-chat:invisible group-has-[[data-fold]:focus-visible]/bot-chat:invisible',
                open && 'invisible'
              )}
              iconClassName="size-3.5"
              onClick={pressRow}
            />
            {foldable ? (
              <button
                type="button"
                data-fold=""
                aria-expanded={open}
                aria-label={
                  open
                    ? t('bots.chats.fold', 'Fold {{name}}', { name: title })
                    : t('bots.chats.unfold', 'Unfold {{name}}', { name: title })
                }
                className={cn(
                  'absolute inset-0',
                  FOLD_TOGGLE_CLASS,
                  !open && 'opacity-0 group-hover/bot-chat:opacity-100 focus-visible:opacity-100'
                )}
                onClick={toggleFold}
              >
                <ChevronRight className={cn('size-3.5', open && 'rotate-90')} />
              </button>
            ) : null}
          </span>
          <span className="min-w-0 flex-1 pl-1">
            <span className="flex min-w-0 items-center gap-1.5">
              <WorktreeTitleInlineRename
                displayName={title}
                disabled={!canRename}
                showUnreadEmphasis={mark.count > 0}
                boldestWeight={600}
                className={cn('text-[13px] leading-5', mark.count === 0 && 'font-medium')}
                editingClassName="relative z-10 flex-1"
                titleRef={titleRef}
                titleTooltip={false}
                titleTabIndex={null}
                onEditingChange={setRenaming}
                onRename={handleRename}
                beginEditing={beginRename}
                onBeginEditingConsumed={consumeBeginRename}
              />
              {chat.unseen ? (
                <span className="shrink-0 rounded bg-status-wash px-1 text-[10px] leading-[14px] font-semibold text-foreground">
                  {t('bots.chats.newTag', 'New')}
                </span>
              ) : null}
              <span className="flex-1" />
              {!renaming ? <BotChatPinButton chat={chat} pinned={pinned} /> : null}
              {!renaming ? <BotChatRestoreButton bot={bot} chat={chat} /> : null}
              {/* The ⋯ takes the time's place on hover, flush to the same edge, so nothing moves. */}
              <span className="group/chat-end relative flex h-5 min-w-6 shrink-0 items-center justify-end">
                {attentionLabel || chat.lastActiveAt > 0 ? (
                  <span
                    className={cn(
                      'text-2xs text-muted-foreground tabular-nums',
                      botChatHasMenu(chat) && MENU_TAKES_PLACE
                    )}
                  >
                    {attentionLabel ? (
                      <BotChatGroupActivity
                        activity={activity}
                        label={attentionLabel}
                        count="never"
                      />
                    ) : (
                      formatUiShortTimeAgo(chat.lastActiveAt, intlLocale)
                    )}
                  </span>
                ) : null}
                <BotChatMoreButton
                  {...menuProps}
                  className="absolute top-1/2 right-0 -translate-y-1/2"
                />
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                <BotChatLine
                  bot={bot}
                  chat={chat}
                  folded={false}
                  liveAtEnd
                  hidePerson={hidePerson}
                />
              </span>
              <ChatRowLive chat={chat} />
              <ChatRowWork chat={chat} />
            </span>
          </span>
        </div>
      </BotChatContextMenu>
      {open ? (
        <div className="mb-1 ml-6 flex flex-col @max-[240px]:ml-3.5">
          {workers.map((worker) => (
            <BotChatTreeWorkerRow
              key={worker.key}
              bot={bot}
              worker={worker}
              chat={[source, title].filter(Boolean).join(' · ')}
            />
          ))}
          <BotChatPaging
            more={moreLabel ? [{ label: moreLabel, onClick: showMore }] : []}
            onFewer={
              limit > CHATS_TAB_FIRST_WORKERS ? () => setLimit(CHATS_TAB_FIRST_WORKERS) : null
            }
            className="py-1 pl-5 text-xs"
          />
        </div>
      ) : null}
    </div>
  )
}
