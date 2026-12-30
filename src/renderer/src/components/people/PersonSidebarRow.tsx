import { WeightStableLabel } from '@/components/ui/weight-stable-label'
import { useMemo, useRef, useState } from 'react'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent } from '@/components/ui/context-menu'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import {
  SIDEBAR_ROW_PICTURE_CLASS_NAME,
  SIDEBAR_ROW_PICTURE_COLUMN_CLASS_NAME
} from '@/components/sidebar/sidebar-row-picture'
import { WORKTREE_CARD_SURFACE_CLASS_NAME } from '@/components/sidebar/workspace-card/surface/worktree-card-surface'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { QuietActivityDot } from '@/attention/unread/QuietActivityDot'
import { MutedIndicator } from '@/components/sidebar/MutedIndicator'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { SidebarPinnedIndicator } from '@/components/sidebar/SidebarPinnedIndicator'
import { isContactPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { SidebarRowName } from '../sidebar/SidebarRowName'
import type { AccountId } from '../../../../shared/conversations/people'
import { formatPlainTextPreview } from '../../../../shared/text/markdown-preview'
import { formatSingleLineSidebarPreview } from '../bots/BotRowActivityLine'
import { BotSidebarRowPicture } from '../bots/BotSidebarRow'
import {
  ConversationExpandChevron,
  ConversationSidebarSubtree,
  ConversationStatusSummaryBadges
} from '../conversations/ConversationSidebarTree'
import { attachmentPreviewText } from '../conversations/attachment-preview-text'
import { useConversationSidebarTree } from '../conversations/use-conversation-sidebar-tree'
import { preloadContactChatPage } from '../conversations/conversation-page-preload'
import { getChatClientStore } from './chat-client-store'
import { OnlinePresenceDot, PersonAvatar } from './PersonAvatar'
import { contactDisplayName, type ContactView } from './people-view-model'
import { useConversationMute } from './use-conversation-mute'
import { presenceLine } from './presence-line'

function normalizePreviewText(raw: string): string {
  return formatPlainTextPreview(raw)
}

export function PersonSidebarRow({
  contact,
  accountId = null,
  now,
  isActive = false,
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
  const { muted, mark } = useConversationMute(contact.conversation ?? null)
  const hasUnread = mark.count > 0
  const previewBody = contact.lastMessage?.attachments
    ? attachmentPreviewText(contact.lastMessage.attachments, t)
    : normalizePreviewText(contact.lastMessage?.text ?? '')
  const previewLine = previewBody
    ? contact.lastMessage?.sender === 'me'
      ? t('people.chat.youPreview', 'You: {{text}}', { text: previewBody })
      : previewBody
    : null
  const presence = presenceLine(contact.presence, now, locale, t)
  // Online shows an inline green dot beside the name; offline leaves the row quiet and keeps last-seen in hover/sr text.
  const online = contact.presence.kind === 'online'
  const fallbackText = presence && !presence.online ? presence.text : contact.handle
  const preview = previewLine ?? formatSingleLineSidebarPreview(fallbackText, displayName)
  const hoverTitle = [displayName, hasDistinctRemark ? contact.name : null, presence?.text, preview]
    .filter(Boolean)
    .join(' · ')
  const showRowActive = isActive && !tree.hasActiveVisibleChild
  const titleActive = isActive || tree.hasActiveVisibleChild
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
      data-person-presence={contact.presence.kind}
      title={hoverTitle}
      data-person-unread={hasUnread ? String(mark.count) : undefined}
      className={cn(
        WORKTREE_CARD_SURFACE_CLASS_NAME,
        SIDEBAR_ROW_PICTURE_COLUMN_CLASS_NAME,
        'group/bot-row @container/bot-row flex h-9 min-h-[36px] cursor-pointer items-center pr-[9px] py-0.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-worktree-sidebar-ring'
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
      {/* Avatars stay full-color and unadorned whether online or offline. */}
      <BotSidebarRowPicture
        picture={
          <PersonAvatar
            face={contact.face}
            name={contact.name}
            moving={pointerOn && !menuOpen}
            className={cn(SIDEBAR_ROW_PICTURE_CLASS_NAME, 'text-xs')}
          />
        }
        unreadCount={mark.count}
      />
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px] leading-5">
          {/* The presence dot follows the name, so the name keeps the room its boldest weight takes. */}
          <WeightStableLabel weight={700} text={displayName} className="min-w-0 whitespace-nowrap">
            <SidebarRowName
              // The row's own hover text opens with the name.
              withTooltip={false}
              className={
                hasUnread
                  ? 'font-bold text-foreground'
                  : titleActive
                    ? 'font-semibold text-sidebar-foreground'
                    : 'font-normal text-foreground'
              }
            >
              {displayName}
              {/* Offline presence stays quiet visually while still announced to screen readers. */}
              {presence && !online ? <span className="sr-only">, {presence.text}</span> : null}
            </SidebarRowName>
          </WeightStableLabel>
          <OnlinePresenceDot online={online} tooltip />
        </span>
        {muted ? <MutedIndicator /> : null}
        {pinned ? <SidebarPinnedIndicator /> : null}
        {mark.dot ? <QuietActivityDot /> : null}
        {tree.hasChildren ? <ConversationStatusSummaryBadges counts={tree.counts} /> : null}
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
