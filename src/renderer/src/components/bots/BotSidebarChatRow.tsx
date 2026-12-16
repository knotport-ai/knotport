import React, { memo } from 'react'
import { shallow } from 'zustand/shallow'
import { AttachedWorktreeCards } from '@/components/sidebar/AttachedWorktreeCards'
import { SidebarFoldBody, useSidebarFoldPresence } from '@/components/sidebar/SidebarFoldBody'
import { WorktreeTitleInlineRename } from '@/components/sidebar/workspace-card/identity/WorktreeTitleInlineRename'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { useBotChatInlineRename } from '@/lib/agent-session/naming/knotport-chat-rename'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { SidebarPinnedIndicator } from '@/components/sidebar/SidebarPinnedIndicator'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { Bot } from '../../../../shared/bot-types'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { chatTaskCountsText } from '../../../../shared/bots/bot-chat-tasks'
import { chatFoldSummary } from '../../../../shared/bots/bot-chat-tree'
import { chatSessionFailure, chatTaskRunText } from '../../../../shared/bots/bot-chat-task-run'
import {
  botSidebarWorkerPagingLabel,
  type BotSidebarChatTrailing,
  type BotSidebarChatView
} from '../../../../shared/bots/bot-sidebar-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { reuseEqualJson } from '../../../../shared/reuse-equal-json'
import { ListeningStatus } from '../listening/ListeningStatus'
import { useListening } from '../listening/listening-store'
import { BotChatStatusSlot, useBotChatLabel } from './BotChatOriginIcon'
import { BotChatPaging, BotChatRowEnd, useBotChatPress } from './BotChatRowControls'
import {
  BotChatContextMenu,
  BotChatMoreButton,
  botChatHasMenu,
  openBotRowMenuFromKeyboard
} from './BotChatRowMenu'
import { BotChatTaskSummary, BotSidebarChatBody } from './BotChatTaskRows'
import { BotSidebarWorkerRows } from './BotSidebarWorkerRows'
import { openBotSession, openWorkspaceChatRow } from './bot-session-open'
import { chatTreeRead } from './use-bot-chat-tree'
import { useChatTaskRuns } from './use-chat-task-runs'

function trailingText(
  t: Translate,
  trailing: BotSidebarChatTrailing | null,
  locale: string
): string | null {
  return !trailing
    ? null
    : trailing.kind === 'tasks'
      ? chatTaskCountsText(t, trailing.counts)
      : trailing.kind === 'summary'
        ? chatFoldSummary(t, trailing.counts)
        : formatUiShortTimeAgo(trailing.at, locale)
}

type BotSidebarChatProps = {
  bot: Bot
  view: BotSidebarChatView<Worktree>
  /** Listed under "Hide older". */
  folded: boolean
  /** The row's chat id when focus enters a listed older row (or its menu), null when it leaves. */
  onOlderFocus: (chatId: string | null) => void
  notes: ReadonlyMap<string, string>
  lineageChildrenByParentIdentity: ReadonlyMap<string, Worktree[]>
  onStep: (chatId: string, steps: number) => void
  onOpen: () => void
}

/** Every rebuild of the list makes new views and notes: equal ones by value, the rest by identity. */
function sameChatRowProps(prev: BotSidebarChatProps, next: BotSidebarChatProps): boolean {
  return (
    shallow({ ...prev, view: null, notes: null }, { ...next, view: null, notes: null }) &&
    shallow(prev.notes, next.notes) &&
    reuseEqualJson(prev.view, next.view) === prev.view
  )
}

// Memoized, so a fold or status change re-renders only the rows it changed.
export const BotSidebarChat = memo(function BotSidebarChat({
  bot,
  view,
  folded,
  onOlderFocus,
  notes,
  lineageChildrenByParentIdentity,
  onStep,
  onOpen
}: BotSidebarChatProps): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const t = useTranslate()
  const { chat, foldable, open, lines, paging, steps } = view
  const listening = useListening((s) =>
    s.active?.id === chat.chatId && s.active.bot.hostId === bot.hostId && s.active.bot.id === bot.id
      ? s.active
      : null
  )
  const unheard = useListening((s) => (bot.hostId === 'local' ? s.threads[chat.chatId]?.unread : 0))
  const showBody = useSidebarFoldPresence(open)
  const pinned = useAppStore((s) => isBotChatPinned(s.pinnedBotChatIds, chat))
  const { active, toggle, highlight } = useBotChatPress(bot, chat.chatId)
  const serverTitle =
    chat.origin === 'home'
      ? t('bots.chats.home', 'Home Chat')
      : formatPlainTextPreview(chat.title) || t('bots.chats.untitled', 'New chat')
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
  const label = useBotChatLabel(chat, title)
  const trailing = trailingText(t, view.trailing, intlLocale)
  const { chatFacts } = useChatTaskRuns(bot, chat)
  const failure = chatSessionFailure(chatFacts)
  const failureText = failure && chat.live === 'idle' ? chatTaskRunText(t, failure) : null
  const stop = chatFacts?.usageLimit ? { ...chatFacts.usageLimit, agent: chatFacts.agent } : null
  // A press only switches to the chat; only the chevron shows or hides its workers. Pressed while
  // its chat is already in front, it flashes that chat's pane so the press visibly lands.
  const pressRow = (event: { detail: number; repeat?: boolean }): void => {
    if (renaming || event.detail > 1 || event.repeat) {
      return
    }
    if (active) {
      highlight()
    }
    if (chat.origin === 'home') {
      void openBotHomeTab(bot)
    } else if (chat.formerHomeAt !== undefined) {
      openWorkspaceChatRow(bot, chat)
    } else {
      openBotSession(bot, chat.chatId)
    }
  }

  return (
    <div
      className="flex flex-col"
      data-bot-sidebar-ordinary-chat={chat.origin === 'home' ? undefined : ''}
      data-bot-sidebar-older-chat={folded ? '' : undefined}
      onFocus={folded ? () => onOlderFocus(chat.chatId) : undefined}
      onBlur={folded ? () => onOlderFocus(null) : undefined}
    >
      <BotChatContextMenu
        bot={bot}
        chat={chat}
        onOpen={() => pressRow({ detail: 1 })}
        onRename={requestRename}
      >
        {/* Its label names the slot's kind and state; pr-0.5 puts the chevron on the bot chevron's edge. */}
        <div
          role="button"
          data-bot-sidebar-chat={chat.chatId}
          data-bot-fold-key={`chat:${bot.hostId}:${bot.id}:${chat.chatId}`}
          data-home-chat-tasks={chat.origin === 'home' ? '' : undefined}
          data-sidebar-interactive-row=""
          data-sidebar-active-row={active ? 'true' : undefined}
          aria-label={[label, failureText, trailing].filter(Boolean).join(' · ')}
          // The chat whose tab is in front reads as the current row, as the open workspace's does.
          aria-current={active ? 'true' : undefined}
          tabIndex={0}
          aria-expanded={foldable ? open : undefined}
          aria-keyshortcuts={botChatHasMenu(chat) ? 'Shift+F10' : undefined}
          className={cn(
            'group/bot-chat @container/bot-chat flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md pr-0.5 pl-1 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            active ? 'font-semibold text-sidebar-foreground' : 'text-muted-foreground'
          )}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('input')) {
              return
            }
            pressRow(event)
          }}
          onKeyDown={(event) => {
            if (event.target instanceof Element && event.target.closest('input')) {
              return
            }
            if (botChatHasMenu(chat) && openBotRowMenuFromKeyboard(event)) {
              return
            }
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              pressRow(event)
            }
          }}
        >
          {listening ? (
            <ListeningStatus session={listening} />
          ) : (
            <BotChatStatusSlot chat={chat} active={active} stop={stop} failure={failureText} />
          )}
          <WorktreeTitleInlineRename
            displayName={title}
            disabled={!canRename}
            showUnreadEmphasis={chat.unread || !!unheard || active}
            className={cn('text-xs leading-6', active && 'text-sidebar-foreground')}
            editingClassName="flex-1"
            titleWrapper={(titleEl) => <span className="min-w-0 flex-1 truncate">{titleEl}</span>}
            titleTabIndex={null}
            onEditingChange={setRenaming}
            onRename={handleRename}
            beginEditing={beginRename}
            onBeginEditingConsumed={consumeBeginRename}
          />
          {unheard ? (
            <span className="size-1.5 shrink-0 rounded-full bg-current" title={String(unheard)} />
          ) : null}
          {pinned ? <SidebarPinnedIndicator /> : null}
          <BotChatRowEnd
            text={
              view.trailing?.kind === 'tasks' ? (
                <BotChatTaskSummary counts={view.trailing.counts} />
              ) : (
                trailing
              )
            }
            active={active && !renaming}
            fold={
              foldable
                ? {
                    open,
                    name: title,
                    onToggle: () =>
                      toggle(
                        useAppStore.getState().botChatFold(bot.hostId, bot.id, chat.chatId) ===
                          'open'
                      )
                  }
                : null
            }
            menu={
              botChatHasMenu(chat) ? (
                <BotChatMoreButton
                  bot={bot}
                  chat={chat}
                  onOpen={() => pressRow({ detail: 1 })}
                  onRename={requestRename}
                />
              ) : null
            }
            className="max-w-[60%]"
          />
        </div>
      </BotChatContextMenu>
      {foldable || showBody ? (
        <SidebarFoldBody open={open}>
          {showBody ? (
            <div className="flex flex-col gap-1 pt-1">
              <BotSidebarChatBody
                bot={bot}
                chat={chat}
                tasks={view.tasks}
                onOpenChat={() => pressRow({ detail: 1 })}
                sidebar={{ lineageChildrenByParentIdentity, notes, onOpen }}
              />
              {lines.length > 0 || view.workers.length > 0 ? (
                // The title starts at 4 + 12 + 6px. Each worker dot starts 12px into its row.
                <div className="ml-2.5 flex flex-col gap-0.5">
                  {lines.length > 0 ? (
                    <AttachedWorktreeCards
                      roots={lines}
                      lineageChildrenByParentIdentity={lineageChildrenByParentIdentity}
                      compactLine
                      lineOwnerHostId={bot.hostId}
                      lineNotes={notes}
                      onOpen={onOpen}
                    />
                  ) : null}
                  <BotSidebarWorkerRows bot={bot} workers={view.workers} onOpen={onOpen} />
                  <BotChatPaging
                    more={
                      paging
                        ? [
                            {
                              label: botSidebarWorkerPagingLabel(t, paging),
                              onClick: () => onStep(chat.chatId, steps + 1)
                            }
                          ]
                        : []
                    }
                    onFewer={steps > 0 ? () => onStep(chat.chatId, 0) : null}
                    className="pr-2 pb-1 pl-3"
                  />
                </div>
              ) : null}
            </div>
          ) : null}
        </SidebarFoldBody>
      ) : null}
    </div>
  )
}, sameChatRowProps)
