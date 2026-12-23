import { useRef, useState } from 'react'
import { MessagesSquare, Pencil, Trash2 } from 'lucide-react'
import { SidebarActiveDot } from '@/components/sidebar/SidebarActiveDot'
import { WorktreeTitleInlineRename } from '@/components/sidebar/workspace-card/identity/WorktreeTitleInlineRename'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  stripMarkdownForPlainText,
  type ConversationThread
} from '@/store/slices/ui/conversation-threads'
import { SidebarRowName } from '../sidebar/SidebarRowName'
import { DeleteThreadConfirmDialog } from './message-actions/ConversationThreadDialogs'

/** Sidebar child row for a conversation thread with inline Rename and confirmed Delete actions. */
export function ThreadSidebarChildRow({
  thread,
  active,
  onSelect,
  onRename,
  onDelete
}: {
  thread: ConversationThread
  active: boolean
  onSelect: () => void
  onRename?: (nextTitle: string) => void
  onDelete?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [beginRename, setBeginRename] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const skipFocusRestoreRef = useRef(false)
  const displayTitle =
    stripMarkdownForPlainText(thread.title).replace(/\s+/g, ' ').trim() || thread.title

  const row = (
    <div
      role="button"
      tabIndex={0}
      data-conversation-sidebar-child={`thread:${thread.id}`}
      data-conversation-thread-row={thread.id}
      data-child-status="idle"
      data-sidebar-interactive-row=""
      data-sidebar-active-row={active ? 'true' : undefined}
      aria-current={active ? 'true' : undefined}
      onClick={(event) => {
        if (event.detail > 1) {
          return
        }
        onSelect()
      }}
      onKeyDown={(event) => {
        if (event.target instanceof Element && event.target.closest('input')) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onSelect()
        }
      }}
      className={cn(
        'flex h-5.5 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left text-xs leading-4 outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
        active && 'font-semibold text-sidebar-foreground'
      )}
    >
      <MessagesSquare
        className={cn(
          'size-3 shrink-0',
          active ? 'stroke-[2.1] text-sidebar-foreground' : 'text-muted-foreground/80'
        )}
        aria-hidden
      />
      {onRename ? (
        <WorktreeTitleInlineRename
          displayName={displayTitle}
          showUnreadEmphasis={active}
          className={cn('text-xs leading-5', active && 'text-sidebar-foreground')}
          editingClassName="flex-1"
          titleWrapper={(titleEl) => <span className="min-w-0 flex-1 truncate">{titleEl}</span>}
          titleTabIndex={null}
          onEditingChange={setRenaming}
          onRename={(nextName) => {
            onRename(nextName)
          }}
          beginEditing={beginRename}
          onBeginEditingConsumed={() => setBeginRename(false)}
        />
      ) : (
        <SidebarRowName
          className={cn(
            'min-w-0 flex-1 truncate',
            active ? 'font-semibold text-sidebar-foreground' : 'text-muted-foreground'
          )}
        >
          {displayTitle}
        </SidebarRowName>
      )}
      {active && !renaming ? <SidebarActiveDot /> : null}
    </div>
  )

  if (!onRename && !onDelete) {
    return row
  }

  return (
    <>
      <ContextMenu
        onOpenChange={(open) => {
          if (open) {
            skipFocusRestoreRef.current = false
          }
        }}
      >
        <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
        <ContextMenuContent
          density="compact"
          className="w-44"
          onCloseAutoFocus={(event) => {
            if (!skipFocusRestoreRef.current) {
              return
            }
            skipFocusRestoreRef.current = false
            event.preventDefault()
          }}
        >
          {onRename ? (
            <ContextMenuItem
              onSelect={() => {
                skipFocusRestoreRef.current = true
                setBeginRename(true)
              }}
            >
              <Pencil className="size-3.5" />
              {t('bots.groups.renameThreadMenu', 'Rename thread')}
            </ContextMenuItem>
          ) : null}
          {onRename && onDelete ? <ContextMenuSeparator /> : null}
          {onDelete ? (
            <ContextMenuItem
              variant="destructive"
              onSelect={() => {
                setConfirmDelete(true)
              }}
            >
              <Trash2 className="size-3.5" />
              {t('bots.groups.deleteThreadMenu', 'Delete thread')}
            </ContextMenuItem>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
      {onDelete ? (
        <DeleteThreadConfirmDialog
          open={confirmDelete}
          threadTitle={thread.title}
          onOpenChange={setConfirmDelete}
          onConfirm={onDelete}
        />
      ) : null}
    </>
  )
}
