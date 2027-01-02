// Shared by the invite window tests: a signed-in window whose invite service is stubbed.
import { render, type RenderResult } from '@testing-library/react'
import { vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ConversationIdSchema,
  type ConversationId
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type {
  InvitePreview,
  InviteRedemption,
  InvitesApi,
  RedeemedInvite
} from '../../../../shared/invites/invite-view'
import type { KnotportProfileAuthStatus } from '../../../../shared/knotport-profiles/knotport-profiles'
import { PeopleSourceContext, type PeopleSource } from '../people/people-source'
import type { ContactView, PeopleSnapshot, ReadyPeopleSnapshot } from '../people/people-view-model'

/** Every invite here is read at this moment. */
export function stopClock(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-02T12:00:00Z') })
}

export const ME = AccountIdSchema.parse('acct_me')
export const OTHER = AccountIdSchema.parse('acct_other')
export const NOA = AccountIdSchema.parse('acct_noa')
export const GROUP = ConversationIdSchema.parse('0190d1a0-0000-7000-8000-000000000001')
export const PERSONAL_TOKEN = `p_${'Ab3_'.repeat(8)}`
export const GROUP_TOKEN = `g_${'Cd4-'.repeat(8)}`

export const SIGNED_IN: KnotportProfileAuthStatus = {
  activeProfileId: 'p',
  configured: true,
  state: 'connected',
  persistence: 'encrypted',
  cloud: {
    cloudProfileId: 'p',
    userId: ME,
    self: { knotportId: 'mara' },
    email: 'mara@example.com',
    linkedAt: 1
  }
}
/** The same profile after someone else signed in. */
export const OTHER_SIGNED_IN: KnotportProfileAuthStatus = {
  ...SIGNED_IN,
  cloud: { ...SIGNED_IN.cloud!, userId: OTHER, self: { knotportId: 'ida' }, linkedAt: 2 }
}
export const SIGNED_OUT: KnotportProfileAuthStatus = {
  activeProfileId: 'p',
  configured: true,
  state: 'local',
  persistence: 'none'
}

export const READY: ReadyPeopleSnapshot = {
  kind: 'ready',
  connection: 'connected',
  accountId: ME,
  myHandle: '@mara',
  contacts: [],
  incoming: [],
  outgoing: []
}

/** Noa as a contact, with the chat the two have if there is one yet. */
export const noaWith = (conversation: ConversationId | null): ContactView => ({
  id: NOA,
  name: 'Noa Lind',
  handle: '@noa',
  face: { kind: 'generated', seed: 'noa' },
  presence: { kind: 'unknown' },
  agentsAllowed: false,
  ...(conversation ? { conversation: { id: conversation, unreadCount: 0 } } : {})
})

export const PERSONAL_PREVIEW: InvitePreview = {
  status: 'valid',
  relationship: 'none',
  kind: 'personal',
  inviter: { name: 'Noa Lind', handle: 'noa', avatarUrl: null, avatarSeed: 'noa' },
  note: 'See you at the workshop',
  expiresAt: '2027-01-08T12:01:00Z',
  group: null
}
export const GROUP_PREVIEW: InvitePreview = {
  ...PERSONAL_PREVIEW,
  kind: 'group',
  inviter: { name: 'Noa Lind', handle: null, avatarUrl: null, avatarSeed: null },
  note: null,
  group: {
    name: 'Spring launch',
    avatarSeed: 'spring',
    memberCount: 4,
    botCount: 1,
    requiresApproval: false
  }
}
/** What the service says about a link that leads nowhere for this account. */
export const bare = (
  status: InvitePreview['status'],
  relationship: InvitePreview['relationship'] = 'none'
): InvitePreview => ({
  status,
  relationship,
  kind: null,
  inviter: null,
  note: null,
  expiresAt: null,
  group: null
})

export const redeemed = (redemption: InviteRedemption, chatVerified = true): RedeemedInvite => ({
  redemption,
  chatVerified
})

export function stubInvitesApi(overrides: Partial<InvitesApi> = {}) {
  const off = async () => ({ ok: false as const, error: { kind: 'off' as const } })
  const invites = {
    onPending: vi.fn<InvitesApi['onPending']>(() => () => {}),
    peekPending: vi.fn<InvitesApi['peekPending']>(async () => null),
    clearPending: vi.fn<InvitesApi['clearPending']>(async () => {}),
    resolve: vi.fn<InvitesApi['resolve']>(off),
    redeem: vi.fn<InvitesApi['redeem']>(off),
    prepareChat: vi.fn<InvitesApi['prepareChat']>(async () => ({ ok: true, value: undefined })),
    createPersonal: vi.fn<InvitesApi['createPersonal']>(off),
    listPersonal: vi.fn<InvitesApi['listPersonal']>(async () => ({ ok: true, value: [] })),
    revokePersonal: vi.fn<InvitesApi['revokePersonal']>(off)
  }
  Object.assign(invites, overrides)
  const writeClipboardText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('api', { ...window.api, invites, ui: { writeClipboardText } })
  return { invites, writeClipboardText }
}

/** A people source whose state a test can change. */
export function peopleSource(signedIn = true, contacts: readonly ContactView[] = []) {
  let snapshot: PeopleSnapshot = signedIn ? { ...READY, contacts } : { kind: 'off' }
  const listeners = new Set<() => void>()
  const unused = async (): Promise<never> => {
    throw new Error('unused')
  }
  const refresh = vi.fn(async () => {})
  const findPerson = vi.fn<PeopleSource['findPerson']>(async () => null)
  const source: PeopleSource = {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    refresh,
    findPerson,
    sendRequest: unused,
    answerRequest: unused,
    setUseMyAgents: unused,
    removeContact: unused
  }
  const show = (next: PeopleSnapshot): void => {
    snapshot = next
    listeners.forEach((listener) => listener())
  }
  return {
    source,
    findPerson,
    refresh,
    show,
    signIn: () => show(READY)
  }
}

export function renderInvites(
  node: React.ReactNode,
  source: PeopleSource = peopleSource().source
): RenderResult {
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <PeopleSourceContext.Provider value={source}>{node}</PeopleSourceContext.Provider>
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}
