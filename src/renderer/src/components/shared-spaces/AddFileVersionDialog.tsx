import { useState } from 'react'
import { FileText, Loader2 } from 'lucide-react'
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { SmartTruncate } from '@/components/ui/smart-truncate'
import { useTranslate } from '@/i18n/use-translate'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import type {
  SelectedLocalFile,
  SharedSpacesApi,
  SpaceFile,
  SpaceMember,
  SpaceSummary
} from './shared-spaces-model'
import { MAX_REVISION_BYTES } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { revisionLabel } from './shared-spaces-labels'
import { SpaceIconTile } from './space-rows'
import { FileVersionConflict, type Conflict } from './FileVersionConflict'

const NEW_FILE = '__new__'

export function AddFileVersionDialog({
  api,
  space,
  files,
  members,
  initialFileId,
  onClose,
  onPublished
}: {
  api: SharedSpacesApi
  space: SpaceSummary
  files: readonly SpaceFile[]
  members: readonly SpaceMember[]
  initialFileId: string | null
  onClose: () => void
  onPublished: (file: SpaceFile) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [target, setTarget] = useState(initialFileId ?? NEW_FILE)
  const [selection, setSelection] = useState<SelectedLocalFile | null>(null)
  const [busy, setBusy] = useState<'picking' | 'uploading' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<Conflict | null>(null)
  const targetFile = files.find((file) => file.fileId === target) ?? null

  const pick = async (): Promise<void> => {
    setBusy('picking')
    setError(null)
    try {
      const picked = await api.selectFile()
      if (picked && picked.sizeBytes > MAX_REVISION_BYTES) {
        setError(collaborationErrorMessage({ code: 'TOO_LARGE' }, t, 'file'))
        return
      }
      if (picked) {
        setSelection(picked)
        // A picked name that matches a shared file most likely continues it.
        const match = files.find((file) => file.name === picked.name)
        if (match && target === NEW_FILE) {
          setTarget(match.fileId)
        }
      }
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'file'))
    } finally {
      setBusy(null)
    }
  }

  const publish = async (): Promise<void> => {
    if (!selection) {
      return
    }
    setBusy('uploading')
    setError(null)
    try {
      const result = await api.publishVersion({
        spaceId: space.spaceId,
        selection,
        ...(targetFile
          ? { fileId: targetFile.fileId, baseRevisionId: targetFile.latestRevision.revisionId }
          : { name: selection.name })
      })
      if (result.status === 'published') {
        onPublished(result.file)
        return
      }
      setConflict({ ...result, file: targetFile, selection })
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'file'))
    } finally {
      setBusy(null)
    }
  }

  if (conflict) {
    return (
      <FileVersionConflict
        api={api}
        space={space}
        members={members}
        conflict={conflict}
        onClose={onClose}
        onPublished={onPublished}
      />
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>{t('sharedSpaces.add.title', 'Add file version')}</DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.add.description',
              'The file you choose is visible to members of {{group}}. Earlier versions stay available.',
              { group: space.title }
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <span className="text-[13px]">{t('sharedSpaces.add.target', 'Add as')}</span>
            <Select value={target} onValueChange={setTarget}>
              <SelectTrigger size="sm" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NEW_FILE}>
                  {t('sharedSpaces.add.newFile', 'A new file')}
                </SelectItem>
                {files.map((file) => (
                  <SelectItem key={file.fileId} value={file.fileId}>
                    {t('sharedSpaces.add.nextVersionOf', 'Next version of {{name}}', {
                      name: file.name
                    })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {targetFile ? (
              <p className="text-settings-detail text-muted-foreground">
                {t('sharedSpaces.add.replaces', 'Becomes version {{next}}, after {{current}}.', {
                  next: targetFile.latestRevision.number + 1,
                  current: revisionLabel(targetFile.latestRevision, t)
                })}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-3 rounded-lg bg-settings-surface-subtle px-3 py-2.5">
            <SpaceIconTile className="bg-background">
              <FileText />
            </SpaceIconTile>
            <div className="min-w-0 flex-1">
              <SmartTruncate
                mode="path"
                text={selection?.name ?? t('sharedSpaces.add.noFile', 'No file chosen')}
                className="text-settings-body font-medium text-foreground"
              />
              <p className="text-settings-detail text-muted-foreground">
                {selection
                  ? formatFileSize(selection.sizeBytes)
                  : t('sharedSpaces.add.limit', 'Up to 25 MB per version')}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="toolbar"
              disabled={busy !== null}
              onClick={() => void pick()}
            >
              {selection
                ? t('sharedSpaces.add.change', 'Change')
                : t('sharedSpaces.add.choose', 'Choose file')}
            </Button>
          </div>

          {error ? <DialogError>{error}</DialogError> : null}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={onClose}
            >
              {t('sharedSpaces.cancel', 'Cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!selection || busy !== null}
              onClick={() => void publish()}
            >
              {busy === 'uploading' ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : null}
              {busy === 'uploading'
                ? t('sharedSpaces.add.uploading', 'Uploading…')
                : t('sharedSpaces.add.submit', 'Add version')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
