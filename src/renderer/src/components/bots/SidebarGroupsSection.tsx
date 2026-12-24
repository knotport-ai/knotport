import React, { useMemo, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SidebarSectionHeader } from '@/components/sidebar/SidebarSectionHeader'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHomeWorkspaces, useBots } from '@/lib/bot-catalog'
import { selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { keepClickedRowWhole } from './reveal-bot-sidebar-row'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { findBotGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { GROUPS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { BotGroupSidebarEntry } from './BotGroupSidebarEntry'
import { BotSidebarDragFrame } from './BotSidebarEntry'
import { BotSidebarVirtualRows } from './BotSidebarVirtualRows'
import { getHostKeyedBotSidebarEntries } from './bot-sidebar-entry-keys'
import { useBotsSidebarReveal } from './bots-sidebar-reveal'
import { BotsRevealProvider } from './bots-sidebar-reveal-context'
import { LazyBotGroupMembersDialog } from './lazy-bot-dialogs'
import { UnifiedGroupRow } from './UnifiedGroupRow'
import { useBotGroupDelete } from './use-bot-group-delete'
import { useBotHomeWorkers, useBotSidebarArrangement } from './use-bot-sidebar-arrangement'
import { useBotSidebarDrag } from './use-bot-sidebar-drag'
import { useUnifiedGroups } from './use-unified-groups'
import { sortPinnedFirst } from '@/components/sidebar/sidebar-pin-sorting'

const NO_BOTS: readonly Bot[] = []
// Groups never sleep: only bots do.
const NO_ASLEEP: ReadonlySet<string> = new Set()
const noop = (): void => {}

/** Lists unified groups between People and Bots; always shown so its + button is where every
 *  new group starts (0+ other people, 0+ bots). */
export function SidebarGroupsSection({
  onOpenGroup
}: {
  onOpenGroup: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const groups = useBotGroups()
  const { accountId, groups: unifiedGroups } = useUnifiedGroups()
  const pinnedGroupIds = useAppStore((s) => s.pinnedGroupIds)
  const orderedUnifiedGroups = useMemo(
    () => sortPinnedFirst(unifiedGroups, (group) => group.id, pinnedGroupIds),
    [unifiedGroups, pinnedGroupIds]
  )
  const folderWorkspaces = useBotHomeWorkspaces(bots, groups)
  const migratedFolders = useMemo(
    () => new Set(unifiedGroups.flatMap((g) => (g.folderWorkspaceId ? [g.folderWorkspaceId] : []))),
    [unifiedGroups]
  )
  const unmigratedGroups = useMemo(
    () => groups.filter((g) => !migratedFolders.has(g.folderWorkspaceId)),
    [groups, migratedFolders]
  )
  const savedEntries = useMemo(
    () =>
      getHostKeyedBotSidebarEntries(NO_BOTS, unmigratedGroups, folderWorkspaces).flatMap((entry) =>
        entry.kind === 'group' ? [entry] : []
      ),
    [unmigratedGroups, folderWorkspaces]
  )
  const homes = useMemo(
    () => savedEntries.map((entry) => ({ home: entry.home, bot: null })),
    [savedEntries]
  )
  const entries = useBotSidebarArrangement(savedEntries, useBotHomeWorkers(homes), NO_ASLEEP)
  const hasAnyGroups = entries.length > 0 || unifiedGroups.length > 0
  const savedCollapsed = useAppStore((s) => s.collapsedGroups.has(GROUPS_GROUP_KEY))
  const collapsed = savedCollapsed
  const { mounted: bodyMounted, expanded: bodyExpanded } = useAnimatedCollapseOpen(!collapsed, 150)
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const draggable = useAppStore((s) => s.botSidebarView.sortBy === 'manual')
  const activeRoomId = useAppStore((s) =>
    s.activeView === 'contact-chat' || s.activeView === 'group-chat'
      ? null
      : selectActiveBotGroupRoomId(s)
  )
  const activeUnifiedGroupId = useAppStore((s) =>
    s.activeView === 'group-chat' && s.activeGroupChat?.accountId === accountId
      ? s.activeGroupChat.conversationId
      : null
  )
  const activeGroupId = activeRoomId ? findBotGroupRoom(groups, activeRoomId)?.group.id : null
  const deleteGroup = useBotGroupDelete()
  const [editingGroup, setEditingGroup] = useState<BotGroup | GroupConversationView | 'new' | null>(
    null
  )
  const listRef = useRef<HTMLDivElement>(null)
  const drag = useBotSidebarDrag(entries, listRef)
  const reveal = useBotsSidebarReveal(
    listRef,
    !collapsed && entries.length > 0,
    savedEntries,
    noop,
    'group'
  )
  const collapseLabel = collapsed
    ? t('sidebar.groups.expand', 'Expand Groups')
    : t('sidebar.groups.collapse', 'Collapse Groups')
  const newGroupLabel = t('bots.groups.newGroup', 'New group')

  let unifiedEditGroup: GroupConversationView | undefined
  let legacyEditGroup: BotGroup | undefined
  if (editingGroup !== null && editingGroup !== 'new') {
    if ('kind' in editingGroup) {
      unifiedEditGroup = editingGroup
    } else {
      legacyEditGroup = editingGroup
    }
  }

  return (
    <>
      <div
        className={cn(
          'flex min-h-10 shrink-0 flex-col',
          !collapsed &&
            'max-h-[30%] in-[[data-sidebar-groups-pane]]:min-h-0 in-[[data-sidebar-groups-pane]]:max-h-none in-[[data-sidebar-groups-pane]]:flex-1'
        )}
      >
        <SidebarSectionHeader
          title={t('sidebar.groups.title', 'Groups')}
          sectionId={GROUPS_GROUP_KEY}
          fold={{
            collapsed,
            disabled: false,
            label: collapseLabel,
            onToggle: () => toggleCollapsedGroup(GROUPS_GROUP_KEY)
          }}
          actions={
            collapsed ? null : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="shrink-0"
                    aria-label={newGroupLabel}
                    onClick={() => setEditingGroup('new')}
                  >
                    <Plus className="size-3" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom" sideOffset={6}>
                  {newGroupLabel}
                </TooltipContent>
              </Tooltip>
            )
          }
        />
        <div
          className={cn(
            // A plain height reveal: fading the rows as well read as a flash.
            'grid min-h-0 transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none',
            bodyExpanded
              ? 'grid-rows-[1fr] in-[[data-sidebar-groups-pane]]:min-h-0 in-[[data-sidebar-groups-pane]]:flex-1'
              : 'grid-rows-[0fr] pointer-events-none'
          )}
          inert={collapsed || undefined}
          aria-hidden={collapsed || undefined}
        >
          <div
            ref={listRef}
            data-bot-sidebar-list={GROUPS_GROUP_KEY}
            onClick={keepClickedRowWhole}
            className={cn(
              'bot-sidebar-scrollbar relative flex min-h-0 flex-col overflow-hidden overflow-y-auto overscroll-y-contain [overflow-anchor:none]',
              'py-1 pl-1 in-[[data-sidebar-groups-pane]]:flex-1'
            )}
          >
            {!bodyMounted ? null : !hasAnyGroups ? (
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground">
                {t('sidebar.groups.emptyHint', 'Create a group with people or bots')}
              </p>
            ) : (
              <>
                {orderedUnifiedGroups.map((unified) => (
                  <UnifiedGroupRow
                    key={unified.id}
                    group={unified}
                    accountId={accountId}
                    localBots={bots}
                    isActive={activeUnifiedGroupId === unified.id}
                    onSelect={() => {
                      if (accountId) {
                        useAppStore
                          .getState()
                          .openGroupChat({ accountId, conversationId: unified.id })
                      }
                      onOpenGroup()
                    }}
                    onManageMembers={() => setEditingGroup(unified)}
                    onThreadActivated={onOpenGroup}
                  />
                ))}
                {entries.length > 0 ? (
                  <BotsRevealProvider value={reveal}>
                    <BotSidebarVirtualRows
                      entries={entries}
                      draggingId={drag.draggingId}
                      revealId={reveal.request?.target.entryKey}
                      renderEntry={(entry, index) => (
                        <BotSidebarDragFrame
                          id={entry.id}
                          drag={draggable ? drag.rowDrag(entry.id, index) : undefined}
                        >
                          <BotGroupSidebarEntry
                            group={entry.group}
                            home={entry.home}
                            members={botGroupMemberBots(entry.group, bots)}
                            isActive={activeGroupId === entry.group.id}
                            activeRoomId={activeRoomId}
                            onOpen={onOpenGroup}
                            onManageMembers={() => setEditingGroup(entry.group)}
                            onDelete={() => void deleteGroup(entry.group)}
                            dragHandle={draggable}
                          />
                        </BotSidebarDragFrame>
                      )}
                    />
                    {drag.indicator}
                  </BotsRevealProvider>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
      {editingGroup ? (
        <LazyBotGroupMembersDialog
          group={legacyEditGroup}
          unifiedGroup={unifiedEditGroup}
          onClose={() => setEditingGroup(null)}
        />
      ) : null}
    </>
  )
}
