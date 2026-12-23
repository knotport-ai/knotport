import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { MessageSquarePlus, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import MonacoEditor from '@/components/editor/monaco/MonacoEditor'
import type { CollaborationApi } from '../../../../../preload/api/collaboration/collaboration-bridge'
import type {
  CollaborationDocument,
  CollaborationDocumentAnchor,
  CollaborationDocumentTarget
} from '../../../../../shared/conversations/collaboration-document-wire'
import {
  bindDocumentMonaco,
  type DocumentEditorBinding,
  type DocumentSelection
} from './document-monaco-binding'
import { DocumentPeople } from './DocumentPeople'
import { DocumentPreview, DocumentRevisionView } from './DocumentReadView'
import { ReadingReviewToggle } from '@/components/reading-prose/ReadingReviewToggle'
import { DocumentReplica } from './document-replica'
import { DocumentAccessDialog } from './DocumentAccessDialog'
import { DocumentComments } from './DocumentComments'
import { DocumentFooter, documentSyncLabel } from './DocumentFooter'
import { DocumentHistory, type DocumentRevisionPreview } from './DocumentHistory'
import { useDocumentBotFlow } from './DocumentInlineBotPortal'
import { BotBadgeAvatar } from './DocumentSuggestionRow'
import { useSuggestionBots } from './document-suggestion-bots'
import { resolveDocumentAnchor, reviseDocumentText } from './document-yjs'
import { useDocumentComments } from './use-document-comments'
import { useDocumentPresence } from './use-document-presence'

const nothing = (): void => {}
type SharedDocumentProps = {
  api: CollaborationApi
  target: CollaborationDocumentTarget
  account: string
  /** Leaves the no-access state, the only thing left to do there. */
  onClose: () => void
  onTitle?: (title: string) => void
}

export function SharedDocumentScreen(props: SharedDocumentProps): React.JSX.Element {
  const { api, account, target } = props
  const t = useTranslate()
  const [replica, setReplica] = useState<DocumentReplica | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const session = new DocumentReplica(api.documents, target, account)
    setReplica(session)
    session.start()
    return () => session.dispose()
  }, [api, account, attempt, target])
  if (!replica) {
    return (
      <p role="status" className="p-4 text-settings-caption text-muted-foreground">
        {t('collaboration.documents.opening', 'Opening doc…')}
      </p>
    )
  }
  return (
    <SharedDocument
      {...props}
      replica={replica}
      onDiscard={() => setAttempt((value) => value + 1)}
    />
  )
}

type OpenDocumentProps = SharedDocumentProps & { replica: DocumentReplica; onDiscard: () => void }

function SharedDocument(props: OpenDocumentProps): React.JSX.Element {
  const { account, api, onClose, onDiscard, onTitle, replica, target } = props
  const t = useTranslate()
  const state = useSyncExternalStore(replica.subscribe, replica.getSnapshot, replica.getSnapshot)
  const { document } = state
  const title = document?.title
  useEffect(() => {
    if (title) {
      onTitle?.(title)
    }
  }, [onTitle, title])
  return (
    <section
      data-shared-document={target.documentId}
      className="compact-type-scale @container flex h-full min-h-0 min-w-0 flex-1 flex-col text-settings-body"
    >
      {document ? (
        <DocumentEditor {...props} document={document} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-3 text-muted-foreground">
          <p role="status" data-document-sync={state.phase}>
            {documentSyncLabel(state, t)}
          </p>
          {state.phase === 'blocked' ? (
            <Button type="button" size="xs" variant="ghost" onClick={onClose}>
              {t('collaboration.documents.closeTab', 'Close tab')}
            </Button>
          ) : null}
        </div>
      )}
      <DocumentFooter
        state={state}
        onDiscard={() => {
          void api.documents.drafts.discard({ ...target, accountId: account }).then(onDiscard)
        }}
      />
    </section>
  )
}

/** Unmounts with the doc's record, so a lost doc takes its text, comments and drafts off screen. */
function DocumentEditor({
  api,
  account,
  target,
  replica,
  document
}: OpenDocumentProps & { document: CollaborationDocument }): React.JSX.Element {
  const t = useTranslate()
  const state = useSyncExternalStore(replica.subscribe, replica.getSnapshot, replica.getSnapshot)
  const [tab, setTab] = useState('document')
  const [preview, setPreview] = useState(false)
  const [selection, setSelection] = useState<DocumentSelection | null>(null)
  const [revision, setRevision] = useState<DocumentRevisionPreview | null>(null)
  const [access, setAccess] = useState<CollaborationDocument | null>(null)
  const [limit, setLimit] = useState(false)
  const [portalNodes, setPortalNodes] = useState<{
    inlineZone: HTMLDivElement | null
    selectionWidget: HTMLDivElement | null
  }>({ inlineZone: null, selectionWidget: null })
  const binding = useRef<DocumentEditorBinding | null>(null)
  const pendingReveal = useRef<CollaborationDocumentAnchor | null>(null)
  const { permissions } = document
  const live = state.phase === 'up-to-date'
  const editable = permissions.write && (live || state.phase === 'offline')
  const ready = live && state.queued === 0
  // A person whose edit access was withdrawn can still comment on the text everyone sees.
  const canComment = permissions.comment && (ready || state.phase === 'blocked')
  const canEdit = useRef(editable)
  useEffect(() => {
    canEdit.current = editable
  }, [editable])

  const review = useMemo(
    () => ({ api: api.documents, account, target }),
    [api.documents, account, target]
  )
  const comments = useDocumentComments(review)
  const bots = useSuggestionBots(
    target.spaceId,
    account,
    t('collaboration.documents.defaultAgent', 'My default agent')
  )
  const peers = useDocumentPresence(api.documents, target, account, live, selection?.anchor ?? null)
  useEffect(() => {
    binding.current?.showPresence(peers ?? [])
  }, [peers])

  const text = replica.markdown
  const undo = replica.undo
  const applySuggestion = (before: DocumentSelection, replacement: string): boolean => {
    const offsets = resolveDocumentAnchor(text, before.anchor)
    if (!editable || !offsets || text.toString().slice(...offsets) !== before.text) {
      return false
    }
    // Its own undo step, and this person's own edit.
    undo.stopCapturing()
    reviseDocumentText(text, offsets[0], before.text, replacement)
    undo.stopCapturing()
    return true
  }

  const selected = selection?.text ? selection : null
  const botFlow = useDocumentBotFlow({
    review,
    binding,
    portalNodes,
    text,
    bots,
    permissionsWrite: permissions.write,
    phase: state.phase,
    editable,
    ready,
    canComment,
    preview,
    revisionOpen: revision !== null,
    selected,
    onSelect: setSelection,
    onOpenComments: () => setTab('comments'),
    onClearRevision: () => setRevision(null),
    onApply: applySuggestion
  })

  const marks = useMemo(
    () => ({
      comments: comments.items.flatMap(({ anchor, authorAccountId }) =>
        anchor ? [{ anchor, authorAccountId }] : []
      ),
      suggestion: botFlow.activeAnchor
    }),
    [comments.items, botFlow.activeAnchor]
  )
  const latest = useRef({ marks, peers })
  useEffect(() => {
    latest.current = { marks, peers }
    binding.current?.showMarks(marks)
  }, [marks, peers])

  const bindModel = useCallback<
    NonNullable<React.ComponentProps<typeof MonacoEditor>['bindModel']>
  >(
    (editor) => {
      const connection = bindDocumentMonaco({
        editor,
        text,
        undo,
        canEdit: () => canEdit.current,
        onSelection: (next) => {
          setSelection(next)
          setLimit(false)
        },
        onLimit: () => setLimit(true)
      })
      binding.current = connection
      setPortalNodes({
        inlineZone: connection.inlineZoneNode,
        selectionWidget: connection.selectionWidgetNode
      })
      connection.showPresence(latest.current.peers ?? [])
      connection.showMarks(latest.current.marks)
      if (pendingReveal.current) {
        connection.reveal(pendingReveal.current)
        pendingReveal.current = null
      }
      return () => {
        connection.dispose()
        binding.current = null
        setPortalNodes({ inlineZone: null, selectionWidget: null })
      }
    },
    [text, undo]
  )

  const reveal = (anchor: CollaborationDocumentAnchor): void => {
    if (preview || revision) {
      pendingReveal.current = anchor
      setPreview(false)
      setRevision(null)
    } else {
      binding.current?.reveal(anchor)
    }
  }
  const fileId = `shared-document:${account}:${target.spaceId}:${target.documentId}`
  const canShowBotAction = permissions.write && bots.length > 0 && !preview && !revision

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5">
        <Tabs
          value={tab}
          onValueChange={(value) => {
            setTab(value)
            setRevision(null)
          }}
        >
          <TabsList
            size="sm"
            variant="line"
            aria-label={t('collaboration.documents.documentTabs', 'Doc views')}
          >
            <TabsTrigger value="document">
              {t('collaboration.documents.document', 'Doc')}
            </TabsTrigger>
            <TabsTrigger value="comments">
              {t('collaboration.documents.comments', 'Comments')}
            </TabsTrigger>
            <TabsTrigger value="history">
              {t('collaboration.documents.history', 'History')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex flex-wrap items-center gap-1">
          {preview && !revision ? <ReadingReviewToggle /> : null}
          {selected && canComment ? (
            <Button type="button" size="xs" variant="ghost" onClick={() => setTab('comments')}>
              <MessageSquarePlus aria-hidden />
              {t('collaboration.documents.commentSelectionAction', 'Comment')}
            </Button>
          ) : null}
          {canShowBotAction ? (
            <Button
              type="button"
              size="xs"
              variant={botFlow.botActive ? 'secondary' : 'ghost'}
              data-toolbar-ask-bot=""
              disabled={!ready}
              title={botFlow.botTooltip}
              onClick={botFlow.openBotEntry}
            >
              <BotBadgeAvatar bot={botFlow.activeBot} size="xs" />
              <span>{t('collaboration.documents.askBot', 'Ask Bot')}</span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              botFlow.closeBotFlow()
              setPreview((value) => !value)
              setSelection(null)
              setRevision(null)
            }}
          >
            {preview
              ? t('collaboration.documents.source', 'Markdown')
              : t('collaboration.documents.preview', 'Preview')}
          </Button>
          {permissions.manage && live ? (
            <Button type="button" size="xs" variant="ghost" onClick={() => setAccess(document)}>
              <Settings2 aria-hidden />
              {t('collaboration.documents.manageAccess', 'Doc access')}
            </Button>
          ) : null}
          <DocumentPeople peers={peers} conversationId={target.spaceId} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col border-t border-settings-divider @2xl:flex-row">
        <div className="relative min-h-28 min-w-0 flex-1 overflow-hidden">
          {revision ? (
            <DocumentRevisionView
              revision={revision}
              review={review}
              canRestore={editable && ready}
              onClose={() => setRevision(null)}
              onRestored={() => {
                setRevision(null)
                replica.wake()
              }}
            />
          ) : preview ? (
            <DocumentPreview text={text} />
          ) : (
            <MonacoEditor
              fileId={fileId}
              filePath={`${fileId}.md`}
              relativePath={`${target.documentId}.md`}
              viewStateKey={fileId}
              content=""
              language="markdown"
              readOnly={!editable}
              onContentChange={nothing}
              onSave={nothing}
              bindModel={bindModel}
            />
          )}
          {botFlow.portal}
        </div>
        {tab !== 'document' ? (
          <aside className="max-h-56 shrink-0 overflow-auto border-t border-settings-divider scrollbar-sleek @2xl:max-h-none @2xl:w-72 @2xl:border-s @2xl:border-t-0">
            {tab === 'comments' ? (
              <DocumentComments
                comments={comments}
                canComment={canComment}
                anchor={selected?.anchor}
                text={text}
                reveal={reveal}
              />
            ) : (
              <DocumentHistory
                {...review}
                canEdit={editable && ready}
                sequence={state.latestSequence}
                previewId={revision?.revisionId ?? null}
                onPreview={(next) => {
                  botFlow.closeBotFlow()
                  setRevision(next)
                }}
              />
            )}
          </aside>
        ) : null}
      </div>
      {limit ? (
        <p className="px-3 py-1 text-settings-caption text-destructive" role="alert">
          {t('collaboration.documents.sizeLimit', 'This edit is larger than a doc can hold.')}
        </p>
      ) : null}
      {permissions.manage && access ? (
        <DocumentAccessDialog
          api={api}
          account={account}
          document={access}
          open
          close={() => setAccess(null)}
          onChanged={() => replica.wake()}
        />
      ) : null}
    </>
  )
}
