import { useCallback, useMemo, useState } from 'react'
import { MoreHorizontal, UserPlus, Users } from 'lucide-react'
import { toast } from 'sonner'
import { openShareInNetwork } from '@/components/artifacts/scoped-shares/share-in-network-menu'
import { GroupDocumentsList } from '@/components/collaboration/documents/GroupDocumentsList'
import { useOpenDocumentPeers } from '@/components/collaboration/documents/use-open-document-peers'
import { usePeople } from '@/components/people/use-people'
import { SharedSpaceDialogs, type SpaceDialog } from '@/components/shared-spaces/SharedSpaceDialogs'
import { SpaceActivityRows } from '@/components/shared-spaces/SpaceActivityRows'
import { SpaceBotOutputApprovals } from '@/components/shared-spaces/SpaceBotOutputApprovals'
import { SpaceFileRows } from '@/components/shared-spaces/SpaceFileRows'
import { sharedSpacesApiFromWindow } from '@/components/shared-spaces/shared-spaces-api'
import { collaborationErrorMessage } from '@/components/shared-spaces/shared-spaces-errors'
import { revisionLabel } from '@/components/shared-spaces/shared-spaces-labels'
import {
  canManageMembers,
  canPublishFiles,
  type CollaborationFileRevision,
  type SharedSpacesApi,
  type SpaceFile
} from '@/components/shared-spaces/shared-spaces-model'
import { SpaceSectionTitle } from '@/components/shared-spaces/space-rows'
import { useSpaceDetail, type SpaceConversation } from '@/components/shared-spaces/use-space-detail'
import { useSpaceFileActions } from '@/components/shared-spaces/use-space-file-actions'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationId } from '../../../../../shared/conversations/chat-view'
import type { CollaborationCapabilities } from '../../../../../shared/conversations/collaboration-wire'
import { openGroupDocumentTab } from './open-group-document-tab'

const SHOWN_ACTIVITY = 5

export type SharedPanelMembership = {
  /** In the chat right now, going by the chat itself. */
  active: boolean
  owner: boolean
  closed: boolean
}

/** A chat's shared shelf: the docs people write together, versioned files, and what happened. */
export function GroupSharedPanel({
  origin,
  kind,
  title,
  membership,
  capabilities
}: {
  origin: ConversationOrigin & { conversationId: ConversationId }
  kind: 'group' | 'direct'
  title: string
  membership: SharedPanelMembership
  capabilities: CollaborationCapabilities
}): React.JSX.Element {
  const t = useTranslate()
  const { accountId, conversationId } = origin
  const api = useMemo(() => sharedSpacesApiFromWindow(accountId), [accountId])
  const conversation = useMemo<SpaceConversation>(
    () => ({ conversationId, kind, title }),
    [conversationId, kind, title]
  )
  const { state, reload } = useSpaceDetail(
    membership.active ? api : null,
    capabilities,
    conversation,
    accountId
  )

  if (!membership.active || !api) {
    return (
      <PanelMessage>
        {t('collaboration.shelf.noAccess', 'You no longer have access to what is shared here.')}
      </PanelMessage>
    )
  }
  if (state.status === 'loading') {
    return (
      <PanelMessage status>
        {t('collaboration.shelf.loading', 'Loading docs and files…')}
      </PanelMessage>
    )
  }
  if (state.status === 'error') {
    return (
      <Shelf>
        <p role="status" className="px-2 text-settings-caption text-muted-foreground">
          {collaborationErrorMessage(state.error, t)}
        </p>
        {state.documents.length > 0 ? (
          <GroupDocumentsList
            documents={state.documents}
            peers={new Map()}
            direct={kind === 'direct'}
            onOpen={(document) => openGroupDocumentTab(origin, document)}
          />
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() => void reload()}
        >
          {t('sharedSpaces.retry', 'Try again')}
        </Button>
      </Shelf>
    )
  }
  return (
    <LoadedShelf
      api={api}
      origin={origin}
      kind={kind}
      membership={membership}
      capabilities={capabilities}
      detail={state.detail}
      provisioned={state.provisioned}
      reload={reload}
    />
  )
}

function LoadedShelf({
  api,
  origin,
  kind,
  membership,
  capabilities,
  detail,
  provisioned,
  reload
}: {
  api: SharedSpacesApi
  origin: ConversationOrigin & { conversationId: ConversationId }
  kind: 'group' | 'direct'
  membership: SharedPanelMembership
  capabilities: CollaborationCapabilities
  detail: Extract<ReturnType<typeof useSpaceDetail>['state'], { status: 'ready' }>['detail']
  provisioned: boolean
  reload: ReturnType<typeof useSpaceDetail>['reload']
}): React.JSX.Element {
  const t = useTranslate()
  const { accountId, conversationId } = origin
  const { snapshot } = usePeople()
  const contacts = snapshot.kind === 'ready' ? snapshot.contacts : []
  const [dialog, setDialog] = useState<SpaceDialog | null>(null)
  const [allActivity, setAllActivity] = useState(false)
  const { space } = detail
  const open = !membership.closed && !space.archivedAt
  const writer = open && space.permissions.edit
  const publisher = open && canPublishFiles(space)
  const manager = open && kind === 'group' && (canManageMembers(space) || membership.owner)
  const peers = useOpenDocumentPeers(api, detail.documents, accountId)

  // The first thing shared in a chat creates the record the rest hangs from.
  const ensureShared = useCallback(async (): Promise<void> => {
    if (!provisioned) {
      await api.ensureConversation(conversationId, kind)
    }
  }, [api, conversationId, kind, provisioned])
  const sharingApi = useMemo<SharedSpacesApi>(
    () => ({
      ...api,
      publishVersion: async (input) => {
        await ensureShared()
        return api.publishVersion(input)
      }
    }),
    [api, ensureShared]
  )
  const onHistory = useCallback((file: SpaceFile) => setDialog({ kind: 'history', file }), [])
  const fileActions = useSpaceFileActions(sharingApi, space, onHistory)

  const createDocument = async (title: string): Promise<boolean> => {
    try {
      await ensureShared()
      const document = await api.createDocument(conversationId, title)
      openGroupDocumentTab(origin, document)
      void reload(['documents', 'activity'])
      return true
    } catch (error) {
      toast.error(collaborationErrorMessage(error, t))
      return false
    }
  }
  const manage = async (next: SpaceDialog): Promise<void> => {
    try {
      await ensureShared()
      if (!provisioned) {
        await reload()
      }
      setDialog(next)
    } catch (error) {
      toast.error(collaborationErrorMessage(error, t, 'members'))
    }
  }
  const others = detail.members
    .filter((member) => member.state === 'active' && member.accountId !== accountId)
    .map((member) => member.accountId)
  const share = (file: SpaceFile, revision: CollaborationFileRevision): void => {
    setDialog(null)
    openShareInNetwork(
      {
        kind: 'artifact',
        id: revision.revisionId,
        label: `${file.name} · ${revisionLabel(revision, t)}`,
        spaceId: space.spaceId,
        memberIds: others
      },
      accountId
    )
  }
  const onShare = publisher && capabilities.shares && others.length > 0 ? share : undefined

  return (
    <Shelf conversationId={conversationId}>
      {capabilities.documents ? (
        <GroupDocumentsList
          documents={detail.documents}
          peers={peers}
          direct={kind === 'direct'}
          onCreate={writer ? createDocument : undefined}
          onOpen={(document) => openGroupDocumentTab(origin, document)}
        />
      ) : null}
      <SpaceBotOutputApprovals
        api={api}
        proposals={detail.botOutputs}
        onDecided={() => void reload(['botOutputs', 'files', 'activity'])}
      />
      {capabilities.files ? (
        <section className="flex flex-col gap-0.5" data-group-files="">
          <SpaceSectionTitle
            className="px-2"
            action={
              publisher ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setDialog({ kind: 'add', fileId: null })}
                >
                  {t('sharedSpaces.addFile', 'Add file')}
                </Button>
              ) : null
            }
          >
            {t('sharedSpaces.filesHeading', 'Files')}
          </SpaceSectionTitle>
          <SpaceFileRows
            files={detail.files}
            members={detail.members}
            viewerAccountId={accountId}
            busyFileId={fileActions.busyFileId}
            actions={{
              ...fileActions.actions,
              onAddVersion: publisher
                ? (file) => setDialog({ kind: 'add', fileId: file.fileId })
                : undefined,
              onShare
            }}
            emptyText={
              publisher
                ? t(
                    'sharedSpaces.noFilesWriter',
                    'Add a file to share a version with everyone here.'
                  )
                : t('sharedSpaces.noFiles', 'No files have been shared yet.')
            }
          />
        </section>
      ) : null}
      {capabilities.activity ? (
        <section className="flex flex-col gap-0.5" data-group-activity="">
          <SpaceSectionTitle
            className="px-2"
            action={
              detail.activity.length > SHOWN_ACTIVITY ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setAllActivity((shown) => !shown)}
                >
                  {allActivity
                    ? t('sharedSpaces.showLess', 'Show less')
                    : t('sharedSpaces.showAll', 'Show all')}
                </Button>
              ) : null
            }
          >
            {t('sharedSpaces.recentActivity', 'Recent activity')}
          </SpaceSectionTitle>
          <SpaceActivityRows
            conversationId={conversationId}
            items={detail.activity}
            names={detail}
            limit={allActivity ? undefined : SHOWN_ACTIVITY}
            emptyText={t('sharedSpaces.noActivity', 'Activity in this group appears here.')}
          />
        </section>
      ) : null}
      {manager ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="xs" variant="ghost" className="self-start">
              <MoreHorizontal aria-hidden />
              {t('sharedSpaces.manageAccess', 'Manage access')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => void manage({ kind: 'invite', role: 'guest' })}>
              <UserPlus aria-hidden />
              {t('sharedSpaces.inviteViewer', 'Invite as viewer')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void manage({ kind: 'access' })}>
              <Users aria-hidden />
              {t('sharedSpaces.membersAndInvitations', 'Members and invitations')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {dialog ? (
        <SharedSpaceDialogs
          api={sharingApi}
          dialog={dialog}
          setDialog={setDialog}
          detail={detail}
          contacts={contacts}
          accountName={(id) => contacts.find((contact) => contact.id === id)?.name ?? null}
          fileActions={fileActions}
          onShareRevision={onShare}
          reloadDetail={(parts) => void reload(parts)}
        />
      ) : null}
    </Shelf>
  )
}

function Shelf({
  children,
  conversationId
}: {
  children: React.ReactNode
  conversationId?: string
}): React.JSX.Element {
  return (
    <div
      data-group-shared-panel={conversationId ?? ''}
      className="compact-type-scale flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto scroll-stable px-2 py-2 text-settings-body scrollbar-sleek"
    >
      {children}
    </div>
  )
}

function PanelMessage({
  children,
  status = false
}: {
  children: React.ReactNode
  status?: boolean
}): React.JSX.Element {
  return (
    <p
      role={status ? 'status' : undefined}
      className="flex flex-1 items-center justify-center px-4 text-center text-xs text-muted-foreground"
    >
      {children}
    </p>
  )
}
