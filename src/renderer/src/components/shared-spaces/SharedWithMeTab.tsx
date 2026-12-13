import { useCallback, useMemo, useState } from 'react'
import { FolderOpen, Loader2, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useUnifiedGroups } from '../bots/use-unified-groups'
import type { ContactView } from '../people/people-view-model'
import type { SharedSpacesApi, SpaceInvite, SpaceSummary } from './shared-spaces-model'
import { useSharedSpacesList } from './use-shared-spaces'
import { useSpaceDetail } from './use-space-detail'
import { collaborationErrorMessage } from './shared-spaces-errors'
import { SharedSpacesSidebar } from './SharedSpacesSidebar'
import { SharedSpaceDialogs, type SpaceDialog } from './SharedSpaceDialogs'
import { SpaceView } from './SpaceView'
import type { SpaceMemberPresence } from './SpacePeoplePanel'
import { SpaceBotOutputApprovals } from './SpaceBotOutputApprovals'
import { useSpaceFileActions } from './use-space-file-actions'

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
  contacts,
  viewerName,
  onOpenAccountSettings,
  refreshSignal,
  onRefreshingChange,
  sharesPane = null
}: {
  api: SharedSpacesApi | null
  signedIn: boolean
  contacts: readonly ContactView[]
  viewerName: string | null
  onOpenAccountSettings: () => void
  refreshSignal: number
  onRefreshingChange?: (busy: boolean) => void
  /** Scoped bot and folder shares, owned by the shares track and shown beside spaces. */
  sharesPane?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const list = useSharedSpacesList(api, signedIn, refreshSignal, onRefreshingChange)
  const { accountId, groups } = useUnifiedGroups()
  const [query, setQuery] = useState('')
  const [chosenSpaceId, setChosenSpaceId] = useState<string | null>(null)
  const [showShares, setShowShares] = useState(false)
  const [dialog, setDialog] = useState<SpaceDialog | null>(null)

  const ready = list.state.status === 'ready' ? list.state : null
  const spaces = ready?.spaces ?? []
  const selected =
    spaces.find((space) => space.spaceId === chosenSpaceId) ?? (chosenSpaceId ? null : spaces[0])
  const detailState = useSpaceDetail(
    api,
    ready?.capabilities ?? null,
    selected ?? null,
    list.detailSignal
  )
  const detail = detailState.state.status === 'ready' ? detailState.state.detail : null
  const group =
    selected?.kind === 'group' ? groups.find((g) => g.id === selected.conversationId) : null
  const bots = group?.botMembers ?? []

  const contactsById = useMemo(
    () => new Map<string, ContactView>(contacts.map((c) => [c.id, c])),
    [contacts]
  )
  const accountName = useCallback(
    (id: string): string | null => contactsById.get(id)?.name ?? null,
    [contactsById]
  )
  const presence = useCallback<SpaceMemberPresence>(
    (id) => {
      const kind = contactsById.get(id)?.presence.kind
      return kind === 'online' ? 'online' : kind === 'offline' ? 'offline' : 'unknown'
    },
    [contactsById]
  )
  const fileActions = useSpaceFileActions(api, selected ?? null, (file) =>
    setDialog({ kind: 'history', file })
  )

  const onJoined = (space: SpaceSummary, invite: SpaceInvite): void => {
    list.dropInvite(invite.inviteId)
    list.upsertSpace(space)
    setChosenSpaceId(space.spaceId)
    setDialog(null)
  }

  if (!signedIn) {
    return (
      <StateMessage
        icon={<Lock />}
        title={t('sharedSpaces.signedOut.title', 'Sign in to see what is shared with you')}
        detail={t(
          'sharedSpaces.signedOut.detail',
          'Shared spaces, invitations and files belong to your Knotport account.'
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
        title={t('sharedSpaces.unavailable.title', 'Shared spaces are not available yet')}
        detail={t(
          'sharedSpaces.unavailable.detail',
          'Your Knotport server does not offer shared spaces. Nothing was shared or changed.'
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
            variant="secondary"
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

  const capabilities = list.state.capabilities
  return (
    <div className="@container flex min-h-0 flex-1">
      <SharedSpacesSidebar
        spaces={spaces}
        invites={list.state.incomingInvites}
        selection={
          showShares
            ? { kind: 'shares' }
            : selected
              ? { kind: 'space', spaceId: selected.spaceId }
              : null
        }
        query={query}
        onQueryChange={setQuery}
        onSelectSpace={(spaceId) => {
          setShowShares(false)
          setChosenSpaceId(spaceId)
        }}
        onSelectShares={sharesPane ? () => setShowShares(true) : undefined}
        onReviewInvite={(invite) => setDialog({ kind: 'review', invite })}
        onCreateSpace={() => setDialog({ kind: 'create' })}
        canCreate
      />
      {showShares && sharesPane ? (
        <div className="min-w-0 flex-1 overflow-y-auto px-8 py-5 scrollbar-sleek">{sharesPane}</div>
      ) : detail ? (
        <SpaceView
          key={detail.space.spaceId}
          detail={detail}
          capabilities={capabilities}
          bots={bots}
          viewerAccountId={accountId}
          presence={presence}
          busyFileId={fileActions.busyFileId}
          accountName={accountName}
          approvals={
            api ? (
              <SpaceBotOutputApprovals
                api={api}
                proposals={detail.botOutputs}
                onDecided={() => void detailState.reload(['botOutputs', 'files', 'activity'])}
              />
            ) : null
          }
          actions={{
            onInvite: () => setDialog({ kind: 'invite' }),
            onManageAccess: () => setDialog({ kind: 'access' }),
            onAddFile: () => setDialog({ kind: 'add', fileId: null }),
            onAddVersion: (file) => setDialog({ kind: 'add', fileId: file.fileId }),
            onLeave: () => setDialog({ kind: 'leave' }),
            files: fileActions.actions
          }}
        />
      ) : detailState.state.status === 'error' ? (
        <StateMessage
          icon={<Lock />}
          title={t('sharedSpaces.spaceGone.title', 'This space is not available')}
          detail={collaborationErrorMessage(detailState.state.error, t, 'space')}
        />
      ) : (
        <StateMessage
          icon={<FolderOpen />}
          title={t('sharedSpaces.empty.title', 'Nothing shared yet')}
          detail={t(
            'sharedSpaces.empty.detail',
            'Create a space to share file versions, a conversation and approved bot results with people you invite.'
          )}
          action={
            <Button
              type="button"
              size="toolbar"
              className="mt-2"
              onClick={() => setDialog({ kind: 'create' })}
            >
              {t('sharedSpaces.createSpace', 'Create space')}
            </Button>
          }
        />
      )}
      {api ? (
        <SharedSpaceDialogs
          api={api}
          dialog={dialog}
          setDialog={setDialog}
          detail={detail}
          contacts={contacts}
          viewerName={viewerName}
          viewerAccountId={accountId}
          accountName={accountName}
          fileActions={fileActions}
          onCreated={(space) => {
            list.upsertSpace(space)
            setChosenSpaceId(space.spaceId)
          }}
          onJoined={onJoined}
          onLeft={(spaceId) => {
            setChosenSpaceId(null)
            list.removeSpace(spaceId)
          }}
          reloadDetail={(parts) => void detailState.reload(parts)}
        />
      ) : null}
    </div>
  )
}
