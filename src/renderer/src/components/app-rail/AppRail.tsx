import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  MENU_ICON_STROKE_WIDTH,
  CalendarClock,
  CircleCheck,
  Messages
} from '@/components/icons/motion-line-icons'
import { selectUnreadMessageTotal, useMessageCounts } from '@/attention/unread/message-counts'
import { UnreadMessagePill } from '@/attention/unread/UnreadMessagePill'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { KnotportSkillsIcon } from '@/components/icons/KnotportSkillsIcon'
import { cn } from '@/lib/class-names'
import { selectStatusBarDocked } from '@/app-shell/chrome/status-bar-dock'
import { preloadAppPage } from '@/app-shell/preload-rail-pages'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useHelpMenuController } from '@/components/sidebar/chrome/help-menu-controller'
import { useSetupGuideProgressSnapshot } from '@/components/setup-guide/setup-guide-progress-snapshot'
import { nextAppRailFocusIndex } from './app-rail-roving-focus'
import { WORKSPACE_LIST_REGION_ID } from './app-rail-layout'
import { AppRailFrame } from './AppRailFrame'
import { navigateFromRail } from './app-rail-navigation'
import { activateChatsRailItem } from './activate-chats-rail-item'
import { decodeRailListState, selectRailListState } from './app-rail-list-state'
import { ActivityRailButton } from './ActivityRailButton'
import { WorkspaceBoardRailButton } from './WorkspaceBoardRailButton'
import { PhoneRailButton, usePhoneRailButtonShown } from './PhoneRailButton'
import { UpdateRailButton, selectUpdateRailButtonShown } from './UpdateRailButton'
import { isWorkspaceBoardAvailable } from '../../../../shared/settings/workspace-board-availability'
import {
  APP_RAIL_ITEM_ATTRIBUTE,
  AppRailButton,
  RailItem,
  isAppRailItemId,
  type AppRailItemId
} from './AppRailButton'
import { AppRailHighlight } from './AppRailHighlight'
import { AppRailIcon } from './AppRailIcon'
import { AppRailMoreMenu, useAppRailSlotCapacity } from './AppRailMoreMenu'
import { AppRailCustomizeMenu, type AppRailCustomizeRow } from './AppRailCustomizeMenu'
import { AppRailAccountMenu } from './AppRailAccountMenu'
import { partitionAppRail } from './app-rail-overflow'
import { railItemOwningFocus } from './app-rail-focus-ownership'
import { useWorkspaceListRegionPresent } from './workspace-list-region-presence'
import {
  APP_RAIL_DESTINATION_IDS,
  activateRailDestination,
  selectCurrentRailDestination,
  selectShownRailDestinationsKey,
  setRailDestinationShown,
  shownRailDestinationsFromKey,
  type AppRailDestinationId
} from './app-rail-destinations'

const DESTINATION_ICONS = {
  tasks: CircleCheck,
  automations: CalendarClock,
  artifacts: KnotportNetworkIcon,
  skills: KnotportSkillsIcon
} satisfies Record<AppRailDestinationId, unknown>

/** Icon-only app navigation below the left titlebar; one tab stop, arrow keys move within it. */
export function AppRail({
  listVisible,
  style
}: {
  listVisible: boolean
  style?: React.CSSProperties
}): React.JSX.Element {
  const t = useTranslate()
  const railListState = useAppStore(selectRailListState)
  const { workspacesActive, activityActive, listShowsWorkspaces, activityInbox } =
    decodeRailListState(railListState)
  const settingsActive = useAppStore((s) => s.activeView === 'settings')
  const workspaceBoardShown = useAppStore((s) => isWorkspaceBoardAvailable(s.settings))
  const shownDestinationsKey = useAppStore(selectShownRailDestinationsKey)
  const currentDestination = useAppStore(selectCurrentRailDestination)
  const listRegionPresent = useWorkspaceListRegionPresent()
  const updateShown = useAppStore(selectUpdateRailButtonShown)
  const statusRowBelow = useAppStore((s) => s.statusBarVisible && !selectStatusBarDocked(s))
  const phoneShown = usePhoneRailButtonShown()
  const setupProgress = useSetupGuideProgressSnapshot()
  // The account menu's Milestones row and ring read the app-wide setup reading; the rail runs no setup checks itself.
  const milestones = useMemo(
    () =>
      setupProgress?.ready && setupProgress.done < setupProgress.total
        ? { done: setupProgress.done, total: setupProgress.total }
        : null,
    [setupProgress]
  )
  // Milestones sits at the top of the account menu, so Help's own list leaves it out; the menu has its own groups, so
  // Help's rows come grouped. The rail owns the controller so its feedback dialog outlives the account menu closing.
  const help = useHelpMenuController(null, 'grouped')

  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  // Why stable: a new ref callback each render makes React detach (null) and reattach it, and those two setToolbar
  // calls schedule an extra rail render per update when the compiler is off (KNOTPORT_REACT_COMPILER=0).
  const attachToolbar = useCallback((node: HTMLDivElement | null) => {
    toolbarRef.current = node
    setToolbar(node)
  }, [])
  // Focus ownership sampled at the moment a fold/unfold is about to commit; only that transition may recover it.
  const transitionOwnerRef = useRef<AppRailItemId | null>(null)
  const capacity = useAppRailSlotCapacity(toolbar, () => {
    transitionOwnerRef.current = toolbarRef.current ? railItemOwningFocus(toolbarRef.current) : null
  })
  // Customize can change the shown set with its menu open; sample focus before that commits, as for a fold.
  useLayoutEffect(
    () =>
      useAppStore.subscribe((state, prev) => {
        const shownChanged =
          state.settings !== prev.settings &&
          selectShownRailDestinationsKey(state) !== selectShownRailDestinationsKey(prev)
        // The board's slot can swap More and Customize when the board is turned on or off.
        if (
          toolbarRef.current &&
          (shownChanged ||
            isWorkspaceBoardAvailable(state.settings) !==
              isWorkspaceBoardAvailable(prev.settings) ||
            selectUpdateRailButtonShown(state) !== selectUpdateRailButtonShown(prev) ||
            selectRailListState(state) !== selectRailListState(prev))
        ) {
          // A second change before the commit must not drop the owner the first one sampled.
          transitionOwnerRef.current =
            railItemOwningFocus(toolbarRef.current) ?? transitionOwnerRef.current
        }
      }),
    []
  )
  // Hidden destinations are left out before partitioning; hidden is never folded.
  const shownDestinations = shownRailDestinationsFromKey(shownDestinationsKey)
  const fixedExtraSlots =
    (updateShown ? 1 : 0) + (activityInbox ? 1 : 0) + (workspaceBoardShown ? 1 : 0) + (phoneShown ? 1 : 0)
  const partition = partitionAppRail(
    shownDestinations.length,
    Math.max(0, capacity - fixedExtraSlots)
  )
  const railDestinations = shownDestinations.slice(0, partition.shownDestinations)
  const foldedDestinations = shownDestinations.slice(partition.shownDestinations)
  const destinationActive = (id: AppRailDestinationId): boolean => id === currentDestination

  const renderedItems: AppRailItemId[] = [
    'workspaces',
    ...(activityInbox ? (['activity'] as const) : []),
    ...railDestinations,
    ...(workspaceBoardShown ? (['workspaceBoard'] as const) : []),
    partition.more ? 'more' : 'customize',
    ...(updateShown ? (['update'] as const) : []),
    ...(phoneShown ? (['phone'] as const) : []),
    'account'
  ]
  const shownCurrentDestination =
    currentDestination && shownDestinations.includes(currentDestination) ? currentDestination : null
  const activeItem: AppRailItemId | null = workspacesActive
    ? 'workspaces'
    : activityActive
      ? 'activity'
      : shownCurrentDestination
        ? railDestinations.includes(shownCurrentDestination)
          ? shownCurrentDestination
          : 'more'
        : settingsActive
          ? 'account'
          : null
  const highlightedIndex =
    activeItem && activeItem !== 'account' ? renderedItems.indexOf(activeItem) : -1
  const [lastFocusedItem, setLastFocusedItem] = useState<AppRailItemId | null>(null)
  const tabStopItem =
    lastFocusedItem && renderedItems.includes(lastFocusedItem)
      ? lastFocusedItem
      : activeItem && renderedItems.includes(activeItem)
        ? activeItem
        : renderedItems[0]

  const renderedKey = renderedItems.join(',')
  const renderedItemsRef = useRef(renderedItems)
  // An owner whose recovery frame has not run yet; a change that cancels the frame must hand it to the next one.
  const pendingRecoveryOwnerRef = useRef<AppRailItemId | null>(null)
  useLayoutEffect(() => {
    renderedItemsRef.current = renderedItems
  })
  // If the transition removed the focused button or its open menu, focus its new home: the button itself if it is
  // still rendered, else the "…" slot (More it folded into, or Customize/More swapping forms). Connected focus stays.
  useLayoutEffect(() => {
    const owner = transitionOwnerRef.current ?? pendingRecoveryOwnerRef.current
    transitionOwnerRef.current = null
    pendingRecoveryOwnerRef.current = owner
    if (!owner) {
      return
    }
    const frame = requestAnimationFrame(() => {
      pendingRecoveryOwnerRef.current = null
      const active = document.activeElement
      if (active && active !== document.body && active.isConnected) {
        return
      }
      const rendered = renderedItemsRef.current
      const home = rendered.includes(owner)
        ? owner
        : rendered.includes('more')
          ? 'more'
          : 'customize'
      toolbarRef.current
        ?.querySelector<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}="${home}"]`)
        ?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
    // The shown set and the list state are deps so a sample taken for a change that moved nothing on the rail is
    // consumed, not kept for a later unrelated transition.
  }, [renderedKey, shownDestinationsKey, railListState])

  const navigationLabel = t('appRail.navigationLabel', 'App navigation')
  // The toolbar inside the landmark gets its own name so screen readers don't hear "App navigation" twice.
  const toolsLabel = t('appRail.toolsLabel', 'App tools')
  const chatLabel = t('appRail.chat', 'Chat')
  const destinationLabel = (id: AppRailDestinationId): string => {
    switch (id) {
      case 'tasks':
        return t('auto.components.sidebar.SidebarNav.fee535205b', 'Tasks')
      case 'automations':
        return t('auto.components.sidebar.SidebarNav.f323383e9a', 'Automations')
      case 'artifacts':
        return t('auto.components.sidebar.SidebarNav.artifacts', 'Network')
      case 'skills':
        return t('auto.components.sidebar.SidebarNav.skills', 'Skills')
    }
  }
  const destinationMenuIcon = (id: AppRailDestinationId): React.ReactNode => {
    const Icon = DESTINATION_ICONS[id]
    return <Icon size={14} strokeWidth={MENU_ICON_STROKE_WIDTH} className="size-3.5" aria-hidden />
  }
  const shownDestinationSet = new Set<AppRailDestinationId>(shownDestinations)
  // Every page but Workspaces, in rail order, shown or not.
  const customizeRows: AppRailCustomizeRow[] = APP_RAIL_DESTINATION_IDS.map((id) => ({
    id,
    label: destinationLabel(id),
    icon: destinationMenuIcon(id),
    shown: shownDestinationSet.has(id),
    onToggle: () => setRailDestinationShown(id, !shownDestinationSet.has(id))
  }))
  const openSettings = (): void => useAppStore.getState().openSettingsPage()

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(
      toolbarRef.current?.querySelectorAll<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}]`) ?? []
    )
    // Capture phase + preventDefault keeps Radix menu triggers from opening on ArrowDown; menu content portals but still propagates here, so only rail buttons rove.
    const target = event.target
    const index = target instanceof HTMLElement ? items.indexOf(target) : -1
    if (index === -1) {
      return
    }
    // The account button is last, so ArrowDown opens its menu (Radix's trigger key) instead of wrapping to the top.
    if (
      event.key === 'ArrowDown' &&
      items[index].getAttribute(APP_RAIL_ITEM_ATTRIBUTE) === 'account'
    ) {
      return
    }
    const next = nextAppRailFocusIndex(event.key, index, items.length)
    if (next === null) {
      return
    }
    event.preventDefault()
    items[next].focus()
  }

  const handleFocus = (event: React.FocusEvent<HTMLDivElement>): void => {
    const itemId =
      event.target instanceof HTMLElement
        ? event.target.getAttribute(APP_RAIL_ITEM_ATTRIBUTE)
        : null
    if (isAppRailItemId(itemId)) {
      setLastFocusedItem(itemId)
    }
  }

  return (
    <AppRailFrame label={navigationLabel} style={style}>
      {/* The account button's centre stays 42px above the window's edge, on one line with the sidebar's status strip and
          the composers' last rows. A status row under the shell already takes 24px of that. Clipping leaves a margin
          for focus rings. */}
      <div
        ref={attachToolbar}
        role="toolbar"
        aria-orientation="vertical"
        aria-label={toolsLabel}
        className={cn(
          'flex min-h-0 flex-1 flex-col items-center justify-between overflow-clip pt-0.5 [overflow-clip-margin:4px]',
          statusRowBelow ? '-mb-0.5' : 'pb-[22px]'
        )}
        onKeyDownCapture={handleKeyDown}
        onFocus={handleFocus}
      >
        <div className="relative flex flex-col items-center gap-1.5">
          {highlightedIndex >= 0 ? <AppRailHighlight index={highlightedIndex} /> : null}
          <RailItem tooltip={chatLabel}>
            <AppRailButton
              itemId="workspaces"
              icon={<ChatRailIcon selected={workspacesActive} />}
              label={chatLabel}
              active={workspacesActive}
              // Expansion describes only the content actually in the list column.
              aria-expanded={listShowsWorkspaces ? listVisible : undefined}
              aria-controls={
                listShowsWorkspaces && listRegionPresent ? WORKSPACE_LIST_REGION_ID : undefined
              }
              tabStop={tabStopItem === 'workspaces'}
              onClick={({ detail }) => navigateFromRail(() => activateChatsRailItem(detail))}
            />
          </RailItem>
          {activityInbox ? <ActivityRailButton tabStop={tabStopItem === 'activity'} /> : null}
          {railDestinations.map((id) => (
            <RailItem key={id} tooltip={destinationLabel(id)}>
              <AppRailButton
                itemId={id}
                icon={<AppRailIcon icon={DESTINATION_ICONS[id]} selected={destinationActive(id)} />}
                label={destinationLabel(id)}
                active={destinationActive(id)}
                tabStop={tabStopItem === id}
                onPointerEnter={() => preloadAppPage(id)}
                onFocus={() => preloadAppPage(id)}
                onClick={() => activateRailDestination(id)}
              />
            </RailItem>
          ))}
          {workspaceBoardShown ? (
            <WorkspaceBoardRailButton tabStop={tabStopItem === 'workspaceBoard'} />
          ) : null}
          {partition.more ? (
            <AppRailMoreMenu
              tabStop={tabStopItem === 'more'}
              customizeRows={customizeRows}
              destinations={foldedDestinations.map((id) => ({
                id,
                label: destinationLabel(id),
                icon: destinationMenuIcon(id),
                current: destinationActive(id),
                // Automations focuses its own title when opened.
                ownsFocusOnOpen: id === 'automations',
                onSelect: () => activateRailDestination(id)
              }))}
            />
          ) : (
            <AppRailCustomizeMenu rows={customizeRows} tabStop={tabStopItem === 'customize'} />
          )}
        </div>
        <div className="flex flex-col items-center gap-1.5">
          {updateShown ? <UpdateRailButton tabStop={tabStopItem === 'update'} /> : null}
          {phoneShown ? <PhoneRailButton tabStop={tabStopItem === 'phone'} /> : null}
          <AppRailAccountMenu
            help={help}
            milestones={milestones}
            settingsActive={settingsActive}
            onOpenSettings={openSettings}
            tabStop={tabStopItem === 'account'}
          />
        </div>
      </div>
    </AppRailFrame>
  )
}

function ChatRailIcon({ selected }: { selected: boolean }): React.JSX.Element {
  const count = useMessageCounts(selectUnreadMessageTotal)
  return (
    <>
      <AppRailIcon icon={Messages} selected={selected} />
      <UnreadMessagePill count={count} rail />
    </>
  )
}
