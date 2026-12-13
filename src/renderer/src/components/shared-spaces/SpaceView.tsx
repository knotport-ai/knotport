import { useState } from 'react'
import {
  FileText,
  Folder,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Plus,
  UserPlus,
  Users
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import type { AccountId } from '../../../../shared/conversations/people'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { CollaborationCapabilities, SpaceFile } from './shared-spaces-model'
import { canManageMembers, canPublishFiles } from './shared-spaces-model'
import { spaceSubtitle } from './shared-spaces-labels'
import type { SpaceDetail } from './use-space-detail'
import { SpaceActivityRows } from './SpaceActivityRows'
import { SpaceConversationTab, SpaceTaskRows } from './SpaceConversationTab'
import { SpaceFileRows, type SpaceFileActions } from './SpaceFileRows'
import { SpaceMembersTab } from './SpaceMembersTab'
import { SpacePeoplePanel, type SpaceMemberPresence } from './SpacePeoplePanel'
import { SpaceIconTile, SpaceRow, SpaceSectionTitle, SpaceEmptyLine } from './space-rows'

export type SpaceTab = 'overview' | 'conversation' | 'files' | 'documents' | 'tasks' | 'members'

export type SpaceViewActions = {
  onInvite: () => void
  onManageAccess: () => void
  onAddFile: () => void
  onAddVersion: (file: SpaceFile) => void
  onLeave: () => void
  onOpenDocument?: (documentId: string) => void
  files: Omit<SpaceFileActions, 'onAddVersion'>
}

export function SpaceView({
  detail,
  capabilities,
  bots,
  viewerAccountId,
  presence,
  busyFileId,
  accountName,
  approvals,
  actions
}: {
  detail: SpaceDetail
  capabilities: CollaborationCapabilities
  bots: readonly GroupBotMemberView[]
  viewerAccountId: AccountId | null
  presence?: SpaceMemberPresence
  busyFileId?: string | null
  accountName: (accountId: string) => string | null
  /** Bot outputs waiting for this host's owner, shown above the files. */
  approvals?: React.ReactNode
  actions: SpaceViewActions
}): React.JSX.Element {
  const t = useTranslate()
  const [tab, setTab] = useState<SpaceTab>('overview')
  const { space } = detail
  const people = detail.members.filter((member) => member.state === 'active').length
  const writer = canPublishFiles(space)
  const names = { members: detail.members, files: detail.files }
  const fileActions: SpaceFileActions = {
    ...actions.files,
    onAddVersion: writer ? actions.onAddVersion : undefined
  }
  const tabs: { value: SpaceTab; label: string; shown: boolean }[] = [
    { value: 'overview', label: t('sharedSpaces.tab.overview', 'Overview'), shown: true },
    {
      value: 'conversation',
      label: t('sharedSpaces.tab.conversation', 'Conversation'),
      shown: true
    },
    { value: 'files', label: t('sharedSpaces.tab.files', 'Files'), shown: capabilities.files },
    {
      value: 'documents',
      label: t('sharedSpaces.tab.documents', 'Documents'),
      shown: capabilities.documents
    },
    { value: 'tasks', label: t('sharedSpaces.tab.tasks', 'Tasks'), shown: space.kind === 'group' },
    { value: 'members', label: t('sharedSpaces.tab.members', 'Members'), shown: true }
  ]
  const addFileButton = writer ? (
    <Button type="button" variant="ghost" size="toolbar" onClick={actions.onAddFile}>
      <Plus aria-hidden />
      {t('sharedSpaces.addVersion', 'Add version')}
    </Button>
  ) : null
  const filesSection = (
    <section className="flex flex-col gap-1">
      <SpaceSectionTitle action={addFileButton}>
        {t('sharedSpaces.filesHeading', 'Files')}
      </SpaceSectionTitle>
      <SpaceFileRows
        files={detail.files}
        members={detail.members}
        actions={fileActions}
        busyFileId={busyFileId}
        emptyText={
          writer
            ? t('sharedSpaces.noFilesWriter', 'Add a file to share a version with everyone here.')
            : t('sharedSpaces.noFiles', 'No files have been shared yet.')
        }
      />
    </section>
  )
  const activitySection = (limit?: number) => (
    <section className="flex flex-col gap-1">
      <SpaceSectionTitle>{t('sharedSpaces.recentActivity', 'Recent activity')}</SpaceSectionTitle>
      <SpaceActivityRows
        items={detail.activity}
        names={names}
        limit={limit}
        emptyText={t('sharedSpaces.noActivity', 'Activity in this space appears here.')}
      />
    </section>
  )
  const documentsSection = capabilities.documents ? (
    <section className="flex flex-col gap-1">
      <SpaceSectionTitle>{t('sharedSpaces.documents', 'Documents')}</SpaceSectionTitle>
      {detail.documents.length === 0 ? (
        <SpaceEmptyLine>{t('sharedSpaces.noDocuments', 'No shared documents yet.')}</SpaceEmptyLine>
      ) : (
        detail.documents.map((document) => (
          <SpaceRow
            key={document.documentId}
            leading={
              <SpaceIconTile>
                <FileText />
              </SpaceIconTile>
            }
            title={document.title}
            detail={
              document.permissions.edit
                ? t('sharedSpaces.docCanEdit', 'Shared document · Can edit')
                : t('sharedSpaces.docCanView', 'Shared document · Can view')
            }
            onSelect={
              actions.onOpenDocument
                ? () => actions.onOpenDocument?.(document.documentId)
                : undefined
            }
          />
        ))
      )}
    </section>
  ) : null

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto scrollbar-sleek">
        <header className="flex items-start justify-between gap-4 px-8 pt-6 pb-4 @max-3xl:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <SpaceIconTile className="size-10 [&_svg]:size-5">
              {space.kind === 'direct' ? <Users /> : <Folder />}
            </SpaceIconTile>
            <div className="min-w-0">
              <h2 className="truncate text-settings-stat font-semibold text-foreground">
                {space.title}
              </h2>
              <p className="truncate text-settings-detail text-muted-foreground">
                {spaceSubtitle(space, people > 0 ? people : null, bots.length, t)}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {canManageMembers(space) ? (
              <Button type="button" size="toolbar" onClick={actions.onInvite}>
                <UserPlus aria-hidden />
                {t('sharedSpaces.invite', 'Invite')}
              </Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('sharedSpaces.moreActions', 'More space actions')}
                >
                  <MoreHorizontal aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setTab('conversation')}>
                  <MessageSquare aria-hidden />
                  {t('sharedSpaces.conversation', 'Conversation')}
                </DropdownMenuItem>
                {canManageMembers(space) ? (
                  <DropdownMenuItem onSelect={actions.onManageAccess}>
                    <Users aria-hidden />
                    {t('sharedSpaces.manageAccess', 'Manage access')}
                  </DropdownMenuItem>
                ) : null}
                {space.role !== 'owner' && space.kind === 'group' ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={actions.onLeave}>
                      <LogOut aria-hidden />
                      {t('sharedSpaces.leave', 'Leave space')}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <div className="px-8 @max-3xl:px-5">
          <Tabs
            value={tab}
            onValueChange={(value) => {
              const next = tabs.find((entry) => entry.value === value)
              if (next) {
                setTab(next.value)
              }
            }}
          >
            <TabsList
              variant="pill"
              size="sm"
              aria-label={t('sharedSpaces.sections', 'Space sections')}
            >
              {tabs
                .filter((entry) => entry.shown)
                .map((entry) => (
                  <TabsTrigger key={entry.value} value={entry.value}>
                    {entry.label}
                  </TabsTrigger>
                ))}
            </TabsList>
          </Tabs>
        </div>

        <div className="flex flex-col gap-7 px-8 pt-5 pb-10 @max-3xl:px-5">
          {tab === 'overview' || tab === 'files' ? approvals : null}
          {tab === 'overview' ? (
            <>
              {capabilities.files ? filesSection : null}
              {documentsSection}
              {capabilities.activity ? activitySection(5) : null}
            </>
          ) : null}
          {tab === 'conversation' ? (
            <SpaceConversationTab
              space={space}
              members={detail.members}
              viewerAccountId={viewerAccountId}
            />
          ) : null}
          {tab === 'files' ? filesSection : null}
          {tab === 'documents' ? documentsSection : null}
          {tab === 'tasks' ? (
            <section className="flex flex-col gap-1">
              <SpaceSectionTitle>{t('sharedSpaces.tasks', 'Bot work')}</SpaceSectionTitle>
              <SpaceTaskRows
                space={space}
                bots={bots}
                emptyText={t(
                  'sharedSpaces.noTasks',
                  'Ask a bot in the conversation and its work shows here.'
                )}
              />
            </section>
          ) : null}
          {tab === 'members' ? (
            <SpaceMembersTab
              detail={detail}
              bots={bots}
              viewerAccountId={viewerAccountId}
              presence={presence}
              accountName={accountName}
              onManageAccess={actions.onManageAccess}
            />
          ) : null}
        </div>
      </div>
      <SpacePeoplePanel
        space={space}
        members={detail.members}
        invites={detail.invites}
        bots={bots}
        viewerAccountId={viewerAccountId}
        presence={presence}
        onManageAccess={actions.onManageAccess}
      />
    </div>
  )
}
