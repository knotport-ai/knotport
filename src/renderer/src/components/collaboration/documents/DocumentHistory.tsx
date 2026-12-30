import { useCallback, useState } from 'react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Input } from '@/components/ui/input'
import { LoadArea, type LoadAreaStatus } from '@/components/ui/LoadArea'
import { Skeleton } from '@/components/ui/skeleton'
import { DuotoneAlertTriangle, DuotoneHistory } from '@/components/icons/duotone-icons'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { CollaborationDocumentRevision } from '../../../../../shared/conversations/collaboration-document-wire'
import { documentReviewTime, type DocumentReviewContext } from './document-review'
import { useDocumentReviewRefresh } from './use-document-review-refresh'

export type DocumentRevisionPreview = CollaborationDocumentRevision & {
  markdown: string
  /** The latest edit when the preview opened; restoring over newer ones must be refused. */
  reviewedSequence: string
}

function mergeRevisions(
  first: readonly CollaborationDocumentRevision[],
  rest: readonly CollaborationDocumentRevision[]
): CollaborationDocumentRevision[] {
  return [...new Map([...first, ...rest].map((item) => [item.revisionId, item])).values()]
}

export function DocumentHistory({
  api,
  account,
  target,
  canEdit,
  sequence,
  previewId,
  onPreview
}: DocumentReviewContext & {
  canEdit: boolean
  sequence: string
  previewId: string | null
  onPreview: (preview: DocumentRevisionPreview) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [revisions, setRevisions] = useState<CollaborationDocumentRevision[]>([])
  const [loadStatus, setLoadStatus] = useState<LoadAreaStatus>('loading')
  const [retrying, setRetrying] = useState(false)
  const [next, setNext] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(
    async (current: () => boolean): Promise<void> => {
      try {
        const result = await api.revisions(target, account)
        if (!current()) {
          return
        }
        if (result.ok) {
          setRevisions((known) => mergeRevisions(result.value.items, known))
          setNext((cursor) => cursor ?? result.value.nextCursor)
          setLoadStatus('ready')
        } else {
          setLoadStatus((prev) => (prev === 'ready' ? 'ready' : 'failed'))
        }
      } catch (err) {
        console.error('[document-history] revisions failed', err)
        if (!current()) {
          return
        }
        setLoadStatus((prev) => (prev === 'ready' ? 'ready' : 'failed'))
      }
    },
    [account, api, target]
  )
  useDocumentReviewRefresh(api, account, refresh)

  const retryLoad = useCallback(() => {
    setRetrying(true)
    void api
      .revisions(target, account)
      .then((result) => {
        if (result.ok) {
          setRevisions((known) => mergeRevisions(result.value.items, known))
          setNext((cursor) => cursor ?? result.value.nextCursor)
          setLoadStatus('ready')
        } else {
          setLoadStatus('failed')
        }
      })
      .catch((err) => {
        console.error('[document-history] retry revisions failed', err)
        setLoadStatus('failed')
      })
      .finally(() => {
        setRetrying(false)
      })
  }, [account, api, target])

  const save = async (): Promise<void> => {
    if (!name?.trim()) {
      return
    }
    setBusy(true)
    const result = await api.createRevision(
      {
        ...target,
        name,
        operationId: createNonSecureContextUuid(),
        expectedLatestSequence: sequence
      },
      account
    )
    setBusy(false)
    if (result.ok) {
      setError(null)
      setName(null)
      setRevisions((known) => mergeRevisions([result.value], known))
    } else {
      setError(
        t(
          'collaboration.documents.historyConflict',
          'The version could not be saved. Review the current text and try again.'
        )
      )
    }
  }

  const open = async (revision: CollaborationDocumentRevision): Promise<void> => {
    const result = await api.getRevision({ ...target, revisionId: revision.revisionId }, account)
    if (result.ok) {
      setError(null)
      onPreview({ ...result.value, reviewedSequence: sequence })
    } else {
      setError(t('collaboration.documents.versionUnavailable', 'This version could not be opened.'))
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-2 p-3">
      <div className="flex min-h-6 items-center justify-between gap-2">
        <h3 className="text-settings-body font-semibold">
          {t('collaboration.documents.versions', 'Versions')}
        </h3>
        {canEdit && name === null ? (
          <Button type="button" size="xs" variant="ghost" onClick={() => setName('')}>
            {t('collaboration.documents.saveVersion', 'Save version')}
          </Button>
        ) : null}
      </div>
      {canEdit && name !== null ? (
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <Input
            autoFocus
            density="compact"
            aria-label={t('collaboration.documents.versionName', 'Version name')}
            placeholder={t('collaboration.documents.versionName', 'Version name')}
            value={name}
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                setName(null)
              }
            }}
            className="min-w-0 flex-1"
          />
          <Button type="submit" size="xs" variant="ghost" disabled={busy || !name.trim()}>
            {t('collaboration.documents.save', 'Save')}
          </Button>
          <Button type="button" size="xs" variant="ghost" onClick={() => setName(null)}>
            {t('collaboration.documents.cancel', 'Cancel')}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-settings-caption text-destructive">
          {error}
        </p>
      ) : null}
      <LoadArea
        status={revisions.length > 0 ? 'ready' : loadStatus}
        loadingLabel={t('emptyState.documents.loadingVersions', 'Loading versions')}
        skeleton={
          <div className="space-y-2 py-1">
            <Skeleton shape="control" className="h-9 w-full" />
            <Skeleton shape="control" className="h-9 w-full" />
            <Skeleton shape="control" className="h-9 w-4/5" />
          </div>
        }
        failed={
          <EmptyState
            size="card"
            kind="failed"
            picture={<DuotoneAlertTriangle size={22} />}
            title={t('emptyState.documents.versionsLoadFailed', 'Couldn’t load versions')}
            primaryAction={{
              label: t('emptyState.retry', 'Try again'),
              retry: true,
              busy: retrying,
              onClick: retryLoad
            }}
          />
        }
      >
        {revisions.length === 0 ? (
          <EmptyState
            size="card"
            kind="first-use"
            picture={<DuotoneHistory size={22} />}
            title={t('emptyState.documents.noVersions', 'No versions yet')}
            primaryAction={
              canEdit
                ? {
                    label: t('collaboration.documents.saveVersion', 'Save version'),
                    onClick: () => setName('')
                  }
                : undefined
            }
          />
        ) : null}
        <ul className="-mx-1.5 flex flex-col">
          {revisions.map((revision) => (
            <li key={revision.revisionId}>
              <button
                type="button"
                aria-pressed={previewId === revision.revisionId}
                className={cn(
                  'grid w-full gap-0.5 rounded-md px-1.5 py-1.5 text-start outline-none hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  previewId === revision.revisionId && 'bg-muted/40'
                )}
                onClick={() => void open(revision)}
              >
                <span className="truncate text-settings-body font-medium">{revision.name}</span>
                <span className="truncate text-settings-caption text-muted-foreground">
                  {[
                    documentReviewTime(revision.createdAt),
                    revision.createdByDisplayName ??
                      t('collaboration.documents.deletedAuthor', 'Deleted account'),
                    revision.restoredFromRevisionId
                      ? t('collaboration.documents.restoredVersion', 'Restored')
                      : null
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </LoadArea>
      {next ? (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="self-start"
          onClick={() => {
            void api.revisions({ ...target, cursor: next }, account).then((result) => {
              if (result.ok) {
                setRevisions((known) => mergeRevisions(known, result.value.items))
                setNext(result.value.nextCursor)
              }
            })
          }}
        >
          {t('collaboration.documents.loadMore', 'Load more')}
        </Button>
      ) : null}
    </div>
  )
}
