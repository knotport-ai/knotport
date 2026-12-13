import { useState } from 'react'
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
import { useTranslate } from '@/i18n/use-translate'
import type { ContactView } from '../people/people-view-model'
import type { SharedSpacesApi, SpaceFile, SpaceInvite, SpaceSummary } from './shared-spaces-model'
import { canPublishFiles, inviteIsOpen } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { revisionLabel } from './shared-spaces-labels'
import type { SpaceDetail, SpaceDetailPart as DetailPart } from './use-space-detail'
import type { SpaceFileActionsState } from './use-space-file-actions'
import { AddFileVersionDialog } from './AddFileVersionDialog'
import { CreateSpaceDialog } from './CreateSpaceDialog'
import { FileVersionsDialog } from './FileVersionsDialog'
import { InviteToSpaceDialog } from './InviteToSpaceDialog'
import { ManageSpaceAccessDialog } from './ManageSpaceAccessDialog'
import { SpaceInviteReviewDialog } from './SpaceInviteReviewDialog'

export type SpaceDialog =
  | { kind: 'create' }
  | { kind: 'invite' }
  | { kind: 'access' }
  | { kind: 'leave' }
  | { kind: 'review'; invite: SpaceInvite }
  | { kind: 'add'; fileId: string | null }
  | { kind: 'history'; file: SpaceFile }

export function SharedSpaceDialogs({
  api,
  dialog,
  setDialog,
  detail,
  contacts,
  viewerName,
  viewerAccountId,
  accountName,
  fileActions,
  onCreated,
  onJoined,
  onLeft,
  reloadDetail
}: {
  api: SharedSpacesApi
  dialog: SpaceDialog | null
  setDialog: (dialog: SpaceDialog | null) => void
  detail: SpaceDetail | null
  contacts: readonly ContactView[]
  viewerName: string | null
  viewerAccountId: string | null
  accountName: (accountId: string) => string | null
  fileActions: SpaceFileActionsState
  onCreated: (space: SpaceSummary) => void
  onJoined: (space: SpaceSummary, invite: SpaceInvite) => void
  onLeft: (spaceId: string) => void
  reloadDetail: (parts?: readonly DetailPart[]) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const close = (): void => setDialog(null)

  if (dialog?.kind === 'create' || dialog === null) {
    return (
      <CreateSpaceDialog
        open={dialog?.kind === 'create'}
        onOpenChange={(open) => !open && close()}
        api={api}
        onCreated={onCreated}
      />
    )
  }
  if (dialog.kind === 'review') {
    return (
      <SpaceInviteReviewDialog
        reference={{ inviteId: dialog.invite.inviteId }}
        initialInvite={dialog.invite}
        viewerName={viewerName}
        api={api}
        onClose={close}
        onJoined={onJoined}
      />
    )
  }
  if (!detail) {
    return null
  }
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
          onInvite={() => setDialog({ kind: 'invite' })}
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
          onAddVersion={
            canPublishFiles(space)
              ? () => setDialog({ kind: 'add', fileId: file.fileId })
              : undefined
          }
          onClose={close}
        />
      )
    }
    case 'leave':
      return (
        <LeaveSpaceDialog
          api={api}
          detail={detail}
          viewerAccountId={viewerAccountId}
          onClose={close}
          onLeft={onLeft}
        />
      )
  }
}

function LeaveSpaceDialog({
  api,
  detail,
  viewerAccountId,
  onClose,
  onLeft
}: {
  api: SharedSpacesApi
  detail: SpaceDetail
  viewerAccountId: string | null
  onClose: () => void
  onLeft: (spaceId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { space } = detail
  const self = detail.members.find(
    (member) => member.accountId === viewerAccountId && member.state === 'active'
  )

  const leave = async (): Promise<void> => {
    if (!self) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.updateMember(space.spaceId, self.accountId, {
        expectedVersion: self.version,
        state: 'left'
      })
      onLeft(space.spaceId)
      onClose()
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'members'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent size="confirm">
        <DialogHeader>
          <DialogTitle>
            {t('sharedSpaces.leaveDialog.title', 'Leave {{space}}?', { space: space.title })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.leaveDialog.description',
              'You lose access to its conversation and files. Copies you downloaded stay on this computer. The owner can invite you again.'
            )}
          </DialogDescription>
        </DialogHeader>
        {error ? <DialogError>{error}</DialogError> : null}
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onClose}>
            {t('sharedSpaces.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy || !self}
            onClick={() => void leave()}
          >
            {t('sharedSpaces.leave', 'Leave space')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
