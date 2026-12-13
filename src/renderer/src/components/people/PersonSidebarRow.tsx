import { useMemo, useRef, useState } from 'react'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { WORKTREE_CARD_SURFACE_CLASS_NAME } from '@/components/sidebar/workspace-card/surface/worktree-card-surface'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { SidebarPinnedIndicator } from '@/components/sidebar/SidebarPinnedIndicator'
import { isContactPinned } from '@/components/sidebar/sidebar-pin-sorting'
import type { AccountId } from '../../../../shared/conversations/people'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { formatSingleLineSidebarPreview } from '../bots/BotRowActivityLine'
import {
  ConversationExpandChevron,
  ConversationSidebarSubtree,
  ConversationStatusSummaryBadges
} from '../conversations/ConversationSidebarTree'
import { useConversationSidebarTree } from '../conversations/use-conversation-sidebar-tree'
import { preloadContactChatPage } from '../conversations/conversation-page-preload'
import { getChatClientStore } from './chat-client-store'
import { PersonAvatar, PRESENCE_MARK_CUTOUT, PresenceMark } from './PersonAvatar'
import { contactDisplayName, type ContactView } from './people-view-model'
import { presenceLine } from './presence-line'

function normalizePreviewText(raw: string): string {
  return formatPlainTextPreview(raw)
}

export function PersonSidebarRow({
  contact,
  accountId = null,
  now,
  isActive = false,
  unreadCount = 0,
  onOpen,
  menuItems,
  detailsOpen = false,
  onDetailsOpenChange,
  detailsContent
}: {
  contact: ContactView
  accountId?: AccountId | null
  now: number
  isActive?: boolean
  unreadCount?: number
  onOpen: () => void
  menuItems?: React.ReactNode
  detailsOpen?: boolean
  onDetailsOpenChange?: (open: boolean) => void
  detailsContent?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [pointerOn, setPointerOn] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const restoreFocus = useRef(false)
  const rowRef = useRef<HTMLDivElement>(null)
  const origin = useMemo(
    () =>
      accountId
        ? {
            kind: 'people' as const,
            accountId,
            originId: contact.id
          }
        : null,
    [accountId, contact.id]
  )
  const tree = useConversationSidebarTree({
    origin,
    isConversationActive: isActive
  })

  const displayName = contactDisplayName(contact)
  const pinned = useAppStore((s) => isContactPinned(s.pinnedContactIds, contact.id))
  const hasDistinctRemark = Boolean(contact.remark && contact.remark.trim() !== contact.name.trim())
  const unread = unreadCount || (contact.unreadCount ?? 0)
  const hasUnread = unread > 0
  const previewBody = contact.lastMessage ? normalizePreviewText(contact.lastMessage.text) : ''
  const previewLine = previewBody
    ? contact.lastMessage?.sender === 'me'
      ? t('people.chat.youPreview', 'You: {{text}}', { text: previewBody })
      : previewBody
    : null
  const presence = presenceLine(contact.presence, now, locale, t)
  // Online shows the green corner dot alone—never "Online" text; offline shows relative presence or handle.
  const fallbackText = presence && !presence.online ? presence.text : contact.handle
  const preview = previewLine ?? formatSingleLineSidebarPreview(fallbackText, displayName)
  const hoverTitle = [displayName, hasDistinctRemark ? contact.name : null, presence?.text, preview]
    .filter(Boolean)
    .join(' · ')
  const showRowActive = isActive && !tree.hasActiveVisibleChild
  const titleActive = isActive || tree.hasActiveVisibleChild
  const unreadLabel =
    unread === 1
      ? t('people.chat.unreadOne', '1 unread message')
      : t('people.chat.unreadMany', '{{count}} unread messages', { count: unread })

  const openMenuAt = (row: HTMLElement, x: number, y: number): void => {
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: x,
        clientY: y
      })
    )
  }

  const rowButton = (
    <div
      ref={rowRef}
      role="button"
      tabIndex={0}
      aria-current={showRowActive ? 'page' : undefined}
      aria-expanded={tree.hasChildren ? tree.expanded : undefined}
      aria-keyshortcuts={menuItems ? 'Shift+F10' : undefined}
      data-current={showRowActive ? 'true' : undefined}
      data-worktree-card-surface="true"
      data-sidebar-interactive-row=""
      data-sidebar-active-row={showRowActive ? 'true' : undefined}
      data-person-row={contact.id}
      title={hoverTitle}
      data-person-unread={hasUnread ? String(unread) : undefined}
      className={cn(
        WORKTREE_CARD_SURFACE_CLASS_NAME,
        'group/bot-row @container/bot-row flex h-8 min-h-[32px] w-full cursor-pointer items-center gap-2 px-2 py-0.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-worktree-sidebar-ring'
      )}
      onFocus={() => {
        preloadContactChatPage()
        getChatClientStore().prefetchPeer(contact.id)
      }}
      onClick={(event) => {
        if (event.ctrlKey) {
          if (!menuOpen && menuItems) {
            openMenuAt(event.currentTarget, event.clientX, event.clientY)
          }
          return
        }
        onOpen()
      }}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('button')) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen()
          return
        }
        if (
          !menuItems ||
          (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10'))
        ) {
          return
        }
        event.preventDefault()
        if (!event.repeat) {
          const { left, bottom } = event.currentTarget.getBoundingClientRect()
          openMenuAt(event.currentTarget, left, bottom)
        }
      }}
      onPointerEnter={() => {
        setPointerOn(true)
        preloadContactChatPage()
        getChatClientStore().prefetchPeer(contact.id)
      }}
      onPointerLeave={() => setPointerOn(false)}
    >
      <span className="relative shrink-0">
        <span
          className="flex"
          style={contact.presence.kind === 'online' ? PRESENCE_MARK_CUTOUT : undefined}
        >
          <PersonAvatar
            face={contact.face}
            name={contact.name}
            moving={pointerOn && !menuOpen}
            className="size-[22px] rounded-[6px] text-xs"
          />
        </span>
        <PresenceMark presence={contact.presence} />
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-[13px] leading-5',
            titleActive
              ? 'font-semibold text-sidebar-foreground'
              : hasUnread
                ? 'font-medium text-foreground'
                : 'font-normal text-foreground/85'
          )}
        >
          {displayName}
        </span>
        {pinned ? <SidebarPinnedIndicator /> : null}
        {tree.hasChildren ? <ConversationStatusSummaryBadges counts={tree.counts} /> : null}
        {hasUnread ? (
          <span
            aria-label={unreadLabel}
            data-person-unread-pill=""
            className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-primary/15 px-1.5 text-2xs font-semibold tabular-nums text-primary"
          >
            {unread}
          </span>
        ) : null}
        {showRowActive ? (
          <SidebarActiveDot className={!tree.hasChildren ? 'mr-0.5' : undefined} />
        ) : null}
        {tree.hasChildren ? (
          <ConversationExpandChevron
            expanded={tree.expanded}
            labelName={displayName}
            onToggle={tree.toggleExpanded}
          />
        ) : null}
      </span>
    </div>
  )

  const menuWrappedRow = (
    <ContextMenu onOpenChange={setMenuOpen}>
      <ContextMenuTrigger asChild disabled={!menuItems}>
        {detailsContent ? <PopoverAnchor asChild>{rowButton}</PopoverAnchor> : rowButton}
      </ContextMenuTrigger>
      {menuItems ? (
        <ContextMenuContent
          aria-label={displayName}
          density="compact"
          className="w-48"
          onEscapeKeyDown={() => {
            restoreFocus.current = true
          }}
          onCloseAutoFocus={(event) => {
            if (detailsOpen) {
              event.preventDefault()
              return
            }
            if (restoreFocus.current) {
              restoreFocus.current = false
              event.preventDefault()
              rowRef.current?.focus()
            }
          }}
        >
          {menuItems}
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  )

  const subtree =
    tree.expanded && origin ? (
      <ConversationSidebarSubtree
        items={tree.items}
        onSelectAssociatedTab={(tab) => {
          useAppStore.getState().selectConversationAssociatedTab(origin, tab.id)
        }}
        onSelectThread={(thread) => {
          useAppStore.getState().selectConversationThread(origin, thread.id)
        }}
        onRenameThread={(thread, nextTitle) => {
          useAppStore.getState().renameConversationThread(tree.originKey, thread.id, nextTitle)
        }}
        onDeleteThread={(thread) => {
          useAppStore.getState().deleteConversationThread(tree.originKey, thread.id)
        }}
        onOpenConversation={onOpen}
      />
    ) : null

  if (!detailsContent) {
    return (
      <div className="flex flex-col">
        {menuWrappedRow}
        {subtree}
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <Popover open={detailsOpen} onOpenChange={onDetailsOpenChange}>
        {menuWrappedRow}
        <PopoverContent
          tone="activity"
          side="right"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          wheelScroll
          aria-label={t('people.details.popoverLabel', 'Contact details for {{name}}', {
            name: displayName
          })}
          className="w-[332px] max-w-[calc(100vw-24px)]"
        >
          {detailsOpen ? detailsContent : null}
        </PopoverContent>
      </Popover>
      {subtree}
    </div>
  )
}
