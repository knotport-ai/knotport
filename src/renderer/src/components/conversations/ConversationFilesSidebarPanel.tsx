// Right sidebar `Files` panel for People 1:1 DMs and unified Group chats.
// Shows what the chat shares and, separately, this device's own folder for it.
// Lazily provisions the conversation's scoped directory (`MEMORY.md`, `memory/`, `files/`) and
// opens files from the scoped explorer without changing the conversation.
import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { useCollaborationCapabilities } from '@/lib/collaboration/use-collaboration-capabilities'
import { useAppStore } from '@/store'
import type { DirectConversationView } from '../../../../shared/conversations/chat-view'
import {
  conversationScopeWorkspaceId,
  type ConversationScopeInfo
} from '../../../../shared/conversations/conversation-scope-types'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import { getChatClientStore } from '../people/chat-client-store'
import { contactDisplayName } from '../people/people-view-model'
import { usePeople } from '../people/use-people'
import FileExplorer from '../right-sidebar/file-explorer/panel/FileExplorer'
import type { TreeNode } from '../right-sidebar/file-explorer/tree/file-explorer-types'
import { openConversationFileTab } from './open-conversation-file-tab'
import { GroupSharedPanel, type SharedPanelMembership } from './shared/GroupSharedPanel'

export default function ConversationFilesSidebarPanel(): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const activeContactChat = useAppStore((s) => s.activeContactChat)
  const activeGroupChat = useAppStore((s) => s.activeGroupChat)
  const { snapshot: peopleSnapshot } = usePeople()
  const { accountId: chatAccountId, groups } = useUnifiedGroups()
  const peerConversation = useDirectConversation(
    activeView === 'contact-chat' ? (activeContactChat?.personId ?? null) : null
  )

  if (activeView === 'contact-chat' && activeContactChat) {
    const person =
      peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === activeContactChat.accountId
        ? peopleSnapshot.contacts.find((c) => c.id === activeContactChat.personId)
        : undefined
    return (
      <ConversationFiles
        key={`people:${activeContactChat.accountId}:${activeContactChat.personId}`}
        origin={{
          kind: 'people',
          accountId: activeContactChat.accountId,
          originId: activeContactChat.personId,
          conversationId: peerConversation?.id ?? null
        }}
        label={person ? contactDisplayName(person) : activeContactChat.personId}
        memoryTitle={person?.name}
        membership={{ active: true, owner: false, closed: peerConversation?.peerActive === false }}
      />
    )
  }

  if (activeView === 'group-chat' && activeGroupChat) {
    const { accountId, conversationId } = activeGroupChat
    const group = groups.find((entry) => entry.id === conversationId)
    const self = group?.members.find((member) => member.accountId === accountId)
    // Until this account's groups have loaded, a missing group says nothing about access.
    const active = group
      ? self?.membershipState !== 'removed' && self?.membershipState !== 'left'
      : chatAccountId !== accountId
    return (
      <ConversationFiles
        key={`group:${accountId}:${conversationId}`}
        origin={{ kind: 'group', accountId, originId: conversationId, conversationId }}
        label={group?.title ?? t('people.chat.groupFallback', 'Group')}
        memoryTitle={group?.title}
        membership={{
          active,
          owner: self?.role === 'owner',
          closed: Boolean(group?.closedAt)
        }}
      />
    )
  }

  return null
}

function useDirectConversation(personId: string | null): DirectConversationView | undefined {
  const store = getChatClientStore()
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return personId && snapshot.status === 'ready'
    ? snapshot.conversationsByPeer?.[personId]
    : undefined
}

type ConversationFilesProps = {
  origin: ConversationOrigin
  label: string
  /** Heads the memory Bots replying in this chat read, so never a contact's remark. */
  memoryTitle?: string
}

/** What the chat shares, beside the folder only this device has for it. */
function ConversationFiles({
  origin,
  label,
  memoryTitle,
  membership
}: ConversationFilesProps & { membership: SharedPanelMembership }): React.JSX.Element {
  const t = useTranslate()
  const capabilities = useCollaborationCapabilities(origin.accountId)
  const [segment, setSegment] = useState<'shared' | 'device'>('shared')
  const { conversationId } = origin
  const device = (
    <ConversationScopedFilesExplorer origin={origin} label={label} memoryTitle={memoryTitle} />
  )
  if (!conversationId || !capabilities || !(capabilities.documents || capabilities.files)) {
    return device
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs
        className="mx-2 mt-1"
        value={segment}
        onValueChange={(value) => setSegment(value === 'device' ? 'device' : 'shared')}
      >
        <TabsList
          size="sm"
          variant="line"
          aria-label={t('collaboration.shelf.segments', 'Files in this chat')}
        >
          <TabsTrigger value="shared">{t('collaboration.shelf.shared', 'Shared')}</TabsTrigger>
          <TabsTrigger value="device">
            {t('collaboration.shelf.onThisDevice', 'On this device')}
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {segment === 'shared' ? (
        <GroupSharedPanel
          origin={{ ...origin, conversationId }}
          kind={origin.kind === 'people' ? 'direct' : 'group'}
          title={label}
          membership={membership}
          capabilities={capabilities}
        />
      ) : (
        device
      )}
    </div>
  )
}

function ConversationScopedFilesExplorer({
  origin,
  label,
  memoryTitle
}: ConversationFilesProps): React.JSX.Element {
  const t = useTranslate()
  const { accountId, kind, originId: scopeId } = origin
  const [scope, setScope] = useState<ConversationScopeInfo | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setScope(null)
    setLoading(true)
    const ensure = window.api?.chat?.ensureScope
    if (!ensure) {
      setLoading(false)
      return
    }
    void ensure({ accountId, kind, scopeId, title: memoryTitle })
      .then((info) => {
        if (!cancelled && info.scopeDir) {
          setScope(info)
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [accountId, kind, scopeId, memoryTitle])

  const handleOpenScopedFile = useCallback(
    (node: TreeNode) => {
      if (scope?.scopeDir) {
        openConversationFileTab(origin, scope.scopeDir, node)
      }
    },
    [origin, scope]
  )

  if (loading) {
    return (
      <div
        data-conversation-files-loading=""
        className="flex flex-1 items-center justify-center gap-2 px-4 text-xs text-muted-foreground"
      >
        <Loader2 className="size-3.5 animate-spin" />
        <span>{t('people.sidebar.loadingFiles', 'Loading chat files…')}</span>
      </div>
    )
  }

  if (!scope?.scopeDir) {
    return (
      <div className="flex flex-1 items-center justify-center px-4 text-center text-xs text-muted-foreground">
        {t('people.sidebar.filesUnavailable', 'Files are unavailable for this conversation.')}
      </div>
    )
  }

  return (
    <div
      data-conversation-files-panel={scope.scopeKey}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <FileExplorer
        scopedRoot={{
          scopeId: conversationScopeWorkspaceId(kind, scopeId),
          rootPath: scope.scopeDir,
          label,
          onOpenFile: handleOpenScopedFile
        }}
      />
    </div>
  )
}
