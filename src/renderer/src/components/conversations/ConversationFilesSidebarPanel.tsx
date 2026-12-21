// Right sidebar `Files` panel for People 1:1 DMs and unified Group chats.
// Lazily provisions the conversation's scoped directory (`MEMORY.md`, `memory/`, `files/`) and
// opens files from the scoped explorer without changing the conversation.
import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  conversationScopeWorkspaceId,
  type ConversationScopeInfo
} from '../../../../shared/conversations/conversation-scope-types'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import { contactDisplayName } from '../people/people-view-model'
import { usePeople } from '../people/use-people'
import FileExplorer from '../right-sidebar/file-explorer/panel/FileExplorer'
import type { TreeNode } from '../right-sidebar/file-explorer/tree/file-explorer-types'
import { openConversationFileTab } from './open-conversation-file-tab'

export default function ConversationFilesSidebarPanel(): React.JSX.Element | null {
  const t = useTranslate()
  const activeView = useAppStore((s) => s.activeView)
  const activeContactChat = useAppStore((s) => s.activeContactChat)
  const activeGroupChat = useAppStore((s) => s.activeGroupChat)
  const { snapshot: peopleSnapshot } = usePeople()
  const { groups } = useUnifiedGroups()

  if (activeView === 'contact-chat' && activeContactChat) {
    const person =
      peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === activeContactChat.accountId
        ? peopleSnapshot.contacts.find((c) => c.id === activeContactChat.personId)
        : undefined
    const label = person ? contactDisplayName(person) : activeContactChat.personId
    return (
      <ConversationScopedFilesExplorer
        key={`people:${activeContactChat.accountId}:${activeContactChat.personId}`}
        origin={{
          kind: 'people',
          accountId: activeContactChat.accountId,
          originId: activeContactChat.personId
        }}
        label={label}
        memoryTitle={person?.name}
      />
    )
  }

  if (activeView === 'group-chat' && activeGroupChat) {
    const group = groups.find((entry) => entry.id === activeGroupChat.conversationId)
    return (
      <ConversationScopedFilesExplorer
        key={`group:${activeGroupChat.accountId}:${activeGroupChat.conversationId}`}
        origin={{
          kind: 'group',
          accountId: activeGroupChat.accountId,
          originId: activeGroupChat.conversationId,
          conversationId: activeGroupChat.conversationId
        }}
        label={group?.title ?? t('people.chat.groupFallback', 'Group')}
        memoryTitle={group?.title}
      />
    )
  }

  return null
}

function ConversationScopedFilesExplorer({
  origin,
  label,
  memoryTitle
}: {
  origin: ConversationOrigin
  label: string
  /** Heads the memory Bots replying in this chat read, so never a contact's remark. */
  memoryTitle?: string
}): React.JSX.Element {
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
