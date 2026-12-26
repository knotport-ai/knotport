import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Columns2, FileText, Globe, Loader2, TerminalSquare } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { DuotoneAlertTriangle } from '@/components/icons/duotone-icons'
import { AgentTypeIcon } from '@/components/agent/icons/agent-type-icon'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { NativeChatComposerEditorOwner } from '@/components/native-chat/composer/editor/native-chat-composer-editor-owner'
import { NativeChatHostOutageOwner } from '@/components/native-chat/host-access/native-chat-host-outage-owner'
import NativeChatView from '@/components/native-chat/NativeChatView'
import { NativeChatPaneLifetime } from '@/components/native-chat/pane/ownership/native-chat-pane-lifetime'
import { NativeChatViewTabContext } from '@/components/native-chat/pane/ownership/native-chat-view-memory'
import { PaneCard } from '@/components/tab-group/panel/PaneCard'
import { tabGroupPaneFrameAttributes } from '@/components/tab-group/panel/tab-group-frame'
import {
  associatedConversationPaneKey,
  takePendingConversationPaneFlash
} from '@/components/terminal-pane/input/focus/focused-pane-rim-flash'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import {
  conversationOriginKey,
  type ConversationAssociatedTab,
  type ConversationOrigin
} from '@/store/slices/ui/conversation-associated-tabs'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'

const EMPTY_ASSOCIATED_TABS: readonly ConversationAssociatedTab[] = []
const SharedDocumentScreen = lazy(() =>
  import('@/components/collaboration/documents/SharedDocumentScreen').then((module) => ({
    default: module.SharedDocumentScreen
  }))
)
const EditorPanel = lazy(() => import('@/components/editor/EditorPanel'))

/** Returns the active associated tab for a People DM or Group conversation, or null when showing the primary chat. */
export function useActiveConversationAssociatedTab(
  origin: Pick<ConversationOrigin, 'kind' | 'accountId' | 'originId'> | null
): ConversationAssociatedTab | null {
  const originKey = origin ? conversationOriginKey(origin) : ''
  const associatedTabs = useAppStore(
    (s) =>
      (originKey ? s.conversationAssociatedTabsByKey[originKey] : undefined) ??
      EMPTY_ASSOCIATED_TABS
  )
  const activeId = useAppStore((s) =>
    originKey ? (s.activeAssociatedTabByConversation[originKey] ?? null) : null
  )
  return activeId ? (associatedTabs.find((entry) => entry.id === activeId) ?? null) : null
}

/** Returns whether an associated tab should be rendered through the workbench surface rather than inline structured chat. */
export function associatedTabUsesWorkbench(tab: ConversationAssociatedTab): boolean {
  if (tab.source === 'file') {
    return false
  }
  if (tab.kind !== 'agent-chat') {
    return true
  }
  return tab.sessionId === null && tab.tabId !== null
}

export function openAssociatedTabInWorkspace(tab: ConversationAssociatedTab): void {
  if (tab.source === 'file') {
    return
  }
  const state = useAppStore.getState()
  if (tab.worktreeId) {
    state.setActiveWorktree(tab.worktreeId)
  }
  if (tab.kind === 'browser' && tab.tabId) {
    state.setActiveBrowserTab(tab.tabId, tab.worktreeId)
    state.setActiveTabType('browser', tab.worktreeId)
  } else if (tab.kind === 'editor' && tab.tabId) {
    state.setActiveFile(tab.tabId)
    state.setActiveTabType('editor', tab.worktreeId)
  } else if (tab.tabId) {
    state.setActiveTab(tab.tabId)
    state.setActiveTabType(tab.sessionId ? 'agent-session' : 'terminal', tab.worktreeId)
  }
  state.setActiveView('terminal')
}

export function ConversationAssociatedTabPane({
  tab,
  originTitle,
  onBackToConversation
}: {
  tab: ConversationAssociatedTab
  originTitle: string
  onBackToConversation?: () => void
}): React.JSX.Element | null {
  const handleBack =
    onBackToConversation ??
    (() => {
      useAppStore.getState().selectConversationAssociatedTab(
        {
          kind: tab.originKind,
          accountId: tab.accountId,
          originId: tab.originId,
          conversationId: tab.conversationId
        },
        null
      )
    })
  const t = useTranslate()
  const bots = useBots()
  const linkedBot = useMemo(
    () =>
      tab.botId
        ? (bots.find(
            (candidate) =>
              candidate.id === tab.botId && (!tab.botHostId || candidate.hostId === tab.botHostId)
          ) ?? null)
        : null,
    [bots, tab.botHostId, tab.botId]
  )

  const paneCardRef = useRef<HTMLDivElement | null>(null)
  const paneKey = associatedConversationPaneKey(tab.id)
  const usesWorkbench = associatedTabUsesWorkbench(tab)

  useLayoutEffect(() => {
    if (!usesWorkbench && paneCardRef.current) {
      takePendingConversationPaneFlash(paneKey, paneCardRef.current)
    }
  })

  useEffect(() => {
    if (!usesWorkbench) {
      return
    }
    const state = useAppStore.getState()
    if (tab.worktreeId && state.activeWorktreeId !== tab.worktreeId) {
      state.setActiveWorktree(tab.worktreeId)
    }
    if (tab.kind === 'browser' && tab.tabId) {
      state.setActiveBrowserTab(tab.tabId, tab.worktreeId)
      state.setActiveTabType('browser', tab.worktreeId)
    } else if (tab.kind === 'editor' && tab.tabId) {
      state.setActiveFile(tab.tabId)
      state.setActiveTabType('editor', tab.worktreeId)
    } else if (tab.tabId) {
      state.setActiveTab(tab.tabId)
      state.setActiveTabType('terminal', tab.worktreeId)
    }
  }, [tab.kind, tab.tabId, tab.worktreeId, usesWorkbench])

  const hostId = tab.botHostId ?? LOCAL_EXECUTION_HOST_ID
  const target = useMemo(() => structuredAgentSessionTargetForHost(hostId), [hostId])
  const resolvedTabId =
    tab.tabId ?? (tab.sessionId ? structuredAgentSessionTabId(tab.sessionId) : tab.id)
  const viewTab = useMemo(
    () => ({
      tabId: resolvedTabId,
      worktreeId: tab.worktreeId,
      conversation: `${hostId}:${tab.sessionId ?? tab.id}`
    }),
    [hostId, resolvedTabId, tab.id, tab.sessionId, tab.worktreeId]
  )

  if (tab.kind === 'document') {
    return (
      <PaneCard
        key={paneKey}
        {...tabGroupPaneFrameAttributes(false)}
        cardRef={paneCardRef}
        data-conversation-pane-key={paneKey}
        data-conversation-associated-pane={tab.id}
      >
        <SharedDocumentPane tab={tab} originTitle={originTitle} onBack={handleBack} />
      </PaneCard>
    )
  }

  if (tab.source === 'file') {
    return (
      <PaneCard
        {...tabGroupPaneFrameAttributes(false)}
        cardRef={paneCardRef}
        data-conversation-pane-key={paneKey}
      >
        <Suspense
          fallback={
            <div className="flex flex-1 flex-col gap-3 p-6" role="status" aria-busy="true">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-5/6" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          }
        >
          <EditorPanel activeFileId={tab.tabId} />
        </Suspense>
      </PaneCard>
    )
  }

  // Workbench-backed tabs (Terminal / Browser / Editor / TUI terminal) render inside TerminalWorkbenchContainer.
  if (usesWorkbench) {
    return null
  }

  const badgeText =
    tab.source === 'handoff'
      ? t('conversations.associatedTab.handoffBadge', 'Handoff')
      : tab.inheritedContext
        ? t('conversations.associatedTab.inheritedBadge', 'Inherited context')
        : t('conversations.associatedTab.freshBadge', 'Fresh chat')

  return (
    <PaneCard
      key={paneKey}
      {...tabGroupPaneFrameAttributes(false)}
      cardRef={paneCardRef}
      data-conversation-pane-key={paneKey}
      data-conversation-associated-pane={tab.id}
    >
      <div className="flex h-full min-h-0 flex-col">
        <div
          data-conversation-associated-header=""
          className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border/50 bg-muted/20 px-3 text-xs"
        >
          <div data-pane-side="start" className="flex min-w-0 items-center gap-1.5">
            <BackToConversationButton originTitle={originTitle} onBack={handleBack} />
            {linkedBot ? (
              <BotAvatar bot={linkedBot} className="size-4 shrink-0 rounded-[4px] text-3xs" />
            ) : tab.agent ? (
              <AgentTypeIcon agentType={tab.agent} size={13} className="shrink-0" />
            ) : tab.kind === 'terminal' ? (
              <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
            ) : tab.kind === 'browser' ? (
              <Globe className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <FileText className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 truncate font-medium text-foreground">{tab.title}</span>
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {badgeText}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost-muted"
            size="xs"
            data-pane-side="end"
            className="shrink-0"
            onClick={() => openAssociatedTabInWorkspace(tab)}
          >
            <Columns2 className="size-3" />
            {t('conversations.associatedTab.openInWorkspace', 'Open in workspace')}
          </Button>
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col">
          {tab.sessionId && tab.agent && target ? (
            <NativeChatViewTabContext value={viewTab}>
              <NativeChatPaneLifetime key={`${hostId}:${tab.sessionId}`} isVisible>
                <NativeChatHostOutageOwner target={target}>
                  <NativeChatComposerEditorOwner>
                    <Suspense fallback={null}>
                      <NativeChatView
                        mode="structured"
                        tabId={resolvedTabId}
                        sessionId={tab.sessionId}
                        agent={tab.agent}
                        isVisible
                        isFocusedGroup
                        target={target}
                      />
                    </Suspense>
                  </NativeChatComposerEditorOwner>
                </NativeChatHostOutageOwner>
              </NativeChatPaneLifetime>
            </NativeChatViewTabContext>
          ) : (
            <AssociatedTabStartingState title={tab.title} />
          )}
        </div>
      </div>
    </PaneCard>
  )
}

const ASSOCIATED_TAB_START_TIMEOUT_MS = 20_000

function AssociatedTabStartingState({ title }: { title: string }): React.JSX.Element {
  const t = useTranslate()
  const [attempt, setAttempt] = useState(0)
  const [timedOut, setTimedOut] = useState(false)

  useEffect(() => {
    setTimedOut(false)
    const timer = window.setTimeout(() => setTimedOut(true), ASSOCIATED_TAB_START_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [attempt, title])

  if (timedOut) {
    return (
      <EmptyState
        size="page"
        kind="failed"
        picture={<DuotoneAlertTriangle size={48} />}
        title={t('emptyState.associatedTab.startFailed', 'Couldn’t start {{title}}', { title })}
        description={t(
          'emptyState.associatedTab.startFailedDescription',
          'The chat didn’t start. Your conversation is unchanged.'
        )}
        secondaryAction={{
          label: t('emptyState.retry', 'Try again'),
          retry: true,
          onClick: () => setAttempt((n) => n + 1)
        }}
        surfaceVar="var(--chat-canvas)"
      />
    )
  }

  return (
    <div
      role="status"
      aria-busy="true"
      className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground"
    >
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
      <span>
        {t('conversations.associatedTab.startingSession', 'Starting {{title}}…', { title })}
      </span>
    </div>
  )
}

function BackToConversationButton({
  originTitle,
  onBack
}: {
  originTitle: string
  onBack: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="icon-xs"
      aria-label={t('conversations.associatedTab.backToChat', 'Back to {{name}}', {
        name: originTitle
      })}
      onClick={onBack}
      className="shrink-0"
    >
      <ArrowLeft className="size-3.5" />
    </Button>
  )
}

function SharedDocumentPane({
  tab,
  originTitle,
  onBack
}: {
  tab: ConversationAssociatedTab
  originTitle: string
  onBack: () => void
}): React.JSX.Element {
  const { accountId, conversationId, id, originId, originKind, tabId, title } = tab
  const originKey = conversationOriginKey({ kind: originKind, accountId, originId })
  const target = useMemo(
    () => (conversationId && tabId ? { spaceId: conversationId, documentId: tabId } : null),
    [conversationId, tabId]
  )
  const onTitle = useCallback(
    (next: string) => {
      if (next !== title) {
        useAppStore.getState().renameConversationAssociatedTab(originKey, id, next)
      }
    },
    [id, originKey, title]
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        data-conversation-associated-header=""
        data-pane-side="start"
        className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border/50 bg-muted/20 px-3 text-xs"
      >
        <BackToConversationButton originTitle={originTitle} onBack={onBack} />
        <FileText className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate font-medium text-foreground">{title}</span>
      </div>
      {target && window.api?.collaboration ? (
        <Suspense fallback={null}>
          <SharedDocumentScreen
            key={target.documentId}
            api={window.api.collaboration}
            target={target}
            account={accountId}
            onTitle={onTitle}
            onClose={() => useAppStore.getState().closeConversationAssociatedTab(originKey, id)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
