import { useRef, useState } from 'react'
import * as TabsPrimitive from 'radix-ui/tabs'
import { Columns2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useTranslate } from '@/i18n/use-translate'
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
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useScrollFade } from '@/components/ui/use-scroll-fade'
import { SortableTabCloseButton } from '../terminal-tabs/SortableTabCloseButton'
import { TabColorPickerRow } from '../terminal-tabs/TabColorPickerRow'
import { getTabRootStateClasses } from './drop-indicator'
import { getTabColorAttributes } from './tab-color-style'
import { trackFirstTabCardJoin } from './first-tab-card-join'
import { selectedTabSpan } from './tab-strip-slot-geometry'
import { TAB_CONTAINER_WIDTH_CLASSES, TAB_LABEL_WIDTH_CLASSES } from './tab-width-rules'

export type ChatTabItem = {
  id: string
  name: string
  icon: React.ReactNode
  /** Optional whole-tab fill color (Option B2). */
  color?: string | null
  /** True for conversation-associated agent/tool/thread tabs (supports inline rename). */
  associated?: boolean
  /** True for conversation discussion/topic thread tabs (shows Rename thread / Delete thread). */
  thread?: boolean
  workspaceOpenable?: boolean
  statusBadge?: React.ReactNode
}

export function chatTabId(id: string): string {
  return `chat-tab-${encodeURIComponent(id)}`
}

export function chatTabPanelId(id: string): string {
  return `chat-panel-${encodeURIComponent(id)}`
}

export function ChatTabStrip({
  flush = false,
  label,
  tabs,
  availableTabs,
  selected,
  onSelect,
  onClose,
  onPrefetch,
  onRenameTab,
  onDeleteTab,
  onSplitTab,
  onSetTabColor,
  renderNewTabMenu
}: {
  /** The first tab stands on the card's left edge: the sidebar is open, so no header sits before it. */
  flush?: boolean
  label: string
  tabs: readonly ChatTabItem[]
  availableTabs: readonly ChatTabItem[]
  selected: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onPrefetch?: (id: string) => void
  onRenameTab?: (id: string, nextTitle: string) => void
  onDeleteTab?: (id: string) => void
  onSplitTab?: (id: string) => void
  onSetTabColor?: (id: string, color: string | null) => void
  renderNewTabMenu?: (closeMenu: () => void) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const activatedByMouseDownRef = useRef<string | null>(null)
  const skipFocusRestoreRef = useRef(false)
  const focusedRenameIdRef = useRef<string | null>(null)
  const scrollFade = useScrollFade<HTMLDivElement>({ keepClear: selectedTabSpan })
  const newTabLabel = t('auto.components.tab.bar.TabBar.b1a132357f', 'New tab')

  const beginRename = (id: string, currentName: string): void => {
    if (!onRenameTab) {
      return
    }
    focusedRenameIdRef.current = null
    setRenamingId(id)
    setRenameDraft(currentName)
  }

  const commitRename = (): void => {
    if (renamingId && onRenameTab) {
      const trimmed = renameDraft.trim()
      if (trimmed) {
        onRenameTab(renamingId, trimmed)
      }
    }
    focusedRenameIdRef.current = null
    setRenamingId(null)
  }

  return (
    <TabsPrimitive.Root
      value={selected}
      onValueChange={onSelect}
      activationMode="manual"
      // The empty end always drags the window. Pulled up over the bar's own top padding.
      className="-mt-1 flex min-w-0 flex-1 items-center self-start pr-[min(120px,20%)]"
      ref={trackFirstTabCardJoin}
      data-contact-chat-tab-strip=""
      data-tab-strip-row=""
      data-tab-strip-flush={flush ? '' : undefined}
    >
      <TabsPrimitive.List
        {...scrollFade}
        aria-label={label}
        className={cn(
          'terminal-tab-strip flex h-full min-w-0 items-center gap-tab-strip-gap overflow-x-auto overflow-y-hidden pl-tab-strip-inset',
          tabs.length > 0 && 'pr-tab-strip-shoulder'
        )}
      >
        {tabs.map((tab) => {
          const { id, name, icon, color, associated, thread, statusBadge } = tab
          const active = id === selected
          const isRenaming = renamingId === id
          const tabColorAttrs = getTabColorAttributes(color)
          const tabPill = (
            <div
              role="presentation"
              data-active={active ? 'true' : 'false'}
              data-chat-tab-associated={associated ? 'true' : undefined}
              data-chat-tab-thread={thread ? 'true' : undefined}
              {...tabColorAttrs}
              onMouseDown={(event) => {
                if (isRenaming || event.button !== 0 || event.ctrlKey) {
                  return
                }
                const targetEl = event.target as HTMLElement | null
                if (targetEl?.closest('[role="tab"], [data-tab-close-button], input')) {
                  return
                }
                event.preventDefault()
                onSelect(id)
              }}
              className={cn(
                'relative flex h-pill w-full items-center',
                getTabRootStateClasses(active)
              )}
            >
              {isRenaming ? (
                <div className="flex h-full min-w-0 flex-1 items-center gap-1.5 pl-2 pr-1">
                  {icon}
                  <input
                    ref={(el) => {
                      if (el && focusedRenameIdRef.current !== id) {
                        focusedRenameIdRef.current = id
                        el.focus()
                        el.select()
                      }
                    }}
                    type="text"
                    value={renameDraft}
                    autoFocus
                    data-chat-tab-rename-input=""
                    aria-label={
                      thread
                        ? t('bots.groups.renameThreadMenu', 'Rename thread')
                        : t('conversations.tab.renameInput', 'Rename tab')
                    }
                    onChange={(event) => setRenameDraft(event.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(event) => {
                      event.stopPropagation()
                      if (isImeOwnedKeyboardEvent(event)) {
                        return
                      }
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        commitRename()
                      } else if (event.key === 'Escape') {
                        event.preventDefault()
                        focusedRenameIdRef.current = null
                        setRenamingId(null)
                      }
                    }}
                    className="h-5 min-w-0 flex-1 rounded bg-background px-1 text-xs text-foreground outline-none ring-1 ring-ring"
                  />
                </div>
              ) : (
                <TabsPrimitive.Trigger
                  id={chatTabId(id)}
                  value={id}
                  aria-controls={chatTabPanelId(id)}
                  onPointerEnter={() => onPrefetch?.(id)}
                  onFocus={() => onPrefetch?.(id)}
                  onMouseDown={(event) => {
                    if (event.button !== 0 || event.ctrlKey) {
                      return
                    }
                    // Radix activates inactive tabs on mousedown; track it so the following click
                    // doesn't treat the freshly activated tab as a repeat click.
                    activatedByMouseDownRef.current = active ? null : id
                  }}
                  onClick={(event) => {
                    if (activatedByMouseDownRef.current === id) {
                      activatedByMouseDownRef.current = null
                      return
                    }
                    if (event.detail <= 1) {
                      onSelect(id)
                    }
                  }}
                  onDoubleClick={() => {
                    if (associated && onRenameTab) {
                      beginRename(id, name)
                    }
                  }}
                  className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pl-2 text-left text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
                  onKeyDown={(event) => {
                    if (event.key === 'Delete') {
                      event.preventDefault()
                      onClose(id)
                      return
                    }
                    if (active && !event.repeat && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault()
                      onSelect(id)
                    }
                  }}
                >
                  {icon}
                  <span className={cn(TAB_LABEL_WIDTH_CLASSES, 'mr-1')}>{name}</span>
                  {statusBadge}
                </TabsPrimitive.Trigger>
              )}
              <span className="mr-1">
                <SortableTabCloseButton
                  tabTitle={name}
                  isActive={active}
                  onClose={() => onClose(id)}
                />
              </span>
            </div>
          )

          const slotProps = {
            role: 'presentation',
            className: cn(
              'flex h-full items-center',
              TAB_CONTAINER_WIDTH_CLASSES,
              'has-[[data-chat-tab-rename-input]]:w-[220px] has-[[data-chat-tab-rename-input]]:flex-none'
            ),
            'data-tab-strip-slot': id,
            'data-active-tab-slot': active ? '' : undefined,
            'data-active-tab-dock': active ? '' : undefined
          }

          if (!associated && !onSetTabColor) {
            return (
              <div key={id} {...slotProps}>
                {tabPill}
              </div>
            )
          }

          return (
            <div key={id} {...slotProps}>
              <ContextMenu
                onOpenChange={(open) => {
                  if (open) {
                    skipFocusRestoreRef.current = false
                  }
                }}
              >
                <ContextMenuTrigger asChild>{tabPill}</ContextMenuTrigger>
                <ContextMenuContent
                  density="compact"
                  className="min-w-44 max-w-[calc(100vw-1rem)] whitespace-nowrap"
                  onCloseAutoFocus={(event) => {
                    if (!skipFocusRestoreRef.current) {
                      return
                    }
                    skipFocusRestoreRef.current = false
                    event.preventDefault()
                  }}
                >
                  {associated && onRenameTab ? (
                    <ContextMenuItem
                      onSelect={() => {
                        skipFocusRestoreRef.current = true
                        beginRename(id, name)
                      }}
                    >
                      <Pencil className="size-3.5" />
                      {thread
                        ? t('bots.groups.renameThreadMenu', 'Rename thread')
                        : t('conversations.tab.rename', 'Rename')}
                    </ContextMenuItem>
                  ) : null}
                  {associated && !thread && tab.workspaceOpenable !== false && onSplitTab ? (
                    <ContextMenuItem onSelect={() => onSplitTab(id)}>
                      <Columns2 className="size-3.5" />
                      {t('conversations.associatedTab.openInWorkspace', 'Open in workspace')}
                    </ContextMenuItem>
                  ) : null}
                  {associated && (onRenameTab || (!thread && onSplitTab)) ? (
                    <ContextMenuSeparator />
                  ) : null}
                  <ContextMenuItem onSelect={() => onClose(id)}>
                    <X className="size-3.5" />
                    {t('conversations.tab.close', 'Close tab')}
                  </ContextMenuItem>
                  {thread && onDeleteTab ? (
                    <ContextMenuItem variant="destructive" onSelect={() => onDeleteTab(id)}>
                      <Trash2 className="size-3.5" />
                      {t('bots.groups.deleteThreadMenu', 'Delete thread')}
                    </ContextMenuItem>
                  ) : null}
                  {onSetTabColor ? (
                    <>
                      <ContextMenuSeparator />
                      <TabColorPickerRow
                        selectedColor={color}
                        onSelectColor={(nextColor) => onSetTabColor(id, nextColor)}
                      />
                    </>
                  ) : null}
                </ContextMenuContent>
              </ContextMenu>
            </div>
          )
        })}
      </TabsPrimitive.List>
      <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={newTabLabel}
            title={newTabLabel}
            data-chat-tab-strip-add=""
            className={cn(
              'flex size-pill shrink-0 items-center justify-center',
              getTabRootStateClasses(false)
            )}
          >
            <Plus className="size-3.5" />
          </button>
        </DropdownMenuTrigger>
        {renderNewTabMenu ? (
          renderNewTabMenu(() => setMenuOpen(false))
        ) : (
          <DropdownMenuContent align="start" className="w-52">
            {availableTabs.map(({ id, name, icon }) => (
              <DropdownMenuItem
                key={id}
                onPointerEnter={() => onPrefetch?.(id)}
                onFocus={() => onPrefetch?.(id)}
                onSelect={() => onSelect(id)}
              >
                {icon}
                <span className="truncate">{name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        )}
      </DropdownMenu>
    </TabsPrimitive.Root>
  )
}
