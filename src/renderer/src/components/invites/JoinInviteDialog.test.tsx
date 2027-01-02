// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { InvitePreview, InviteRefusal } from '../../../../shared/invites/invite-view'
import { resetChatClientStoreForTest } from '../people/chat-client-store'
import type * as ChatClientStore from '../people/chat-client-store'
import { closeInviteDialog, getInviteDialogRequest } from './invite-dialog-store'
import {
  bare,
  GROUP,
  GROUP_PREVIEW,
  GROUP_TOKEN,
  ME,
  NOA,
  noaWith,
  peopleSource,
  PERSONAL_PREVIEW,
  PERSONAL_TOKEN,
  redeemed,
  renderInvites,
  SIGNED_IN,
  stopClock,
  stubInvitesApi
} from './invite-test-fixtures'
import { JoinInviteDialog } from './JoinInviteDialog'

const openGroupChat = vi.fn()
const openContactChat = vi.fn()
const setSidebarPage = vi.fn()

vi.mock('../people/chat-client-store', async (original) => ({
  ...(await original<typeof ChatClientStore>()),
  getChatClientStore: () => ({
    api: null,
    subscribe: () => () => {},
    getSnapshot: () => ({
      status: 'ready',
      accountId: 'acct_me',
      groups: [{ id: '0190d1a0-0000-7000-8000-000000000001' }]
    })
  })
}))

beforeEach(() => {
  stopClock()
  resetChatClientStoreForTest()
  useAppStore.setState({
    knotportProfileAuthStatus: SIGNED_IN,
    openGroupChat,
    openContactChat,
    setSidebarPage
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  closeInviteDialog()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

function show(preview: InvitePreview, invite: string | null = PERSONAL_TOKEN) {
  const api = stubInvitesApi({
    resolve: vi.fn(async () => ({ ok: true as const, value: preview }))
  })
  const onClose = vi.fn()
  renderInvites(
    <JoinInviteDialog invite={invite} onClose={onClose} />,
    peopleSource(true, [noaWith(null)]).source
  )
  return { ...api, onClose }
}

describe('opening an invite', () => {
  it('shows who a personal invite is from and accepts it only on a press', async () => {
    const { invites, onClose } = show(PERSONAL_PREVIEW)
    expect(await screen.findByText('Connect with Noa Lind?')).toBeTruthy()
    for (const text of ['@noa', 'See you at the workshop', 'Expires in 6 days']) {
      expect(screen.getByText(text)).toBeTruthy()
    }
    expect(invites.resolve).toHaveBeenCalledWith({ invite: PERSONAL_TOKEN, accountId: ME })
    expect(invites.redeem).not.toHaveBeenCalled()

    invites.redeem.mockResolvedValue({
      ok: true,
      value: redeemed({
        outcome: 'opened',
        kind: 'personal',
        accountId: NOA,
        name: 'Noa Lind',
        conversationId: null
      })
    })
    fireEvent.click(button('Accept'))
    fireEvent.click(screen.getByRole('button', { name: /Accept/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(invites.redeem).toHaveBeenCalledTimes(1)
    // Without a conversation yet, the contact opens it.
    expect(setSidebarPage).toHaveBeenCalledWith('people')
    expect(openContactChat).toHaveBeenCalledWith({ accountId: ME, personId: NOA })
    expect(invites.clearPending).toHaveBeenCalledWith({ invite: PERSONAL_TOKEN })
  })

  it('shows a group and opens its chat after joining', async () => {
    const { invites } = show(GROUP_PREVIEW, GROUP_TOKEN)
    expect(await screen.findByText('Join Spring launch?')).toBeTruthy()
    expect(screen.getByText('4 people · 1 bot')).toBeTruthy()
    expect(screen.getByText('Invited by Noa Lind')).toBeTruthy()
    invites.redeem.mockResolvedValue({
      ok: true,
      value: redeemed({ outcome: 'opened', kind: 'group', conversationId: GROUP })
    })
    fireEvent.click(button('Join group'))
    await waitFor(() =>
      expect(openGroupChat).toHaveBeenCalledWith({ accountId: ME, conversationId: GROUP })
    )
  })

  it('names no hidden group, and asks an admin where the link says so', async () => {
    const { invites, onClose } = show(
      { ...GROUP_PREVIEW, group: { ...GROUP_PREVIEW.group!, name: null, requiresApproval: true } },
      GROUP_TOKEN
    )
    expect(await screen.findByText('Join this private group?')).toBeTruthy()
    expect(screen.getByText('Private group')).toBeTruthy()
    expect(screen.getByText('An owner or admin has to let you in.')).toBeTruthy()
    invites.redeem.mockResolvedValue({ ok: true, value: redeemed({ outcome: 'pending_approval' }) })
    fireEvent.click(button('Request to join'))
    expect(await screen.findByText('Waiting to be let in')).toBeTruthy()
    expect(openGroupChat).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('an invite that leads somewhere else', () => {
  it.each<[string, InvitePreview, string]>([
    ['expired', bare('expired'), 'This invite has expired'],
    ['revoked', bare('revoked'), 'This invite was turned off'],
    ['exhausted', bare('exhausted'), 'This invite is used up'],
    ['invalid', bare('invalid'), 'This invite doesn’t work'],
    ['refused', bare('valid', 'unable_to_join'), 'You can’t use this invite'],
    ['refused and expired', bare('expired', 'unable_to_join'), 'You can’t use this invite'],
    // The relationship decides first: a used-up link can be the one this person asked through.
    ['already asked', bare('exhausted', 'pending_approval'), 'Waiting to be let in']
  ])('says so when it is %s and offers nothing to accept', async (_name, preview, title) => {
    const { invites } = show(preview, GROUP_TOKEN)
    expect(await screen.findByText(title)).toBeTruthy()
    for (const name of ['Accept', 'Join group', 'Request to join', 'Open chat']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    expect(invites.redeem).not.toHaveBeenCalled()
  })

  it('opens the chat of a group this account is in, also through an ended link', async () => {
    const { invites } = show(
      { ...GROUP_PREVIEW, status: 'expired', relationship: 'already_member' },
      GROUP_TOKEN
    )
    expect(await screen.findByText('You’re already in Spring launch')).toBeTruthy()
    invites.redeem.mockResolvedValue({
      ok: true,
      value: redeemed({ outcome: 'opened', kind: 'group', conversationId: GROUP })
    })
    fireEvent.click(button('Open chat'))
    await waitFor(() => expect(openGroupChat).toHaveBeenCalled())
  })

  it('opens the chat of someone who is a contact already', async () => {
    show({ ...PERSONAL_PREVIEW, relationship: 'already_connected' })
    expect(await screen.findByText('You and Noa Lind are already contacts')).toBeTruthy()
    expect(button('Open chat')).toBeTruthy()
  })

  it('offers to share and manage the account’s own link', async () => {
    const { writeClipboardText, invites } = show({
      ...PERSONAL_PREVIEW,
      relationship: 'own_invite'
    })
    expect(await screen.findByText('This is your own invite link')).toBeTruthy()
    fireEvent.click(button('Copy'))
    expect(await screen.findByText('Copied')).toBeTruthy()
    expect(writeClipboardText).toHaveBeenCalledWith(`https://knotport.com/invite/${PERSONAL_TOKEN}`)
    fireEvent.click(button('Manage links'))
    expect(getInviteDialogRequest()?.view).toEqual({ kind: 'personal' })
    expect(invites.redeem).not.toHaveBeenCalled()
  })

  it.each([
    ['expired', 'Your invite link has expired'],
    ['revoked', 'Your invite link was turned off'],
    ['exhausted', 'Your invite link is used up']
  ] as const)('only leads to the links when the own one is %s', async (status, title) => {
    show(bare(status, 'own_invite'))
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
    expect(button('Manage links')).toBeTruthy()
  })

  it('offers no copy of an own link the service only refused', async () => {
    const { invites } = show(PERSONAL_PREVIEW)
    await screen.findByText('Connect with Noa Lind?')
    invites.redeem.mockResolvedValue({
      ok: false,
      error: { kind: 'refused', reason: 'own-invite' }
    })
    fireEvent.click(button('Accept'))
    expect(await screen.findByText('This is your own invite link')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  })

  it.each<[InviteRefusal, string]>([
    ['exhausted', 'This invite is used up'],
    ['unable-to-connect', 'You can’t use this invite'],
    ['group-closed', 'This group is closed'],
    ['nearby-confirmation', 'Finish your Nearby request first']
  ])('ends when accepting answers %s', async (reason, title) => {
    const { invites } = show(PERSONAL_PREVIEW)
    await screen.findByText('Connect with Noa Lind?')
    invites.redeem.mockResolvedValue({ ok: false, error: { kind: 'refused', reason } })
    fireEvent.click(button('Accept'))
    expect(await screen.findByText(title)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
  })

  it('leaves a good invite acceptable after a failed try', async () => {
    const { invites } = show(PERSONAL_PREVIEW)
    await screen.findByText('Connect with Noa Lind?')
    invites.redeem.mockResolvedValue({ ok: false, error: { kind: 'unreachable' } })
    fireEvent.click(button('Accept'))
    expect(await screen.findByText('Couldn’t reach Knotport. Check your connection.')).toBeTruthy()
    expect(button('Accept')).toBeTruthy()
    expect(invites.clearPending).not.toHaveBeenCalled()
  })
})

describe('closing', () => {
  it('forgets an invite the person turned down', async () => {
    const { invites, onClose } = show(PERSONAL_PREVIEW)
    await screen.findByText('Connect with Noa Lind?')
    fireEvent.click(button('Not now'))
    expect(onClose).toHaveBeenCalled()
    expect(invites.clearPending).toHaveBeenCalledWith({ invite: PERSONAL_TOKEN })
    expect(invites.redeem).not.toHaveBeenCalled()
  })

  it('keeps an invite nothing could be read about, which can be tried again', async () => {
    const { invites } = stubInvitesApi({
      resolve: vi
        .fn()
        .mockResolvedValueOnce({ ok: false, error: { kind: 'unreachable' } })
        .mockResolvedValue({ ok: true, value: PERSONAL_PREVIEW })
    })
    const first = renderInvites(<JoinInviteDialog invite={PERSONAL_TOKEN} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }))
    expect(invites.clearPending).not.toHaveBeenCalled()
    fireEvent.click(button('Try again'))
    expect(await screen.findByText('Connect with Noa Lind?')).toBeTruthy()
    first.unmount()
  })

  it('forgets a saved invite that cannot be read only when asked to', async () => {
    const { invites } = stubInvitesApi({
      resolve: vi.fn(async () => ({ ok: false as const, error: { kind: 'unreachable' as const } }))
    })
    const onClose = vi.fn()
    renderInvites(<JoinInviteDialog invite={PERSONAL_TOKEN} saved onClose={onClose} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(invites.clearPending).not.toHaveBeenCalled()
    fireEvent.click(button('Forget this invite'))
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(invites.clearPending).toHaveBeenCalledWith({ invite: PERSONAL_TOKEN })
  })
})

describe('typing an invite', () => {
  function type(text: string): void {
    fireEvent.change(screen.getByLabelText('Invite link or code'), { target: { value: text } })
    fireEvent.click(button('Continue'))
  }

  it.each([
    'h6b9 6bx4',
    `https://knotport.com/invite/${GROUP_TOKEN}?from=mail`,
    `https://allchat.knotport.com/claim/${GROUP_TOKEN}`,
    `knotport://join/${GROUP_TOKEN}`,
    GROUP_TOKEN
  ])('reads %s and sends it as it was typed', async (text) => {
    const { invites } = show(GROUP_PREVIEW, null)
    expect(invites.resolve).not.toHaveBeenCalled()
    type(` ${text} `)
    expect(await screen.findByText('Join Spring launch?')).toBeTruthy()
    expect(invites.resolve).toHaveBeenCalledWith({ invite: text, accountId: ME })
    expect(invites.redeem).not.toHaveBeenCalled()
  })

  it('says when the text is no invite', () => {
    const { invites } = show(GROUP_PREVIEW, null)
    type('see you tomorrow')
    expect(screen.getByText('That’s not an invite link or code.')).toBeTruthy()
    expect(invites.resolve).not.toHaveBeenCalled()
  })

  it('explains a code that ran out and takes another', async () => {
    show(bare('invalid'), null)
    type('H6B9-6BX4')
    expect(await screen.findByText('This code doesn’t work')).toBeTruthy()
    fireEvent.click(button('Enter another'))
    expect(screen.getByLabelText('Invite link or code')).toBeTruthy()
  })

  it('looks a person up for a public profile link', async () => {
    const { invites } = stubInvitesApi()
    const people = peopleSource()
    renderInvites(<JoinInviteDialog invite={null} onClose={() => {}} />, people.source)
    type('https://knotport.com/@noa')
    await waitFor(() => expect(people.findPerson).toHaveBeenCalledWith('noa'))
    expect(invites.resolve).not.toHaveBeenCalled()
  })
})
