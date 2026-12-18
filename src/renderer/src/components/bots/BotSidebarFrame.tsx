import React from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { selectDrawsNewWorktreeCards } from '@/store/appearance/worktree-card-style'
import { ROOT_PROJECT_GROUP_HEADER_BUCKET } from '@/components/sidebar/worktree-list/drag/project-group-header-drop'
import { SIDEBAR_ROW_PICTURE_UNITS } from '@/components/sidebar/sidebar-row-picture'

// The bot row's status lane and gap, so a line's status glyph lands under the bot's avatar.
export const BOT_WORKSPACE_LINE_INDENT = 19
// The new card style's wider lane; the line itself is always a Compact card.
const BOT_WORKSPACE_LINE_INDENT_NEW_CARD = 27
// Bot row padding, avatar and gap, plus its border. The row margin equals the chat's leading padding.
const BOT_CHAT_TREE_INDENT = `calc(var(--spacing) * (1.25 + ${SIDEBAR_ROW_PICTURE_UNITS} + 2) + 1px)`

/** The Bots section's reorder, which measures each entry, workspaces included, by these attributes. */
export type BotSidebarEntryDrag = {
  index: number
  dragging: boolean
  /** Some bot is dragging, so rows slide to their drop offsets. */
  settling: boolean
  /** How far this row slides to open the drop gap. */
  offset: number
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
}

/** What an unfolded bot or group lists under its header. */
export function BotSidebarChildRows({
  dimmed = false,
  alignChatTree = false,
  children
}: {
  dimmed?: boolean
  alignChatTree?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const newCardStyle = useAppStore(selectDrawsNewWorktreeCards)
  const marginLeft = newCardStyle ? BOT_WORKSPACE_LINE_INDENT_NEW_CARD : BOT_WORKSPACE_LINE_INDENT
  return (
    <div
      className={cn(
        // Nested workspace rows' spacing, so a selected row's highlight clears its neighbours.
        'flex flex-col gap-1 transition-opacity duration-200',
        dimmed && 'opacity-60'
      )}
      style={alignChatTree ? { marginInlineStart: BOT_CHAT_TREE_INDENT } : { marginLeft }}
    >
      {children}
    </div>
  )
}

/** One entry of the Bots or Groups section's reorder; the drag measures this frame. */
export function BotSidebarDragFrame({
  id,
  drag,
  children
}: {
  id: string
  drag: BotSidebarEntryDrag | undefined
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex flex-col',
        // The floating copy is the affordance, as for a dragged workspace row.
        drag?.dragging && 'pointer-events-none opacity-0'
      )}
      data-bot-sidebar-entry={id}
      data-project-group-header-id={drag ? id : undefined}
      data-project-group-header-index={drag?.index}
      data-project-group-header-bucket={drag ? ROOT_PROJECT_GROUP_HEADER_BUCKET : undefined}
      onPointerDown={drag?.onPointerDown}
    >
      {/* Only the content slides, so the drag keeps measuring the frame where it stands. */}
      <div
        className={cn(
          'flex flex-col',
          drag?.settling && 'transition-transform duration-150 ease-out will-change-transform'
        )}
        style={drag?.offset ? { transform: `translateY(${drag.offset}px)` } : undefined}
      >
        {children}
      </div>
    </div>
  )
}
