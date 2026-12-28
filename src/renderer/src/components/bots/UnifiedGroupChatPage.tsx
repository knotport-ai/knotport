import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import { takePendingConversationPaneFlash } from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  ConversationAssociatedTabPane,
  useActiveConversationAssociatedTab
} from '../conversations/ConversationAssociatedTabPane'
import { registerConversationContextSnapshot } from '../conversations/conversation-context-snapshot'
import { useConversationDelegations } from '../conversations/use-conversation-delegations'
import { useChatAgentRuns, useChatEndedAgentRuns } from '../people/use-chat-agent-runs'
import { chatTabId, chatTabPanelId } from '../tab-bar/strip/ChatTabStrip'
import { PaneCard } from '../tab-group/panel/PaneCard'
import { tabGroupPaneFrameAttributes } from '../tab-group/panel/tab-group-frame'
import { LazyBotGroupMembersDialog } from './lazy-bot-dialogs'
import { createBoundedDraftsMap } from '../people/contact-chat-drafts-lru'
import { UnifiedGroupChatView } from './UnifiedGroupChat'
import { useUnifiedGroupChat } from './use-unified-group-chat'
import { useUnifiedGroups } from './use-unified-groups'

const groupDrafts = createBoundedDraftsMap()

export default function UnifiedGroupChatPage(): React.JSX.Element | null {
  const target = useAppStore((s) => s.activeGroupChat)
  const { accountId, reachable, groupsLoaded, groups } = useUnifiedGroups()
  const accountMatches = accountId !== null && accountId === target?.accountId
  const group = accountMatches
    ? groups.find((entry) => entry.id === target?.conversationId)
    : undefined
  const paneCardRef = useRef<HTMLDivElement | null>(null)
  const paneKey = target
    ? conversationOriginKey({
        kind: 'group',
        accountId: target.accountId,
        originId: target.conversationId
      })
    : null
  const activeAssociatedTab = useActiveConversationAssociatedTab(
    target ? { kind: 'group', accountId: target.accountId, originId: target.conversationId } : null
  )

  useLayoutEffect(() => {
    if (paneKey && !activeAssociatedTab && paneCardRef.current) {
      takePendingConversationPaneFlash(paneKey, paneCardRef.current)
    }
  })

  useEffect(() => {
    if (!target || accountId === null) {
      return
    }
    if (!accountMatches) {
      const state = useAppStore.getState()
      if (state.activeView === 'group-chat' && state.activeGroupChat === target) {
        useAppStore.setState({ groupChatTabs: null })
        state.closeGroupChat()
      }
    }
  }, [accountId, accountMatches, target])

  if (!target || !accountMatches) {
    return null
  }
  const activeFileTab = activeAssociatedTab?.source === 'file' ? activeAssociatedTab : null
  if (activeAssociatedTab && !activeFileTab && group) {
    return <ConversationAssociatedTabPane tab={activeAssociatedTab} originTitle={group.title} />
  }
  const chatKey = JSON.stringify(['group', target.accountId, target.conversationId])
  return (
    <>
      <PaneCard
        key={chatKey}
        className={activeFileTab ? 'invisible absolute inset-0' : undefined}
        inert={activeFileTab !== null}
        {...tabGroupPaneFrameAttributes(false)}
        cardRef={paneCardRef}
        data-conversation-pane-key={paneKey ?? undefined}
        role="tabpanel"
        aria-labelledby={chatTabId(target.conversationId)}
        id={chatTabPanelId(target.conversationId)}
        data-unified-group-chat={target.conversationId}
      >
        <UnifiedGroupChatRoom
          key={chatKey}
          draftKey={chatKey}
          accountId={target.accountId}
          conversationId={target.conversationId}
          initialGroup={group ?? null}
          groupsLoaded={groupsLoaded}
          reachable={reachable}
          visible={!activeFileTab}
        />
      </PaneCard>
      {activeFileTab && (group || activeFileTab.kind === 'document') && (
        <ConversationAssociatedTabPane
          tab={activeFileTab}
          originTitle={group?.title ?? activeFileTab.title}
        />
      )}
    </>
  )
}

function UnifiedGroupChatRoom({
  draftKey,
  accountId,
  conversationId,
  initialGroup,
  groupsLoaded,
  reachable,
  visible
}: {
  draftKey: string
  accountId: AccountId
  conversationId: GroupConversationView['id']
  initialGroup: GroupConversationView | null
  groupsLoaded: boolean
  reachable: boolean
  visible: boolean
}): React.JSX.Element | null {
  const chat = useUnifiedGroupChat(accountId, conversationId, visible)
  const t = useTranslate()
  const localBots = useBots()
  const activeRuns = useChatAgentRuns(conversationId)
  const endedRuns = useChatEndedAgentRuns(conversationId)
  const { delegations } = useConversationDelegations(conversationId)
  const [managingMembers, setManagingMembers] = useState(false)
  const [initialDraft] = useState(() => groupDrafts.get(draftKey) ?? '')
  const saveDraft = useCallback(
    (draft: string) => {
      if (draft) {
        groupDrafts.set(draftKey, draft)
      } else {
        groupDrafts.delete(draftKey)
      }
    },
    [draftKey]
  )
  const liveGroup = initialGroup ? (chat.group ?? initialGroup) : null
  const selfLeftRef = useRef(false)
  const selfLeft =
    liveGroup?.members.some(
      (member) => member.accountId === accountId && member.membershipState === 'left'
    ) ?? false
  // Set in an effect, not while rendering, so React Compiler keeps this component compiled.
  useEffect(() => {
    if (selfLeft) {
      selfLeftRef.current = true
    }
  }, [selfLeft])

  useEffect(() => {
    if (!liveGroup && !chat.loadingInitial && selfLeftRef.current) {
      const state = useAppStore.getState()
      if (
        state.activeView === 'group-chat' &&
        state.activeGroupChat?.accountId === accountId &&
        state.activeGroupChat.conversationId === conversationId
      ) {
        state.closeGroupChatTab({ accountId, conversationId })
      }
    }
  }, [accountId, chat.loadingInitial, conversationId, liveGroup])

  useEffect(() => {
    if (!liveGroup) {
      return
    }
    registerConversationContextSnapshot({
      origin: {
        kind: 'group',
        accountId,
        originId: conversationId,
        conversationId
      },
      title: liveGroup.title,
      conversationId,
      folderWorkspaceId: liveGroup.folderWorkspaceId,
      messages: chat.messages,
      members: liveGroup.members,
      botMembers: liveGroup.botMembers,
      updatedAt: Date.now()
    })
  }, [accountId, chat.messages, conversationId, liveGroup])

  if (!liveGroup) {
    if (chat.loadingInitial || !groupsLoaded) {
      return (
        <div
          role="status"
          aria-label={t('bots.groups.loadingGroup', 'Loading group…')}
          className="flex h-full min-h-0 flex-1 flex-col justify-end gap-3 px-6 py-8"
        >
          <Skeleton shape="control" className="h-12 w-3/5" />
          <Skeleton shape="control" className="h-12 w-2/3" />
          <Skeleton shape="control" className="h-10 w-full" />
        </div>
      )
    }
    const loadErrorKind =
      typeof chat.loadError === 'object' && chat.loadError !== null && 'kind' in chat.loadError
        ? chat.loadError.kind
        : null
    const isDeleted =
      groupsLoaded &&
      reachable &&
      (!chat.loadError || loadErrorKind === 'not-found' || loadErrorKind === 'refused')
    if (isDeleted) {
      return (
        <EmptyState
          size="page"
          kind="no-access"
          title={t('emptyState.bots.groupDeleted', 'This group was deleted')}
          description={t(
            'emptyState.bots.groupDeletedDescription',
            'You may have been removed, or the group was closed.'
          )}
          secondaryAction={{
            label: t('common.back', 'Back'),
            onClick: () => useAppStore.getState().closeGroupChatTab({ accountId, conversationId })
          }}
        />
      )
    }
    const failure = describeLoadFailure(
      chat.loadError ?? (!reachable ? { code: 'UNAVAILABLE' } : null),
      t('emptyState.bots.groupNoun', 'this group'),
      t,
      { title: t('emptyState.bots.groupLoadFailed', 'Couldn’t load this group') }
    )
    return (
      <EmptyState
        size="page"
        kind={failure.kind}
        title={failure.title}
        description={failure.description}
        details={failure.details}
        secondaryAction={{ retry: true, onClick: chat.reloadHistory }}
      />
    )
  }

  return (
    <>
      <UnifiedGroupChatView
        group={liveGroup}
        accountId={accountId}
        initialDraft={initialDraft}
        onDraftChange={saveDraft}
        messages={chat.messages}
        localBots={localBots}
        activeRuns={activeRuns}
        endedRuns={endedRuns}
        delegations={delegations}
        hasMore={chat.hasMore}
        loadingInitial={chat.loadingInitial}
        loadError={chat.loadError}
        onRetryLoad={chat.reloadHistory}
        loadingEarlier={chat.loadingEarlier}
        onLoadEarlier={chat.loadEarlier}
        hasOlderLoaded={chat.hasOlderLoaded}
        onTrimOlderHistory={chat.trimOlderHistory}
        onSend={chat.send}
        onRetry={chat.retry}
        onDiscard={chat.discard}
        onManageMembers={() => setManagingMembers(true)}
      />
      {managingMembers ? (
        <LazyBotGroupMembersDialog
          unifiedGroup={liveGroup}
          onClose={() => setManagingMembers(false)}
        />
      ) : null}
    </>
  )
}
