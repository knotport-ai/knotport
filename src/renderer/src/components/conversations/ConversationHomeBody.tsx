// Shared Home panel body for People 1:1 DMs and unified Group chats inside the 2-tab Right Sidebar.
// Strictly scoped to THIS conversation only, with crisp single-line rows matching Bot Home.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flashBotItemPaneRim } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { useNow } from '@/lib/window-activity/use-now'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import { BOT_ITEM_GROUP_IDS, BOT_ITEM_NO_FILTER } from '../../../../shared/bots/bot-item-groups'
import { botItemWalkReturnRow } from '../../../../shared/bots/bot-item-walk'
import type { ConversationId, GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { BotItemPane } from '../bots/items/BotItemPane'
import { BotItemsList } from '../bots/items/BotItemsList'
import { BotItemsReadFailed } from '../bots/items/BotItemsReadFailed'
import {
  BotGroupFacePicturesContext,
  useBotGroupFacePictures
} from '../bots/items/bot-group-face-pictures'
import { useBotItemsOpenRequest } from '../bots/items/bot-item-open'
import { useBotItemBackFocus } from '../bots/items/use-bot-item-back-focus'
import { useBotItemWalk } from '../bots/items/use-bot-item-walk'
import { useRightSidebarGutterResize } from '../right-sidebar/layout/right-sidebar-gutter-resize'
import {
  ConversationHomeAssociatedTabsSection,
  ConversationHomeEmptyState,
  ConversationHomeHeader,
  ConversationHomeTaskForm
} from './ConversationHomeAssociatedTabsSection'
import { ConversationHomeConsensusSection } from './ConversationHomeConsensusSection'
import { DelegationItemPane } from './DelegationItemPane'
import type { ConversationPerson } from './delegation-participants'
import { DelegationPanelRows } from './DelegationPanelRows'
import { collectConversationScopedChatIds } from './conversation-item-scoping'
import { ConversationLinkedHomeItemsSection } from './ConversationLinkedHomeItemsSection'
import { useConversationLinkedHomeItems } from './use-conversation-linked-home-items'
import { publishConversationNeedsYou } from './conversation-needs-you-store'
import { useConversationScopedTasks } from './conversation-scope-tasks'
import {
  ConversationScopedTasksSection,
  groupConversationScopedTasks
} from './ConversationScopedTasksSection'
import { fuseDelegationsWithBotItems } from './delegation-panel-fusion'
import { openConflictItemOnBotPage } from './open-conflict-item'
import { useConversationConsensus } from './use-conversation-consensus'
import {
  useConversationDelegationItems,
  useItemListWithLiveDelegations
} from './use-conversation-delegation-items'
import { useConversationHomeFilter } from './use-conversation-home-filter'
import { useConversationHomeTarget } from './use-conversation-home-target'
import { useConversationHomeTabs } from './use-conversation-home-tabs'
import { useConversationScopedBotItems } from './use-conversation-scoped-bot-items'
import { useNewConversationTask } from './use-new-conversation-task'
import { useConversationTabStatuses } from './use-conversation-tab-statuses'
import {
  ConversationHomeActiveRunsSection,
  resolveConversationHomeCandidateBots,
  useConversationHomeActiveWorkingRuns,
  useProjectionBots
} from './ConversationHomeActiveRunsSection'
import {
  ConversationHomeApprovalsSection,
  summarizeConversationAssociatedTabs,
  useConversationHomeApprovals
} from './ConversationHomeApprovalsSection'

const EMPTY_SESSION_IDS: readonly string[] = []
const EMPTY_BOTS: readonly Bot[] = []

export function ConversationHomeBody({
  tabScopeKey,
  scopeKind,
  scopeId,
  conversationId,
  boundSessionIds = EMPTY_SESSION_IDS,
  accountId,
  title,
  titleMark,
  subtitle,
  avatar,
  memberBots,
  botMembers,
  allBots = EMPTY_BOTS,
  resolvePersonName,
  personOf,
  resolveBotName
}: {
  tabScopeKey: string
  scopeKind: 'people' | 'group'
  scopeId: string
  conversationId?: ConversationId
  boundSessionIds?: readonly string[]
  accountId: AccountId
  title: string
  titleMark?: React.ReactNode
  subtitle: string
  avatar: React.ReactNode
  memberBots: readonly Bot[]
  botMembers?: readonly GroupBotMemberView[]
  allBots?: readonly Bot[]
  resolvePersonName: (accountId: AccountId) => string
  /** Someone in the chat under their own name, the viewer too. */
  personOf: (accountId: string) => ConversationPerson
  resolveBotName: (botId: string) => string
}): React.JSX.Element {
  const clock = useNow(60_000)
  const scroll = useRef<HTMLDivElement | null>(null)
  const gutterResize = useRightSidebarGutterResize(scroll)
  const [returnTo, setReturnTo] = useState<string | null>(null)

  const { origin, associatedTabs } = useConversationHomeTabs({
    scopeKind,
    scopeId,
    accountId,
    conversationId
  })
  const tabStatuses = useConversationTabStatuses(associatedTabs)

  const candidateBots = useMemo(
    () => resolveConversationHomeCandidateBots(memberBots, associatedTabs, allBots),
    [allBots, associatedTabs, memberBots]
  )
  const projectionBots = useProjectionBots(memberBots, botMembers, accountId, conversationId)

  const { filter, setFilter, clearFilter, named } = useConversationHomeFilter(candidateBots, () =>
    setReturnTo(null)
  )
  const needsYouOnly = filter.needsYou

  const delegations = useConversationDelegationItems({
    scopeKind,
    conversationId,
    accountId,
    personOf,
    botMembers,
    botName: resolveBotName,
    now: clock
  })
  const scopedChatIds = useMemo(
    () =>
      collectConversationScopedChatIds({
        conversationId: conversationId ?? null,
        boundSessionIds,
        associatedTabs
      }),
    [associatedTabs, boundSessionIds, conversationId]
  )

  const merged = useConversationScopedBotItems({
    bots: projectionBots,
    scopedChatIds,
    scopedDelegationIds: delegations.ids,
    spokenFor: delegations.spokenFor,
    filter,
    now: clock
  })

  // The bots read here are the viewer's own on this computer, so nobody else's panel lists these.
  const linked = useConversationLinkedHomeItems({
    bots: projectionBots,
    conversationId,
    filter,
    listed: merged.shown
  })

  const fusedDelegations = useMemo(
    () => fuseDelegationsWithBotItems(delegations.delegations, merged.shown, accountId),
    [accountId, delegations.delegations, merged.shown]
  )
  const itemList = useItemListWithLiveDelegations(merged.list, fusedDelegations)
  const scopedTasks = useConversationScopedTasks({ accountId, kind: scopeKind, scopeId, title })

  const newTask = useNewConversationTask((name) => scopedTasks.addTask(name, 'planned'))

  const scopedTasksByGroup = useMemo(
    () => groupConversationScopedTasks(scopedTasks.tasks, needsYouOnly),
    [needsYouOnly, scopedTasks.tasks]
  )

  const consensus = useConversationConsensus({
    memberBots,
    associatedTabs,
    ownSessionIds: boundSessionIds
  })

  const { visibleTabs: visibleAssociatedTabs, needsYouCount: associatedNeedsYouCount } = useMemo(
    () =>
      summarizeConversationAssociatedTabs(associatedTabs, tabStatuses, filter.botIds, needsYouOnly),
    [associatedTabs, filter.botIds, needsYouOnly, tabStatuses]
  )
  const scopedNeedsYouCount = useMemo(
    () => scopedTasks.tasks.filter((task) => task.status === 'needs_you').length,
    [scopedTasks.tasks]
  )
  const liveApprovals = useConversationHomeApprovals({
    scopeKind,
    scopeId,
    conversationId,
    filterBotIds: filter.botIds,
    projectedNeedsYouItems: merged.list.groups.needs_you
  })
  const totalNeedsYou =
    merged.needsYou +
    liveApprovals.additionalNeedsYou +
    associatedNeedsYouCount +
    fusedDelegations.additionalNeedsYou +
    scopedNeedsYouCount

  useEffect(
    () => publishConversationNeedsYou(tabScopeKey, totalNeedsYou),
    [tabScopeKey, totalNeedsYou]
  )

  const facePictures = useBotGroupFacePictures()
  useEffect(() => facePictures.retain(candidateBots), [candidateBots, facePictures])

  const walk = useBotItemWalk(itemList, tabScopeKey)
  const openWalk = walk.open
  const openItem = useCallback(
    (uid: string): void => {
      setReturnTo(null)
      openWalk(uid)
    },
    [openWalk]
  )
  useBotItemsOpenRequest(candidateBots, openItem)
  const revealed = useConversationHomeTarget({
    conversationId,
    workingItems: merged.list.groups.working,
    clearFilter,
    openItem,
    closeItem: walk.close,
    openDelegation: delegations.openById
  })
  const back = (): void => {
    facePictures.retryFailed()
    const left = walk.close()
    const listed = BOT_ITEM_GROUP_IDS.flatMap((id) => itemList.groups[id].map((item) => item.uid))
    setReturnTo(left ? botItemWalkReturnRow(left.walk, left.uid, listed) : null)
  }

  const openBot = walk.uid ? merged.botOfUid(walk.uid) : null
  useBotItemBackFocus(openBot !== null || delegations.pane !== null, scroll)

  const hasBotRows = merged.shown.length > 0
  const { buckets } = fusedDelegations
  const activeWorkingRuns = useConversationHomeActiveWorkingRuns({
    scopeKind,
    scopeId,
    accountId,
    conversationId,
    botMembers,
    filterBotIds: filter.botIds,
    needsYouOnly,
    workingBotItems: merged.list.groups.working,
    delegations: delegations.delegations
  })
  const hasActiveWorkingRuns = activeWorkingRuns.length > 0
  const hasDelegationRows = Object.values(buckets).some((rows) => rows.length > 0)
  const hasScopedTasks =
    (needsYouOnly ? scopedTasksByGroup.needs_you : scopedTasks.tasks).length > 0
  const isEmpty =
    liveApprovals.visibleApprovals.length === 0 &&
    !hasActiveWorkingRuns &&
    !hasBotRows &&
    linked.rows.length === 0 &&
    visibleAssociatedTabs.length === 0 &&
    !hasDelegationRows &&
    !hasScopedTasks &&
    consensus.consensus.length === 0 &&
    consensus.signals.length === 0
  const showFilterButton = candidateBots.length > 0 && (merged.hasAnyScopedItems || Boolean(named))

  return (
    <BotGroupFacePicturesContext.Provider value={facePictures}>
      {merged.readers}
      {linked.readers}
      {walk.uid && openBot ? (
        <BotItemPane
          key={botRefKey(openBot)}
          bot={openBot}
          uid={walk.uid}
          listed={merged.shown.find((item) => item.uid === walk.uid)}
          walk={walk}
          offline={merged.offline}
          onBack={back}
          named
        />
      ) : delegations.pane ? (
        <DelegationItemPane {...delegations.pane} />
      ) : (
        <div
          data-conversation-home-panel={tabScopeKey}
          data-bot-items-scroller=""
          tabIndex={-1}
          className="@container scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto scroll-stable pl-3.5 pr-2 py-3 outline-none"
          {...gutterResize}
        >
          <ConversationHomeHeader
            avatar={avatar}
            title={title}
            titleMark={titleMark}
            subtitle={subtitle}
            totalNeedsYou={totalNeedsYou}
            showFilterButton={showFilterButton}
            shownItems={merged.shown}
            filter={filter}
            onFilter={setFilter}
            candidateBots={candidateBots}
            openCounts={merged.openCounts}
            cleared={BOT_ITEM_NO_FILTER}
            named={named}
            onToggleAddTask={() => newTask.setOpen(!newTask.open)}
          />

          {newTask.open ? (
            <ConversationHomeTaskForm
              value={newTask.title}
              onChange={newTask.setTitle}
              onSubmit={(event) => void newTask.submit(event)}
            />
          ) : null}

          {candidateBots.length > 0 && merged.ready && merged.failedRetry ? (
            <BotItemsReadFailed stale onRetry={merged.failedRetry} />
          ) : null}

          <ConversationHomeApprovalsSection
            approvals={liveApprovals.visibleApprovals}
            hasProjectedNeedsYouItems={merged.list.groups.needs_you.length > 0}
            candidateBots={candidateBots}
            allBots={allBots}
            onRespond={liveApprovals.respond}
          />

          <ConversationHomeActiveRunsSection
            runs={activeWorkingRuns}
            resolveBotName={resolveBotName}
            aboveWorkingItems={merged.list.groups.working.length > 0}
            {...revealed}
          />

          {hasBotRows ? (
            <BotItemsList
              allClear={null}
              bot={{
                foldKey: tabScopeKey,
                botOf: merged.botOf,
                seenOf: merged.seenOf,
                needBot: () => candidateBots[0]!,
                placeOf: () => null,
                placed: null,
                faces: scopeKind === 'group' || candidateBots.length > 1
              }}
              groups={itemList.groups}
              seenEventId=""
              closedTotal={merged.list.closedTotal}
              onMoreClosed={merged.list.loadMoreClosed}
              olderDeliveries={merged.olderDeliveries}
              staleDays={null}
              now={clock}
              focusUid={returnTo}
              onOpen={(item) => {
                if (walk.uid === item.uid) {
                  flashBotItemPaneRim(item.uid)
                }
                openItem(item.uid)
              }}
              asks={{
                needs: [],
                stoppedForSignIn: [],
                itemOf: merged.itemOf
              }}
              offline={merged.offline}
              focusFallback={scroll}
              scroller={scroll}
            />
          ) : null}

          <ConversationLinkedHomeItemsSection rows={linked.rows} now={clock} />

          {visibleAssociatedTabs.length > 0 ? (
            <ConversationHomeAssociatedTabsSection
              origin={origin}
              tabs={visibleAssociatedTabs}
              statuses={tabStatuses}
              candidateBots={candidateBots}
              now={clock}
            />
          ) : null}

          {hasDelegationRows ? (
            <DelegationPanelRows
              fused={fusedDelegations}
              viewerAccountId={accountId}
              resolvePersonName={resolvePersonName}
              resolveBotName={resolveBotName}
              busyId={delegations.busyId}
              actions={delegations.actions}
              list={delegations.list}
            />
          ) : null}

          {hasScopedTasks ? (
            <ConversationScopedTasksSection
              tasksByGroup={scopedTasksByGroup}
              now={clock}
              onSetStatus={scopedTasks.setTaskStatus}
              onRemove={scopedTasks.removeTask}
            />
          ) : null}

          <ConversationHomeConsensusSection
            consensus={consensus}
            now={clock}
            onOpenItem={(needsYou) =>
              merged.botOfUid(needsYou.itemUid)
                ? openItem(needsYou.itemUid)
                : openConflictItemOnBotPage(needsYou)
            }
          />

          {isEmpty ? (
            <ConversationHomeEmptyState
              addingTask={newTask.open}
              onStartAddTask={() => newTask.setOpen(true)}
            />
          ) : null}
        </div>
      )}
    </BotGroupFacePicturesContext.Provider>
  )
}
