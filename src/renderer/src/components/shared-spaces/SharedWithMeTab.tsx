import { useState } from 'react'
import { FolderOpen, Loader2, Lock, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { ConversationIdSchema } from '../../../../shared/conversations/chat-view'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import type { SharedSpacesApi, SpaceInvite } from './shared-spaces-model'
import { useSharedSpacesList } from './use-shared-spaces'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { expiryShortLabel, roleAccessLabel } from './shared-spaces-labels'
import { SpaceInviteReviewDialog } from './SpaceInviteReviewDialog'
import { SpaceIconTile, SpaceRow, SpaceSectionTitle } from './space-rows'

function StateMessage({
  icon,
  title,
  detail,
  action
}: {
  icon: React.ReactNode
  title: string
  detail: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <span className="flex size-10 items-center justify-center rounded-lg bg-settings-surface-subtle text-muted-foreground [&_svg]:size-5">
        {icon}
      </span>
      <h2 className="text-settings-heading font-semibold text-foreground">{title}</h2>
      <p className="max-w-sm text-settings-detail text-muted-foreground">{detail}</p>
      {action}
    </div>
  )
}

export function SharedWithMeTab({
  api,
  signedIn,
  viewerName,
  onOpenAccountSettings,
  refreshSignal,
  onRefreshingChange,
  sharesPane = null
}: {
  api: SharedSpacesApi | null
  signedIn: boolean
  viewerName: string | null
  onOpenAccountSettings: () => void
  refreshSignal: number
  onRefreshingChange?: (busy: boolean) => void
  /** Scoped bot, folder and file shares, owned by the shares track and shown below the groups. */
  sharesPane?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const list = useSharedSpacesList(api, signedIn, refreshSignal, onRefreshingChange)
  const { accountId } = useUnifiedGroups()
  const openGroupChat = useAppStore((s) => s.openGroupChat)
  const [reviewing, setReviewing] = useState<SpaceInvite | null>(null)
  const [joinedIds, setJoinedIds] = useState<ReadonlySet<string>>(new Set())

  if (!signedIn) {
    return (
      <StateMessage
        icon={<Lock />}
        title={t('sharedSpaces.signedOut.title', 'Sign in to see what is shared with you')}
        detail={t(
          'sharedSpaces.signedOut.detail',
          'Group invitations and shared files belong to your Knotport account.'
        )}
        action={
          <Button type="button" size="toolbar" className="mt-2" onClick={onOpenAccountSettings}>
            {t('sharedSpaces.signIn', 'Sign in')}
          </Button>
        }
      />
    )
  }
  if ((!api || list.state.status === 'unavailable') && sharesPane) {
    return <div className="overflow-y-auto px-8 py-5 scrollbar-sleek">{sharesPane}</div>
  }
  if (!api || list.state.status === 'unavailable') {
    return (
      <StateMessage
        icon={<FolderOpen />}
        title={t('sharedSpaces.unavailable.title', 'Shared files and docs are not available yet')}
        detail={t(
          'sharedSpaces.unavailable.detail',
          'Your Knotport server does not offer them. Nothing was shared or changed.'
        )}
      />
    )
  }
  if (list.state.status === 'loading') {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-settings-detail text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        {t('sharedSpaces.loading', 'Loading shared items…')}
      </div>
    )
  }
  if (list.state.status === 'error') {
    return (
      <StateMessage
        icon={<FolderOpen />}
        title={t('sharedSpaces.error.title', 'Shared items could not load')}
        detail={collaborationErrorMessage(list.state.error, t, 'space')}
        action={
          <Button
            type="button"
            variant="ghost"
            size="toolbar"
            className="mt-2"
            onClick={() => void list.refresh()}
          >
            {t('sharedSpaces.retry', 'Try again')}
          </Button>
        }
      />
    )
  }

  const { incomingInvites, spaces } = list.state
  const joined = spaces.filter(
    (space) =>
      space.kind === 'group' && (space.role === 'guest' || joinedIds.has(space.conversationId))
  )
  if (incomingInvites.length === 0 && joined.length === 0 && !sharesPane) {
    return (
      <StateMessage
        icon={<FolderOpen />}
        title={t('sharedSpaces.empty.title', 'Nothing shared yet')}
        detail={t(
          'sharedSpaces.empty.detail',
          'Group invitations and anything shared with you appear here. Docs and files for a group are in its chat.'
        )}
      />
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-8 py-5 scrollbar-sleek">
      {incomingInvites.length > 0 ? (
        <section className="flex max-w-2xl flex-col gap-1" data-group-invitations="">
          <SpaceSectionTitle className="px-2">
            {t('sharedSpaces.invitations', 'Invitations')}
          </SpaceSectionTitle>
          {incomingInvites.map((invite) => (
            <SpaceRow
              key={invite.inviteId}
              leading={
                <SpaceIconTile>
                  <Users />
                </SpaceIconTile>
              }
              title={invite.title}
              detail={`${roleAccessLabel(invite.role, t)} · ${expiryShortLabel(invite.expiresAt, t)}`}
              onSelect={() => setReviewing(invite)}
              trailing={
                <Button
                  type="button"
                  variant="ghost"
                  size="toolbar"
                  onClick={() => setReviewing(invite)}
                >
                  {t('sharedSpaces.review.open', 'Review')}
                </Button>
              }
            />
          ))}
        </section>
      ) : null}
      {joined.length > 0 ? (
        <section className="flex max-w-2xl flex-col gap-1" data-guest-groups="">
          <SpaceSectionTitle className="px-2">
            {t('sharedSpaces.groups', 'Groups')}
          </SpaceSectionTitle>
          {joined.map((space) => (
            <SpaceRow
              key={space.spaceId}
              leading={
                <SpaceIconTile>
                  <Users />
                </SpaceIconTile>
              }
              title={space.title}
              detail={
                space.role === 'guest'
                  ? t('sharedSpaces.viewOnly', 'View only')
                  : roleAccessLabel(space.role, t)
              }
              onSelect={() => {
                const conversationId = ConversationIdSchema.safeParse(space.conversationId)
                if (accountId && conversationId.success) {
                  openGroupChat({ accountId, conversationId: conversationId.data })
                }
              }}
            />
          ))}
        </section>
      ) : null}
      {sharesPane}
      {reviewing ? (
        <SpaceInviteReviewDialog
          reference={{ inviteId: reviewing.inviteId }}
          initialInvite={reviewing}
          viewerName={viewerName}
          api={api}
          onClose={() => setReviewing(null)}
          onJoined={(space, invite) => {
            list.acceptInvite(invite.inviteId, space)
            setJoinedIds((known) => new Set(known).add(space.conversationId))
            setReviewing(null)
          }}
        />
      ) : null}
    </div>
  )
}
