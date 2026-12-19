import React, { useRef } from 'react'
import { Ellipsis, Pin } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { BotChatMenuItems } from './BotChatMenuItems'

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
  pinned,
  inActionGroup = false
}: {
  chat: BotChatTreeChat
  pinned: boolean
  /** When true, visibility and layout collapse are controlled by the surrounding hover-action cluster. */
  inActionGroup?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const toggle = useAppStore((s) => s.togglePinnedBotChat)
  // An archived chat offers Restore in its place (`BotChatRestoreButton`).
  if (
    chat.origin === 'home' ||
    chat.run ||
    chat.closed ||
    chat.formerHomeAt !== undefined ||
    chat.archivedAt !== undefined
  ) {
    return null
  }
  const label = pinned ? t('sidebar.pin.unpin', 'Unpin') : t('sidebar.pin.pin', 'Pin')
  const button = (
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
  )
  if (inActionGroup) {
    return button
  }
  return (
    <span
      className={cn(
        'relative inline-flex shrink-0',
        !pinned &&
          'pointer-events-none opacity-0 group-hover/bot-chat:pointer-events-auto group-hover/bot-chat:opacity-100 group-focus-within/bot-chat:pointer-events-auto group-focus-within/bot-chat:opacity-100'
      )}
    >
      {button}
    </span>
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
  className,
  inActionGroup = false
}: {
  bot: Bot
  chat: BotChatTreeChat
  workspaceId?: string
  onOpen: () => void
  onRename?: () => void
  className?: string
  /** When true, visibility and layout collapse are controlled by the surrounding hover-action cluster. */
  inActionGroup?: boolean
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
          !inActionGroup &&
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
