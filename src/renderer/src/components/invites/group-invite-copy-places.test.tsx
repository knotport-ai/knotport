// @vitest-environment happy-dom
// The three places a group's invite link is copied from. Each must give the website address: the old
// app-only address opens nothing for someone without Knotport, and answers can come without a token.
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  GroupConversationView,
  GroupInviteView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { BotGroupMembersDialog } from '../bots/BotGroupMembersDialog'
import { BotGroupPanelHeader } from '../bots/BotGroupPanelHeader'
import { UnifiedGroupRow } from '../bots/UnifiedGroupRow'
import type * as ChatClientStore from '../people/chat-client-store'
import { closeInviteDialog, getInviteDialogRequest } from './invite-dialog-store'
import {
  GROUP,
  GROUP_TOKEN,
  ME,
  renderInvites,
  SIGNED_IN,
  stubInvitesApi
} from './invite-test-fixtures'

const WEB_URL = `https://knotport.com/invite/${GROUP_TOKEN}`

const createGroupInvite = vi.hoisted(() => vi.fn())
vi.mock('../people/chat-client-store', async (original) => {
  const snapshot = { status: 'ready', accountId: 'acct_me', reachable: true, groups: [] }
  return {
    ...(await original<typeof ChatClientStore>()),
    getChatClientStore: () => ({
      api: { createGroupInvite },
      subscribe: () => () => {},
      getSnapshot: () => snapshot,
      refreshBotDirectory: async () => true
    })
  }
})
vi.mock('@/components/conversations/use-conversation-sidebar-tree', () => ({
  useConversationSidebarTree: () => ({
    originKey: 'origin',
    items: [],
    hasChildren: false,
    hasActiveVisibleChild: false,
    expanded: false,
    toggleExpanded: () => {},
    counts: { needsYou: 0, working: 0, waiting: 0, done: 0 }
  })
}))

type Member = GroupConversationView['members'][number]
const person = (id: string, displayName: string, role: Member['role']): Member => ({
  kind: 'person',
  accountId: AccountIdSchema.parse(id),
  displayName,
  avatarUrl: null,
  role,
  membershipState: 'active',
  lastDeliveredSequence: 0,
  lastReadSequence: 0,
  joinedAt: '2027-01-01T00:00:00Z',
  leftAt: null
})
const OTHERS = [person('acct_noa', 'Noa', 'member'), person('acct_ivo', 'Ivo', 'member')]
const groupWhereIAm = (role: Member['role'], others = OTHERS): GroupConversationView => ({
  id: GROUP,
  kind: 'group',
  title: 'Spring launch',
  groupAvatarAsset: null,
  origin: 'native',
  syncState: 'synced',
  folderWorkspaceId: null,
  speakingMode: 'when_mentioned',
  closedAt: null,
  closedByAccountId: null,
  members: [person(ME, 'Mara', role), ...others],
  botMembers: [],
  latestSequence: 0,
  deliveredSequence: 0,
  readSequence: 0,
  unreadCount: 0,
  needsYouCount: 0,
  lastMessage: null,
  sidebarOrder: null,
  updatedAt: '2027-01-01T00:00:00Z'
})

const HEADER_GROUP: BotGroup = {
  id: GROUP,
  name: 'Spring launch',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'spring-launch',
  folderWorkspaceId: 'workspace',
  speaking: 'when_mentioned',
  members: []
}

let writeClipboardText: ReturnType<typeof stubInvitesApi>['writeClipboardText']
beforeEach(() => {
  ;({ writeClipboardText } = stubInvitesApi())
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN })
  const answer: Partial<GroupInviteView> = { inviteId: 'new', conversationId: GROUP, url: WEB_URL }
  createGroupInvite.mockResolvedValue({ ok: true, value: answer })
})
afterEach(() => {
  cleanup()
  closeInviteDialog()
  vi.unstubAllGlobals()
  createGroupInvite.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function openRowMenu(role: Member['role']): void {
  const { container } = renderInvites(
    <UnifiedGroupRow
      group={groupWhereIAm(role)}
      accountId={ME}
      localBots={[]}
      isActive={false}
      onSelect={() => {}}
      onManageMembers={() => {}}
    />
  )
  fireEvent.contextMenu(container.querySelector('[data-unified-group-row]')!)
}

function openHeaderMenu(role: Member['role']): void {
  renderInvites(
    <BotGroupPanelHeader
      group={HEADER_GROUP}
      unifiedGroup={groupWhereIAm(role)}
      members={[]}
      membersState="none"
      needsYou={0}
      working={0}
      next={null}
      now={0}
      filter={null}
    />
  )
  fireEvent.keyDown(screen.getByRole('button', { name: /more/i }), { key: 'Enter' })
}

describe.each([
  ['the group’s row', openRowMenu],
  ['the group’s header', openHeaderMenu]
])('%s', (_name, openMenu) => {
  it('copies the website address', async () => {
    openMenu('owner')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Copy invite link' }))
    await waitFor(() => expect(writeClipboardText.mock.calls).toEqual([[WEB_URL]]))
  })

  it('leads an admin to the group’s links and requests', async () => {
    openMenu('admin')
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Invites and requests…' }))
    expect(getInviteDialogRequest()?.view).toEqual({ kind: 'group', conversationId: GROUP })
  })

  it('offers neither to a member, whom the service would refuse', async () => {
    openMenu('member')
    expect(await screen.findAllByRole('menuitem')).not.toHaveLength(0)
    expect(screen.queryByRole('menuitem', { name: 'Copy invite link' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Invites and requests…' })).toBeNull()
  })
})

describe('the member list', () => {
  const open = (role: Member['role'], others = OTHERS): void => {
    renderInvites(
      <BotGroupMembersDialog unifiedGroup={groupWhereIAm(role, others)} onClose={() => {}} />
    )
  }

  it('copies the website address', async () => {
    open('owner')
    fireEvent.click(await screen.findByRole('button', { name: 'Copy invite link' }))
    await waitFor(() => expect(writeClipboardText.mock.calls).toEqual([[WEB_URL]]))
  })

  it.each(['owner', 'admin'] as const)(
    'lets an %s invite the first person, and leads to the links',
    async (role) => {
      open(role, [])
      fireEvent.click(await screen.findByRole('button', { name: 'Manage links' }))
      expect(getInviteDialogRequest()?.view).toEqual({ kind: 'group', conversationId: GROUP })
      fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }))
      await waitFor(() => expect(writeClipboardText.mock.calls).toEqual([[WEB_URL]]))
    }
  )

  it.each([
    ['with others', OTHERS],
    ['alone', []]
  ])('offers no link to a member %s', (_name, others) => {
    open('member', others)
    expect(screen.queryByRole('button', { name: 'Copy invite link' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Manage links' })).toBeNull()
  })
})
