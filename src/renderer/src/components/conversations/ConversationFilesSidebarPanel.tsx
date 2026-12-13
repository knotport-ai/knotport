// Right sidebar `Files` panel for People 1:1 DMs and unified Group chats.
// Lazily provisions the conversation's scoped directory (`MEMORY.md`, `memory/`, `files/`) and
// mounts Knotport's existing `FileExplorer` rooted at that folder, with inline file preview/open
// and full right-click actions including `Share to Knotport Network…`.
import { ArrowLeft, ExternalLink, FileText, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  conversationScopeWorkspaceId,
  type ConversationScopeInfo,
  type ConversationScopeKind
} from '../../../../shared/conversations/conversation-scope-types'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import { contactDisplayName } from '../people/people-view-model'
import { usePeople } from '../people/use-people'
import FileExplorer from '../right-sidebar/file-explorer/panel/FileExplorer'
import type { TreeNode } from '../right-sidebar/file-explorer/tree/file-explorer-types'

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
        accountId={activeContactChat.accountId}
        kind="people"
        scopeId={activeContactChat.personId}
        label={label}
      />
    )
  }

  if (activeView === 'group-chat' && activeGroupChat) {
    const group = groups.find((entry) => entry.id === activeGroupChat.conversationId)
    return (
      <ConversationScopedFilesExplorer
        key={`group:${activeGroupChat.accountId}:${activeGroupChat.conversationId}`}
        accountId={activeGroupChat.accountId}
        kind="group"
        scopeId={activeGroupChat.conversationId}
        label={group?.title ?? t('people.chat.groupFallback', 'Group')}
      />
    )
  }

  return null
}

function ConversationScopedFilesExplorer({
  accountId,
  kind,
  scopeId,
  label
}: {
  accountId: string
  kind: ConversationScopeKind
  scopeId: string
  label: string
}): React.JSX.Element {
  const t = useTranslate()
  const [scope, setScope] = useState<ConversationScopeInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [previewNode, setPreviewNode] = useState<TreeNode | null>(null)
  const [previewContent, setPreviewContent] = useState<string | null>(null)
  const [previewBinary, setPreviewBinary] = useState(false)
  const [previewLoading, setPreviewLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setScope(null)
    setPreviewNode(null)
    setLoading(true)
    const ensure = window.api?.chat?.ensureScope
    if (!ensure) {
      setLoading(false)
      return
    }
    void ensure({ accountId, kind, scopeId, title: label })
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
  }, [accountId, kind, scopeId, label])

  const handleOpenScopedFile = useCallback((node: TreeNode) => {
    setPreviewNode(node)
    setPreviewContent(null)
    setPreviewBinary(false)
    setPreviewLoading(true)
    void window.api?.fs
      ?.readFile({ filePath: node.path })
      .then((result) => {
        if (!result || result.isBinary) {
          setPreviewBinary(true)
          setPreviewContent(null)
        } else {
          setPreviewBinary(false)
          setPreviewContent(result.content ?? '')
        }
      })
      .catch(() => {
        setPreviewBinary(true)
        setPreviewContent(null)
      })
      .finally(() => {
        setPreviewLoading(false)
      })
  }, [])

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

  if (previewNode) {
    return (
      <div
        data-conversation-file-preview={previewNode.relativePath}
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-2.5 py-2">
          <Button type="button" variant="ghost" size="xs" onClick={() => setPreviewNode(null)}>
            <ArrowLeft className="size-3.5" />
            <span className="truncate">{previewNode.name}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('people.sidebar.openExternally', 'Open in default app')}
            onClick={() => void window.api?.shell?.openPath(previewNode.path, 'local')}
          >
            <ExternalLink className="size-3.5" />
          </Button>
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-3">
          {previewLoading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t('common.loading', 'Loading…')}</span>
            </div>
          ) : previewBinary ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-xs text-muted-foreground">
              <FileText className="size-5 opacity-70" />
              <span>
                {t('people.sidebar.binaryPreview', 'Binary file cannot be previewed inline.')}
              </span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void window.api?.shell?.openPath(previewNode.path, 'local')}
              >
                {t('people.sidebar.openExternally', 'Open in default app')}
              </Button>
            </div>
          ) : (
            <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-foreground">
              {previewContent}
            </pre>
          )}
        </div>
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
