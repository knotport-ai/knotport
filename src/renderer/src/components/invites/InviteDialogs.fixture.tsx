// The invite windows in every state a person can meet, with the service's answers stubbed.
import { defineFixture, type ComponentFixture } from '../../component-fixtures/component-fixture'
import { createWebPeopleApi } from '@/web/preload-api/people/web-people-api'
import {
  ConversationIdSchema,
  type GroupInviteView,
  type GroupJoinRequestView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type {
  InvitePreview,
  InviteResult,
  PersonalInvite
} from '../../../../shared/invites/invite-view'
import type { KnotportProfileAuthStatus } from '../../../../shared/knotport-profiles/knotport-profiles'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import { PeopleSourceContext, type PeopleSource } from '../people/people-source'
import type { PeopleSnapshot } from '../people/people-view-model'
import { GroupInviteDialog } from './GroupInviteDialog'
import { JoinInviteDialog } from './JoinInviteDialog'
import { PersonalInviteDialog } from './PersonalInviteDialog'

const ME = AccountIdSchema.parse('acct_fixture_me')
const GROUP = ConversationIdSchema.parse('0190d1a0-0000-7000-8000-00000000f001')
const PERSONAL_LINK = `p_${'Rk7dQ2mXw9'.repeat(3)}ab`
const GROUP_LINK = `g_${'Zt4bN8cVy1'.repeat(3)}ab`
const DAY = 86_400_000
const inDays = (days: number): string => new Date(Date.now() + days * DAY + 60_000).toISOString()

const SIGNED_IN: KnotportProfileAuthStatus = {
  activeProfileId: 'fixture',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'fixture',
    userId: ME,
    self: { knotportId: 'marabrandt' },
    email: 'mara@example.com',
    displayName: 'Mara Brandt',
    linkedAt: 1
  }
}
const SIGNED_OUT: KnotportProfileAuthStatus = {
  activeProfileId: 'fixture',
  configured: true,
  state: 'local',
  persistence: 'none'
}

const READY: PeopleSnapshot = {
  kind: 'ready',
  connection: 'connected',
  accountId: ME,
  myHandle: '@marabrandt',
  contacts: [],
  incoming: [],
  outgoing: []
}
const OFF: PeopleSnapshot = { kind: 'off' }

const PERSONAL: InvitePreview = {
  status: 'valid',
  relationship: 'none',
  kind: 'personal',
  inviter: { name: 'Noa Lind', handle: 'noa', avatarUrl: null, avatarSeed: 'noa-lind' },
  note: 'Good to meet you at the workshop! Let’s pick up the robotics demo here.',
  expiresAt: inDays(6),
  group: null
}
const TEAM: InvitePreview = {
  status: 'valid',
  relationship: 'none',
  kind: 'group',
  inviter: { name: 'Noa Lind', handle: null, avatarUrl: null, avatarSeed: null },
  note: null,
  expiresAt: inDays(6),
  group: {
    name: 'Spring launch',
    avatarSeed: 'spring-launch',
    memberCount: 4,
    botCount: 2,
    requiresApproval: false
  }
}
const ended = (status: InvitePreview['status']): InvitePreview => ({
  status,
  relationship: 'none',
  kind: null,
  inviter: null,
  note: null,
  expiresAt: null,
  group: null
})

function peopleSource(snapshot: PeopleSnapshot): PeopleSource {
  const unused = (): Promise<never> => Promise.reject(new Error('unused in this fixture'))
  return {
    subscribe: () => () => {},
    getSnapshot: () => snapshot,
    refresh: () => Promise.resolve(),
    findPerson: () => Promise.resolve(null),
    sendRequest: unused,
    answerRequest: unused,
    setUseMyAgents: unused,
    removeContact: unused
  }
}

function stubInvites(
  preview: InviteResult<InvitePreview>,
  links: readonly PersonalInvite[] = []
): void {
  const base = createWebPeopleApi().invites!
  window.api.invites = {
    ...base,
    resolve: () => Promise.resolve(preview),
    redeem: () =>
      Promise.resolve({
        ok: true,
        value: { redemption: { outcome: 'pending_approval' }, chatVerified: false }
      }),
    listPersonal: () => Promise.resolve({ ok: true, value: [...links] }),
    createPersonal: () =>
      Promise.resolve({
        ok: true,
        value: {
          ...LINKS[0]!,
          inviteId: 'new',
          url: `https://knotport.com/invite/${PERSONAL_LINK}`
        }
      })
  }
}

const LINKS: readonly PersonalInvite[] = [
  {
    inviteId: '1',
    tokenHint: 'p_rTWk',
    status: 'valid',
    note: 'For the workshop group',
    maxUses: 25,
    useCount: 7,
    expiresAt: inDays(5),
    createdAt: inDays(-2)
  },
  {
    inviteId: '2',
    tokenHint: 'p_9bHm',
    status: 'valid',
    note: null,
    maxUses: null,
    useCount: 0,
    expiresAt: inDays(1),
    createdAt: inDays(-6)
  }
]

const GROUP_LINKS: readonly GroupInviteView[] = [
  {
    inviteId: '1',
    conversationId: GROUP,
    url: null,
    tokenHint: 'g_Zt4b',
    createdByAccountId: ME,
    expiresAt: inDays(5),
    maxUses: null,
    useCount: 3,
    revokedAt: null,
    createdAt: inDays(-2),
    showNameInPreview: false,
    requiresApproval: true
  }
]
const ASKED: readonly GroupJoinRequestView[] = [
  {
    requestId: 'r1',
    conversationId: GROUP,
    accountId: AccountIdSchema.parse('acct_fixture_ida'),
    name: 'Ida Solberg',
    handle: 'idasolberg',
    avatarUrl: null,
    createdAt: new Date(Date.now() - 25 * 60_000).toISOString()
  },
  {
    requestId: 'r2',
    conversationId: GROUP,
    accountId: AccountIdSchema.parse('acct_fixture_tom'),
    name: 'Tomás Rivera',
    handle: null,
    avatarUrl: null,
    createdAt: new Date(Date.now() - 3 * 3_600_000).toISOString()
  }
]

function stubGroup(requests: readonly GroupJoinRequestView[]): void {
  resetChatClientStoreForTest()
  const chat = window.api.chat
  window.api.chat = {
    ...chat,
    snapshot: () =>
      Promise.resolve({
        status: 'ready',
        accountId: ME,
        reachable: true,
        realtimeConnected: true,
        conversationsByPeer: {},
        revision: 1,
        groups: [
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the window reads only the group's id and title.
          {
            kind: 'group',
            id: GROUP,
            title: 'Spring launch',
            members: [],
            botMembers: [],
            closedAt: null
          } as never
        ]
      }),
    listGroupInvites: () => Promise.resolve({ ok: true, value: [...GROUP_LINKS] }),
    listGroupJoinRequests: () => Promise.resolve({ ok: true, value: [...requests] }),
    updateGroupInvite: ({ showNameInPreview = false, requiresApproval = true }) =>
      Promise.resolve({
        ok: true,
        value: { ...GROUP_LINKS[0]!, showNameInPreview, requiresApproval }
      }),
    createGroupInvite: () =>
      Promise.resolve({
        ok: true,
        value: {
          ...GROUP_LINKS[0]!,
          inviteId: 'new',
          tokenHint: 'g_Zt4b',
          useCount: 0,
          url: `https://knotport.com/invite/${GROUP_LINK}`
        }
      })
  }
}

async function press(label: string): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 200))
  const button = [...document.querySelectorAll('button')].find((entry) =>
    entry.textContent?.includes(label)
  )
  button?.click()
  await new Promise((resolve) => setTimeout(resolve, 300))
}

function screen(
  dialog: React.JSX.Element,
  options: Partial<ComponentFixture> & { snapshot?: PeopleSnapshot } = {}
): ComponentFixture {
  const { snapshot = READY, ...rest } = options
  const source = peopleSource(snapshot)
  return defineFixture({
    width: 760,
    store: { knotportProfileAuthStatus: snapshot.kind === 'off' ? SIGNED_OUT : SIGNED_IN },
    render: () => (
      <ConfirmationDialogProvider>
        <PeopleSourceContext.Provider value={source}>{dialog}</PeopleSourceContext.Provider>
      </ConfirmationDialogProvider>
    ),
    ...rest
  })
}

const join = (preview: InvitePreview, invite = PERSONAL_LINK): ComponentFixture =>
  screen(<JoinInviteDialog invite={invite} onClose={() => {}} />, {
    setup: () => stubInvites({ ok: true, value: preview })
  })

export const enter = screen(<JoinInviteDialog invite={null} onClose={() => {}} />)
export const signedOut = screen(
  <JoinInviteDialog invite={PERSONAL_LINK} saved onClose={() => {}} />,
  {
    snapshot: OFF
  }
)
export const personal = join(PERSONAL)
export const group = join(TEAM, GROUP_LINK)
export const privateGroup = join(
  { ...TEAM, group: { ...TEAM.group!, name: null, requiresApproval: true } },
  GROUP_LINK
)
export const ownLink = join({ ...PERSONAL, relationship: 'own_invite' })
export const ownLinkEnded = join({ ...ended('expired'), relationship: 'own_invite' })
export const alreadyMember = join({ ...TEAM, relationship: 'already_member' }, GROUP_LINK)
export const waiting = join({ ...ended('exhausted'), relationship: 'pending_approval' }, GROUP_LINK)
export const expired = join(ended('expired'))
export const badCode = join(ended('invalid'), 'H6B9-6BX4')
export const unable = join({ ...ended('valid'), relationship: 'unable_to_join' }, GROUP_LINK)
export const unreachable = screen(<JoinInviteDialog invite={PERSONAL_LINK} onClose={() => {}} />, {
  setup: () => stubInvites({ ok: false, error: { kind: 'unreachable' } })
})

export const unreachableSaved = screen(
  <JoinInviteDialog invite={PERSONAL_LINK} saved onClose={() => {}} />,
  { setup: () => stubInvites({ ok: false, error: { kind: 'unreachable' } }) }
)
export const chatNotOpened = screen(
  <JoinInviteDialog invite={PERSONAL_LINK} onClose={() => {}} />,
  {
    setup: () => {
      stubInvites({ ok: true, value: PERSONAL })
      window.api.invites!.redeem = () =>
        Promise.resolve({
          ok: true,
          value: {
            redemption: {
              outcome: 'opened',
              kind: 'personal',
              accountId: AccountIdSchema.parse('acct_fixture_noa'),
              name: 'Noa Lind',
              conversationId: GROUP
            },
            chatVerified: false
          }
        })
    },
    interact: () => press('Accept')
  }
)

const managePersonal = { ok: true, value: PERSONAL } as const
export const personalLinks = screen(<PersonalInviteDialog onClose={() => {}} />, {
  setup: () => stubInvites(managePersonal, LINKS)
})
export const personalLinkMade = screen(<PersonalInviteDialog onClose={() => {}} />, {
  setup: () => stubInvites(managePersonal, LINKS),
  interact: () => press('Create and copy link')
})
export const groupLinks = screen(<GroupInviteDialog conversationId={GROUP} onClose={() => {}} />, {
  setup: () => stubGroup(ASKED)
})
export const groupLinkEdit = screen(
  <GroupInviteDialog conversationId={GROUP} onClose={() => {}} />,
  { setup: () => stubGroup([]), interact: () => press('Edit') }
)
export const groupLinkMade = screen(
  <GroupInviteDialog conversationId={GROUP} onClose={() => {}} />,
  { setup: () => stubGroup([]), interact: () => press('Create and copy link') }
)
export const groupAlreadyAnswered = screen(
  <GroupInviteDialog conversationId={GROUP} onClose={() => {}} />,
  {
    setup: () => {
      stubGroup(ASKED)
      const left = [...ASKED]
      window.api.chat.listGroupJoinRequests = () => Promise.resolve({ ok: true, value: [...left] })
      window.api.chat.decideGroupJoinRequest = () => {
        left.shift()
        return Promise.resolve({ ok: false, error: { kind: 'not-found' } })
      }
    },
    interact: () => press('Approve')
  }
)
