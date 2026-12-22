import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import type { ContactView } from '../people/people-view-model'
import type { CollaborationFileRevision, SharedSpacesApi, SpaceFile } from './shared-spaces-model'
import { canPublishFiles, inviteIsOpen } from './shared-spaces-model'
import { revisionLabel } from './shared-spaces-labels'
import type { SpaceDetail, SpaceDetailPart as DetailPart } from './use-space-detail'
import type { SpaceFileActionsState } from './use-space-file-actions'
import { AddFileVersionDialog } from './AddFileVersionDialog'
import { FileVersionsDialog } from './FileVersionsDialog'
import { InviteToSpaceDialog } from './InviteToSpaceDialog'
import { ManageSpaceAccessDialog } from './ManageSpaceAccessDialog'

export type SpaceDialog =
  | { kind: 'invite'; role: 'member' | 'guest' }
  | { kind: 'access' }
  | { kind: 'add'; fileId: string | null }
  | { kind: 'history'; file: SpaceFile }

export function SharedSpaceDialogs({
  api,
  dialog,
  setDialog,
  detail,
  contacts,
  accountName,
  fileActions,
  onShareRevision,
  reloadDetail
}: {
  api: SharedSpacesApi
  dialog: SpaceDialog
  setDialog: (dialog: SpaceDialog | null) => void
  detail: SpaceDetail
  contacts: readonly ContactView[]
  accountName: (accountId: string) => string | null
  fileActions: SpaceFileActionsState
  onShareRevision?: (file: SpaceFile, revision: CollaborationFileRevision) => void
  reloadDetail: (parts?: readonly DetailPart[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const close = (): void => setDialog(null)

  const { space } = detail
  switch (dialog.kind) {
    case 'invite': {
      const excluded = new Set<string>([
        ...detail.members.filter((m) => m.state === 'active').map((m) => m.accountId),
        ...detail.invites.filter(inviteIsOpen).map((invite) => invite.recipientAccountId)
      ])
      return (
        <InviteToSpaceDialog
          open
          onOpenChange={(open) => !open && close()}
          api={api}
          space={space}
          candidates={contacts}
          excludedAccountIds={excluded}
          initialRole={dialog.role}
          onInvited={() => reloadDetail(['invites', 'activity'])}
        />
      )
    }
    case 'access':
      return (
        <ManageSpaceAccessDialog
          api={api}
          space={space}
          members={detail.members}
          invites={detail.invites}
          accountName={accountName}
          onClose={close}
          onInvite={() => setDialog({ kind: 'invite', role: 'member' })}
          onChanged={() => reloadDetail(['space', 'members', 'invites', 'activity'])}
        />
      )
    case 'add':
      return (
        <AddFileVersionDialog
          api={api}
          space={space}
          files={detail.files}
          members={detail.members}
          initialFileId={dialog.fileId}
          onClose={close}
          onPublished={(file) => {
            toast.success(
              t('sharedSpaces.files.published', '{{name}} · {{version}} is shared', {
                name: file.name,
                version: revisionLabel(file.latestRevision, t)
              })
            )
            close()
            reloadDetail(['files', 'activity'])
          }}
        />
      )
    case 'history': {
      const file = detail.files.find((entry) => entry.fileId === dialog.file.fileId) ?? dialog.file
      return (
        <FileVersionsDialog
          api={api}
          space={space}
          file={file}
          members={detail.members}
          busyRevisionId={fileActions.busyRevisionId}
          onOpenRevision={(revision) => fileActions.openRevision(file, revision)}
          onDownloadRevision={(revision) => fileActions.downloadRevision(file, revision)}
          onShareRevision={
            onShareRevision ? (revision) => onShareRevision(file, revision) : undefined
          }
          onAddVersion={
            canPublishFiles(space)
              ? () => setDialog({ kind: 'add', fileId: file.fileId })
              : undefined
          }
          onClose={close}
        />
      )
    }
  }
}
