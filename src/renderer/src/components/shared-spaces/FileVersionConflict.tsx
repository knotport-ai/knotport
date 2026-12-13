import { useEffect, useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItemSlot } from '@/components/ui/radio-group'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CollaborationFileRevision,
  SelectedLocalFile,
  SharedSpacesApi,
  SpaceFile,
  SpaceMember,
  SpaceSummary
} from './shared-spaces-model'
import { forkName } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import {
  expiryLabel,
  revisionAuthorLabel,
  revisionLabel,
  updatedLabel
} from './shared-spaces-labels'
import { SpaceChoiceRow, SpaceRow } from './space-rows'

export type Conflict = {
  uploadId: string
  currentRevisionId: string | null
  expiresAt: string | null
  file: SpaceFile | null
  selection: SelectedLocalFile
}

type Choice = 'rebase' | 'fork' | 'keep'

export function FileVersionConflict({
  api,
  space,
  members,
  conflict,
  onClose,
  onPublished
}: {
  api: SharedSpacesApi
  space: SpaceSummary
  members: readonly SpaceMember[]
  conflict: Conflict
  onClose: () => void
  onPublished: (file: SpaceFile) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  const fileName = conflict.file?.name ?? conflict.selection.name
  const [latestId, setLatestId] = useState(conflict.currentRevisionId)
  const [current, setCurrent] = useState<CollaborationFileRevision | null>(null)
  const [choice, setChoice] = useState<Choice>('rebase')
  const [name, setName] = useState(() =>
    forkName(fileName, t('sharedSpaces.conflict.mine', 'mine'))
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fileId = conflict.file?.fileId
    if (!fileId || !latestId) {
      return
    }
    let live = true
    void api.listRevisions(space.spaceId, fileId).then(
      (revisions) => {
        if (live) {
          setCurrent(revisions.find((rev) => rev.revisionId === latestId) ?? null)
        }
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [api, conflict.file?.fileId, latestId, space.spaceId])

  const continueWith = async (): Promise<void> => {
    if (choice === 'keep') {
      onClose()
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await api.resolveConflict({
        spaceId: space.spaceId,
        uploadId: conflict.uploadId,
        resolution:
          choice === 'rebase' && latestId
            ? { kind: 'rebase', baseRevisionId: latestId }
            : { kind: 'fork', name: name.trim() || forkName(fileName, '2') }
      })
      if (result.status === 'published') {
        onPublished(result.file)
        return
      }
      // Someone published again while this was open: review the newer version instead.
      setCurrent(null)
      setLatestId(result.currentRevisionId)
      setError(
        t('sharedSpaces.conflict.again', 'Another version arrived. Review it and choose again.')
      )
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'file'))
    } finally {
      setBusy(false)
    }
  }

  const nextNumber = (current?.number ?? conflict.file?.latestRevision.number ?? 0) + 1
  const options: { value: Choice; title: string; detail: string }[] = [
    {
      value: 'rebase',
      title: t('sharedSpaces.conflict.rebase', 'Publish mine as version {{number}}', {
        number: nextNumber
      }),
      detail: t('sharedSpaces.conflict.rebaseDetail', 'Their version stays in the history.')
    },
    {
      value: 'fork',
      title: t('sharedSpaces.conflict.fork', 'Save mine as a new file'),
      detail: t('sharedSpaces.conflict.forkDetail', 'Both files stay in the space.')
    },
    {
      value: 'keep',
      title: t('sharedSpaces.conflict.keep', 'Keep theirs'),
      detail: conflict.expiresAt
        ? t('sharedSpaces.conflict.keepDetail', 'Your upload stays a private draft. {{expiry}}.', {
            expiry: expiryLabel(conflict.expiresAt, t)
          })
        : t('sharedSpaces.conflict.keepPlain', 'Your upload stays a private draft for a day.')
    }
  ]

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>
            {t('sharedSpaces.conflict.title', 'A newer version arrived first')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.conflict.description',
              '{{file}} changed while you were adding yours. Nothing was overwritten.',
              { file: fileName }
            )}
          </DialogDescription>
        </DialogHeader>
        {current && conflict.file ? (
          <div className="rounded-lg bg-settings-surface-subtle">
            <SpaceRow
              title={revisionLabel(current, t)}
              detail={`${revisionAuthorLabel(current, members, t)} · ${updatedLabel(current.createdAt, t)}`}
              trailing={
                <Button
                  type="button"
                  variant="ghost"
                  size="toolbar"
                  onClick={() => {
                    const fileId = conflict.file?.fileId
                    if (fileId) {
                      void api
                        .openRevision({
                          spaceId: space.spaceId,
                          fileId,
                          revisionId: current.revisionId
                        })
                        .catch((caught: unknown) =>
                          toast.error(collaborationErrorMessage(caught, t, 'file'))
                        )
                    }
                  }}
                >
                  {t('sharedSpaces.conflict.review', 'Review')}
                </Button>
              }
            />
          </div>
        ) : null}
        <RadioGroup
          layout="rows"
          value={choice}
          onValueChange={(value) => {
            const next = options.find((option) => option.value === value)
            if (next) {
              setChoice(next.value)
            }
          }}
        >
          {options.map((option) => (
            <RadioGroupItemSlot
              key={option.value}
              value={option.value}
              disabled={option.value === 'rebase' && !latestId}
            >
              <SpaceChoiceRow title={option.title} detail={option.detail} />
            </RadioGroupItemSlot>
          ))}
        </RadioGroup>
        {choice === 'fork' ? (
          <Input
            id={nameId}
            density="compact"
            aria-label={t('sharedSpaces.conflict.newName', 'New file name')}
            value={name}
            maxLength={255}
            onChange={(event) => setName(event.target.value)}
          />
        ) : null}
        {error ? <DialogError>{error}</DialogError> : null}
        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() =>
              void api
                .downloadDraft({ spaceId: space.spaceId, uploadId: conflict.uploadId })
                .catch((caught: unknown) => setError(collaborationErrorMessage(caught, t, 'file')))
            }
          >
            {t('sharedSpaces.conflict.saveDraft', 'Save my copy…')}
          </Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void continueWith()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
            {choice === 'keep'
              ? t('sharedSpaces.conflict.keepButton', 'Keep theirs')
              : t('sharedSpaces.conflict.publish', 'Publish')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
