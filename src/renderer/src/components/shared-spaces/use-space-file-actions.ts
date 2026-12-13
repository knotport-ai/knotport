import { useCallback, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type {
  CollaborationFileRevision,
  SharedSpacesApi,
  SpaceFile,
  SpaceSummary
} from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import type { SpaceFileActions } from './SpaceFileRows'

export type SpaceFileActionsState = {
  busyFileId: string | null
  busyRevisionId: string | null
  actions: Omit<SpaceFileActions, 'onAddVersion'>
  openRevision: (file: SpaceFile, revision: CollaborationFileRevision) => void
  downloadRevision: (file: SpaceFile, revision: CollaborationFileRevision) => void
}

export function useSpaceFileActions(
  api: SharedSpacesApi | null,
  space: SpaceSummary | null,
  onHistory: (file: SpaceFile) => void
): SpaceFileActionsState {
  const t = useTranslate()
  const [busy, setBusy] = useState<{ fileId: string; revisionId: string } | null>(null)

  const run = useCallback(
    async (file: SpaceFile, revisionId: string, mode: 'open' | 'download'): Promise<void> => {
      if (!api || !space) {
        return
      }
      setBusy({ fileId: file.fileId, revisionId })
      const input = { spaceId: space.spaceId, fileId: file.fileId, revisionId }
      try {
        if (mode === 'open') {
          const result = await api.openRevision(input)
          if (!result.opened && result.saved) {
            toast.success(
              t(
                'sharedSpaces.files.savedInstead',
                'Saved a copy. This type opens only after saving.'
              )
            )
          }
        } else {
          const result = await api.downloadRevision(input)
          if (result.saved) {
            toast.success(t('sharedSpaces.files.saved', 'Saved {{name}}', { name: file.name }))
          }
        }
      } catch (error) {
        toast.error(collaborationErrorMessage(error, t, 'file'))
      } finally {
        setBusy(null)
      }
    },
    [api, space, t]
  )

  const actions = useMemo(
    () => ({
      onOpen: (file: SpaceFile) => void run(file, file.latestRevision.revisionId, 'open'),
      onDownload: (file: SpaceFile) => void run(file, file.latestRevision.revisionId, 'download'),
      onHistory
    }),
    [onHistory, run]
  )

  return {
    busyFileId: busy?.fileId ?? null,
    busyRevisionId: busy?.revisionId ?? null,
    actions,
    openRevision: (file, revision) => void run(file, revision.revisionId, 'open'),
    downloadRevision: (file, revision) => void run(file, revision.revisionId, 'download')
  }
}
