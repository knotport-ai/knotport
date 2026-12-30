import { useEffect, useState } from 'react'
import { Download, Loader2, Plus, Share2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CollaborationFileRevision,
  SharedSpacesApi,
  SpaceFile,
  SpaceMember,
  SpaceSummary
} from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import {
  revisionAuthorLabel,
  revisionLabel,
  revisionSizeLabel,
  updatedLabel
} from './shared-spaces-labels'
import { SpaceRow } from './space-rows'

export function FileVersionsDialog({
  api,
  space,
  file,
  members,
  busyRevisionId,
  onOpenRevision,
  onDownloadRevision,
  onShareRevision,
  onAddVersion,
  onClose
}: {
  api: SharedSpacesApi
  space: SpaceSummary
  file: SpaceFile
  members: readonly SpaceMember[]
  busyRevisionId: string | null
  onOpenRevision: (revision: CollaborationFileRevision) => void
  onDownloadRevision: (revision: CollaborationFileRevision) => void
  onShareRevision?: (revision: CollaborationFileRevision) => void
  onAddVersion?: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [revisions, setRevisions] = useState<CollaborationFileRevision[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latestId = file.latestRevision.revisionId

  useEffect(() => {
    let live = true
    void api.listRevisions(space.spaceId, file.fileId).then(
      (list) => live && setRevisions([...list].sort((a, b) => b.number - a.number)),
      (caught: unknown) => live && setError(collaborationErrorMessage(caught, t, 'file'))
    )
    return () => {
      live = false
    }
  }, [api, file.fileId, latestId, space.spaceId, t])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent steadyTop size="list">
        <DialogHeader>
          <DialogTitle>{file.name}</DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.history.description',
              'Every version stays available to members. Opening fetches it again with your current access.'
            )}
          </DialogDescription>
        </DialogHeader>
        {onAddVersion ? (
          <Button
            type="button"
            variant="ghost"
            size="toolbar"
            className="justify-self-start"
            onClick={onAddVersion}
          >
            <Plus aria-hidden />
            {t('sharedSpaces.addVersion', 'Add version')}
          </Button>
        ) : null}
        {revisions === null && !error ? (
          <p className="flex items-center gap-2 text-settings-detail text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            {t('sharedSpaces.history.loading', 'Loading versions…')}
          </p>
        ) : null}
        {revisions ? (
          <ol className="flex max-h-80 flex-col overflow-y-auto scrollbar-sleek">
            {revisions.map((revision) => (
              <li key={revision.revisionId}>
                <SpaceRow
                  title={
                    <span className="flex items-center gap-2">
                      {revisionLabel(revision, t)}
                      {revision.revisionId === latestId ? (
                        <StatusBadge variant="tag">
                          {t('sharedSpaces.history.latest', 'Latest')}
                        </StatusBadge>
                      ) : null}
                    </span>
                  }
                  detail={`${revisionAuthorLabel(revision, members, t)} · ${updatedLabel(revision.createdAt, t)} · ${revisionSizeLabel(revision)}`}
                  trailing={
                    <>
                      <Button
                        type="button"
                        variant="ghost"
                        size="toolbar"
                        disabled={busyRevisionId === revision.revisionId}
                        onClick={() => onOpenRevision(revision)}
                      >
                        {t('sharedSpaces.open', 'Open')}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={busyRevisionId === revision.revisionId}
                        aria-label={t('sharedSpaces.history.download', 'Download {{version}}', {
                          version: revisionLabel(revision, t)
                        })}
                        onClick={() => onDownloadRevision(revision)}
                      >
                        <Download aria-hidden />
                      </Button>
                      {onShareRevision ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('sharedSpaces.history.share', 'Share {{version}}', {
                            version: revisionLabel(revision, t)
                          })}
                          onClick={() => onShareRevision(revision)}
                        >
                          <Share2 aria-hidden />
                        </Button>
                      ) : null}
                    </>
                  }
                />
              </li>
            ))}
          </ol>
        ) : null}
        {error ? <DialogError>{error}</DialogError> : null}
      </DialogContent>
    </Dialog>
  )
}
