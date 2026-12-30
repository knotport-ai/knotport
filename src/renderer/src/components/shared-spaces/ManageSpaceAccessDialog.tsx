import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { StatusBadge } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import type { Translate } from '@/i18n/use-translate'
import { useDocumentPersonFace } from '../collaboration/documents/document-people'
import { PersonAvatar } from '../people/PersonAvatar'
import type { SharedSpacesApi, SpaceInvite, SpaceMember, SpaceSummary } from './shared-spaces-model'
import { inviteIsOpen } from './shared-spaces-model'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { expiryLabel, inviteStatusLabel, roleLabel } from './shared-spaces-labels'
import { SpaceRow, SpaceSectionTitle } from './space-rows'

const REMOVE = '__remove__'

function displayNameOf(member: SpaceMember, t: Translate): string {
  return member.displayName?.trim() || t('sharedSpaces.unnamedPerson', 'Knotport user')
}

export function ManageSpaceAccessDialog({
  api,
  space,
  members,
  invites,
  accountName,
  onClose,
  onInvite,
  onChanged
}: {
  api: SharedSpacesApi
  space: SpaceSummary
  members: readonly SpaceMember[]
  invites: readonly SpaceInvite[]
  accountName: (accountId: string) => string | null
  onClose: () => void
  onInvite: () => void
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const faceOf = useDocumentPersonFace(space.spaceId)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const active = members.filter((member) => member.state === 'active')
  const pending = invites.filter(inviteIsOpen)

  const run = async (id: string, action: () => Promise<unknown>, done: string): Promise<void> => {
    setBusyId(id)
    setError(null)
    try {
      await action()
      toast.success(done)
      onChanged()
    } catch (caught) {
      setError(collaborationErrorMessage(caught, t, 'members'))
      onChanged()
    } finally {
      setBusyId(null)
    }
  }

  const changeMember = (member: SpaceMember, value: string): void => {
    const name = displayNameOf(member, t)
    if (value === REMOVE) {
      void run(
        member.accountId,
        () =>
          api.updateMember(space.spaceId, member.accountId, {
            expectedVersion: member.version,
            state: 'removed'
          }),
        t('sharedSpaces.access.removed', '{{name}} no longer has access', { name })
      )
      return
    }
    if (value !== 'member' && value !== 'guest') {
      return
    }
    void run(
      member.accountId,
      () =>
        api.updateMember(space.spaceId, member.accountId, {
          expectedVersion: member.version,
          role: value
        }),
      t('sharedSpaces.access.roleChanged', '{{name}} is now {{role}}', {
        name,
        role: roleLabel(value, t).toLocaleLowerCase()
      })
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent steadyTop size="list" surface="security">
        <DialogHeader>
          <DialogTitle>
            {t('sharedSpaces.access.title', 'Manage access to {{group}}', { group: space.title })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'sharedSpaces.access.description',
              'Changes apply right away. Someone you remove keeps copies they already downloaded.'
            )}
          </DialogDescription>
        </DialogHeader>
        <section className="flex flex-col gap-1">
          <SpaceSectionTitle
            action={
              <Button type="button" variant="ghost" size="toolbar" onClick={onInvite}>
                <UserPlus aria-hidden />
                {t('sharedSpaces.invite', 'Invite')}
              </Button>
            }
          >
            {t('sharedSpaces.members', 'Members')}
          </SpaceSectionTitle>
          <div className="flex max-h-72 flex-col overflow-y-auto scrollbar-sleek">
            {active.map((member) => (
              <SpaceRow
                key={member.accountId}
                leading={
                  <PersonAvatar
                    className="size-8"
                    name={displayNameOf(member, t)}
                    face={faceOf(member.accountId)}
                  />
                }
                title={displayNameOf(member, t)}
                detail={roleLabel(member.role, t)}
                trailing={
                  member.role === 'owner' ? (
                    <span className="pe-2 text-settings-detail text-muted-foreground">
                      {roleLabel('owner', t)}
                    </span>
                  ) : (
                    <Select
                      value={member.role}
                      disabled={busyId === member.accountId}
                      onValueChange={(value) => changeMember(member, value)}
                    >
                      <SelectTrigger
                        size="xs"
                        aria-label={t('sharedSpaces.access.roleFor', 'Access for {{name}}', {
                          name: displayNameOf(member, t)
                        })}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end">
                        <SelectItem value="member">{roleLabel('member', t)}</SelectItem>
                        <SelectItem value="guest">{roleLabel('guest', t)}</SelectItem>
                        <SelectItem value={REMOVE}>
                          {t('sharedSpaces.access.remove', 'Remove from group')}
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  )
                }
              />
            ))}
          </div>
        </section>
        {pending.length > 0 ? (
          <section className="flex flex-col gap-1">
            <SpaceSectionTitle>{t('sharedSpaces.invitations', 'Invitations')}</SpaceSectionTitle>
            {pending.map((invite) => (
              <SpaceRow
                key={invite.inviteId}
                title={accountName(invite.recipientAccountId) ?? invite.recipientAccountId}
                detail={`${roleLabel(invite.role, t)} · ${expiryLabel(invite.expiresAt, t)}`}
                trailing={
                  <>
                    <StatusBadge tone="warning">{inviteStatusLabel('pending', t)}</StatusBadge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="toolbar"
                      disabled={busyId === invite.inviteId}
                      onClick={() =>
                        void run(
                          invite.inviteId,
                          () => api.revokeInvite(invite.inviteId, invite.version),
                          t('sharedSpaces.access.revoked', 'Invitation revoked')
                        )
                      }
                    >
                      {t('sharedSpaces.access.revoke', 'Revoke')}
                    </Button>
                  </>
                }
              />
            ))}
          </section>
        ) : null}
        {error ? <DialogError>{error}</DialogError> : null}
      </DialogContent>
    </Dialog>
  )
}
