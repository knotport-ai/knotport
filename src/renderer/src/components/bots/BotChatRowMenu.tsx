// A bot chat row's menu, the same from its ⋯ and a right-click, in the Chats tab and the sidebar:
// Open, New Home Chat (on the live Home), Rename chat, then Delete chat (stopping it when it runs),
// off with the reason while it can't go.
import React, { useRef } from 'react'
import { ArrowUpRight, Ellipsis, Home, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  useDeleteKnotportChat,
  useKnotportChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/knotport-chat-delete'
import { useKnotportChatRenameHostReason } from '@/lib/agent-session/naming/knotport-chat-rename'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useAppStore } from '@/store'
import { isBotChatPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { Bot } from '../../../../shared/bot-types'
import {
  botChatOffersDelete,
  botChatOffersRename,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { useBotNewChatLaunch } from './use-bot-new-chat-launch'

type MenuKind = 'dropdown' | 'context'

export function openBotRowMenuFromKeyboard(event: React.KeyboardEvent<HTMLElement>): boolean {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) {
    return false
  }
  event.preventDefault()
  event.stopPropagation()
  const row = event.currentTarget
  const { left, bottom } = row.getBoundingClientRect()
  row.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: left,
      clientY: bottom
    })
  )
  return true
}

/** A direct version of the same local Pin command used by the row menu. */
export function BotChatPinButton({
  chat,
  pinned
}: {
  chat: BotChatTreeChat
  pinned: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const toggle = useAppStore((s) => s.togglePinnedBotChat)
  if (chat.origin === 'home' || chat.run || chat.closed || chat.formerHomeAt !== undefined) {
    return null
  }
  const label = pinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0',
        !pinned &&
          'pointer-events-none opacity-0 group-hover/bot-chat:pointer-events-auto group-hover/bot-chat:opacity-100 group-focus-within/bot-chat:pointer-events-auto group-focus-within/bot-chat:opacity-100'
      )}
    >
      <Button
        type="button"
        variant="ghost-on-accent"
        size="icon-xs"
        aria-label={label}
        aria-pressed={pinned}
        title={label}
        data-sidebar-pinned={pinned ? '' : undefined}
        onClick={(event) => {
          event.stopPropagation()
          toggle(chat.chatId, chat.liveSessionId ? [chat.liveSessionId] : undefined)
        }}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Pin aria-hidden="true" className={cn('size-3.5', pinned && 'fill-current')} />
      </Button>
    </span>
  )
}

function BotChatMenuItems({
  bot,
  chat,
  kind,
  workspaceId,
  onOpen,
  onRename
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: MenuKind
  workspaceId?: string
  onOpen: () => void
  onRename?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const deleteChat = useDeleteKnotportChat()
  const deleteHostReason = useKnotportChatDeleteHostReason(bot.hostId)
  const renameHostReason = useKnotportChatRenameHostReason(bot.hostId)
  const offline = useBotHostOffline(bot.hostId)
  const isSharedBot = useSharedBotHostOf(bot.hostId) !== null
  const { newHomeChat } = useBotNewChatLaunch(bot, workspaceId)
  const isPinned = useAppStore((s) => isBotChatPinned(s.pinnedBotChatIds, chat))
  const togglePinnedBotChat = useAppStore((s) => s.togglePinnedBotChat)
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const renameLabel = t('bots.chats.rename', 'Rename chat')
  const deleteLabel = t('bots.chats.delete', 'Delete chat')
  const showNewHomeChat =
    !isSharedBot && chat.origin === 'home' && !chat.closed && chat.homeOf === undefined
  const showPin = chat.origin !== 'home'
  const showRename = Boolean(onRename) && !isSharedBot && botChatOffersRename(chat)
  return (
    <>
      <Item onSelect={onOpen}>
        <ArrowUpRight className="size-3.5" />
        {t('bots.chats.open', 'Open')}
      </Item>
      {showNewHomeChat ? (
        <Item disabled={offline} onSelect={() => void newHomeChat()}>
          <Home className="size-3.5" />
          <span className="min-w-0 flex-1 truncate">
            {t('bots.newHomeChat.action', 'New Home Chat')}
          </span>
          <span className="shrink-0 font-normal text-muted-foreground">
            {t('bots.newHomeChat.hint', 'starts fresh')}
          </span>
        </Item>
      ) : null}
      {showPin ? (
        <Item
          onSelect={() =>
            togglePinnedBotChat(chat.chatId, chat.liveSessionId ? [chat.liveSessionId] : undefined)
          }
        >
          {isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {isPinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')}
        </Item>
      ) : null}
      {showRename && onRename ? (
        <ActionItem
          label={renameLabel}
          reason={renameHostReason}
          kind={kind}
          icon={<Pencil className="size-3.5" />}
          onAction={onRename}
        />
      ) : null}
      {botChatOffersDelete(chat) ? (
        <>
          <Separator />
          <ActionItem
            label={deleteLabel}
            reason={deleteHostReason}
            kind={kind}
            variant="destructive"
            icon={<Trash2 className="size-3.5" />}
            onAction={() => void deleteChat({ hostId: bot.hostId, sessionId: chat.chatId })}
          />
        </>
      ) : null}
    </>
  )
}

function ActionItem({
  label,
  reason,
  kind,
  variant = 'default',
  icon,
  onAction
}: {
  label: string
  reason: string | null
  kind: MenuKind
  variant?: 'default' | 'destructive'
  icon: React.ReactNode
  onAction: () => void
}): React.JSX.Element {
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side={kind === 'context' ? 'right' : 'left'}
      render={(blocked) => (
        <Item variant={variant} {...blocked} onSelect={reason ? undefined : onAction}>
          {icon}
          {label}
        </Item>
      )}
    />
  )
}

/** Whether the row offers the menu: a terminal-only run has no chat to delete. */
export function botChatHasMenu(chat: BotChatTreeChat): boolean {
  return !chat.run
}

/** Right-click on the row opens the menu. */
export function BotChatContextMenu({
  bot,
  chat,
  workspaceId,
  onOpen,
  onRename,
  children
}: {
  bot: Bot
  chat: BotChatTreeChat
  workspaceId?: string
  onOpen: () => void
  onRename?: () => void
  children: React.ReactElement
}): React.JSX.Element {
  const skipFocusRestoreRef = useRef(false)
  if (!botChatHasMenu(chat)) {
    return children
  }
  const handleRename = onRename
    ? () => {
        skipFocusRestoreRef.current = true
        onRename()
      }
    : undefined
  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (open) {
          skipFocusRestoreRef.current = false
        }
      }}
    >
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        density="sidebar"
        className="max-w-64"
        onCloseAutoFocus={(event) => {
          if (!skipFocusRestoreRef.current) {
            return
          }
          skipFocusRestoreRef.current = false
          // Keep focus in the inline rename input instead of restoring it to the row.
          event.preventDefault()
        }}
      >
        <BotChatMenuItems
          bot={bot}
          chat={chat}
          kind="context"
          workspaceId={workspaceId}
          onOpen={onOpen}
          onRename={handleRename}
        />
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The row's ⋯, shown on hover, focus or while open; rows using it carry `group/bot-chat`. */
export function BotChatMoreButton({
  bot,
  chat,
  workspaceId,
  onOpen,
  onRename,
  className
}: {
  bot: Bot
  chat: BotChatTreeChat
  workspaceId?: string
  onOpen: () => void
  onRename?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const skipFocusRestoreRef = useRef(false)
  if (!botChatHasMenu(chat)) {
    return null
  }
  const handleRename = onRename
    ? () => {
        skipFocusRestoreRef.current = true
        onRename()
      }
    : undefined
  return (
    <DropdownMenu
      modal={false}
      onOpenChange={(open) => {
        if (open) {
          skipFocusRestoreRef.current = false
        }
      }}
    >
      {/* Shown on hover, focus or while open. */}
      <span
        data-chat-menu=""
        className={cn(
          'opacity-0 group-hover/bot-chat:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
          className
        )}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost-on-accent"
            size="icon-xs"
            aria-label={t('bots.chats.actions', 'Chat actions')}
            // Positioned, so it sits over a row's own full-size button.
            className="relative"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </span>
      {/* React bubbles portal events to the row, which would open the chat on a menu pick. */}
      <DropdownMenuContent
        density="sidebar"
        align="end"
        className="max-w-64"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onCloseAutoFocus={(event) => {
          if (!skipFocusRestoreRef.current) {
            return
          }
          skipFocusRestoreRef.current = false
          // Keep focus in the inline rename input instead of restoring it to the ⋯ trigger.
          event.preventDefault()
        }}
      >
        <BotChatMenuItems
          bot={bot}
          chat={chat}
          kind="dropdown"
          workspaceId={workspaceId}
          onOpen={onOpen}
          onRename={handleRename}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
