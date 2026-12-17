import React, { useRef } from 'react'
import { useAppStore } from '@/store'
import { cn } from '@/lib/class-names'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOTS_GROUP_KEY,
  GROUPS_GROUP_KEY,
  PEOPLE_GROUP_KEY
} from '../../../../shared/sidebar-list/sections/group-keys'
import {
  SIDEBAR_GROUPS_DEFAULT_MAX_RATIO,
  SIDEBAR_PEOPLE_DEFAULT_MAX_RATIO
} from '../../../../shared/sidebar-people-groups-height'
import { HorizontalSplitterHandle, getSidebarPaneInlineStyle } from './HorizontalSplitterHandle'

type SidebarPeopleGroupsSplitProps = {
  people: React.ReactNode
  groups: React.ReactNode
  bots: React.ReactNode
}

/** Splits the sidebar vertically into three independently resizable panes: People, Groups, and Bots. */
export function SidebarPeopleGroupsSplit({
  people,
  groups,
  bots
}: SidebarPeopleGroupsSplitProps): React.JSX.Element {
  const t = useTranslate()
  const savedPeopleHeight = useAppStore((s) => s.sidebarPeopleHeight)
  const setSidebarPeopleHeight = useAppStore((s) => s.setSidebarPeopleHeight)
  const savedGroupsHeight = useAppStore((s) => s.sidebarGroupsHeight)
  const setSidebarGroupsHeight = useAppStore((s) => s.setSidebarGroupsHeight)
  const peopleCollapsed = useAppStore((s) => s.collapsedGroups.has(PEOPLE_GROUP_KEY))
  const groupsCollapsed = useAppStore((s) => s.collapsedGroups.has(GROUPS_GROUP_KEY))
  const botsCollapsed = useAppStore((s) => s.collapsedGroups.has(BOTS_GROUP_KEY))

  const containerRef = useRef<HTMLDivElement>(null)
  const peopleRef = useRef<HTMLDivElement>(null)
  const groupsRef = useRef<HTMLDivElement>(null)
  const peopleSplitterRef = useRef<HTMLDivElement>(null)
  const groupsSplitterRef = useRef<HTMLDivElement>(null)

  const groupsFillRemaining = botsCollapsed && !groupsCollapsed && savedGroupsHeight === null
  // A splitter opens and closes with its section's reveal, so the sections below never jump by it.
  const peopleSplitter = useAnimatedCollapseOpen(!peopleCollapsed, 150)
  const groupsSplitter = useAnimatedCollapseOpen(!groupsCollapsed && !botsCollapsed, 150)

  return (
    <div
      ref={containerRef}
      data-sidebar-people-groups-split=""
      className="flex min-h-0 flex-1 flex-col"
    >
      <div
        ref={peopleRef}
        data-sidebar-people-pane=""
        className={cn(
          'peer/people flex flex-col overflow-hidden empty:hidden',
          peopleCollapsed && 'shrink-0'
        )}
        style={getSidebarPaneInlineStyle(
          savedPeopleHeight,
          SIDEBAR_PEOPLE_DEFAULT_MAX_RATIO,
          peopleCollapsed
        )}
      >
        {people}
      </div>
      {!peopleSplitter.mounted ? null : (
        <HorizontalSplitterHandle
          splitterRef={peopleSplitterRef}
          otherSplitterRef={groupsSplitterRef}
          containerRef={containerRef}
          targetPaneRef={peopleRef}
          siblingPaneRef={groupsRef}
          savedHeight={savedPeopleHeight}
          defaultMaxRatio={SIDEBAR_PEOPLE_DEFAULT_MAX_RATIO}
          collapsed={peopleCollapsed}
          onCommitHeight={setSidebarPeopleHeight}
          ariaLabel={t('sidebar.peopleSplit.resize', 'Resize People and Groups')}
          handleAttr="people"
          className={cn('peer-empty/people:hidden', splitterReveal(peopleSplitter.expanded))}
        />
      )}
      <div
        ref={groupsRef}
        data-sidebar-groups-pane=""
        className={cn(
          'flex flex-col overflow-hidden',
          groupsCollapsed && 'shrink-0',
          groupsFillRemaining && 'flex-1'
        )}
        style={getSidebarPaneInlineStyle(
          savedGroupsHeight,
          SIDEBAR_GROUPS_DEFAULT_MAX_RATIO,
          groupsCollapsed,
          groupsFillRemaining
        )}
      >
        {groups}
      </div>
      {!groupsSplitter.mounted ? null : (
        <HorizontalSplitterHandle
          splitterRef={groupsSplitterRef}
          otherSplitterRef={peopleSplitterRef}
          containerRef={containerRef}
          targetPaneRef={groupsRef}
          siblingPaneRef={peopleRef}
          savedHeight={savedGroupsHeight}
          defaultMaxRatio={SIDEBAR_GROUPS_DEFAULT_MAX_RATIO}
          collapsed={groupsCollapsed}
          fillRemaining={groupsFillRemaining}
          onCommitHeight={setSidebarGroupsHeight}
          ariaLabel={t('sidebar.groupsSplit.resize', 'Resize Groups and Bots')}
          handleAttr="groups"
          className={splitterReveal(groupsSplitter.expanded)}
        />
      )}
      {bots}
    </div>
  )
}

function splitterReveal(open: boolean): string {
  return cn(
    'transition-[height] duration-150 ease-out motion-reduce:transition-none',
    !open && 'pointer-events-none h-0 overflow-hidden'
  )
}
