// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import type * as ChatClientStore from '../people/chat-client-store'
import { JoinInviteDialog } from './JoinInviteDialog'
import {
  GROUP,
  GROUP_PREVIEW,
  GROUP_TOKEN,
  ME,
  NOA,
  noaWith,
  peopleSource,
  PERSONAL_PREVIEW,
  PERSONAL_TOKEN,
  READY,
  redeemed,
  renderInvites,
  SIGNED_IN,
  stubInvitesApi
} from './invite-test-fixtures'

const CHAT = GROUP
const chat = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  return { accountId: 'acct_me', groups: new Array<{ id: string }>(), listeners }
})
vi.mock('../people/chat-client-store', async (original) => ({
  ...(await original<typeof ChatClientStore>()),
  getChatClientStore: () => ({
    api: null,
    subscribe: (listener: () => void) => {
      chat.listeners.add(listener)
      return () => chat.listeners.delete(listener)
    },
    getSnapshot: () => ({ status: 'ready', accountId: chat.accountId, groups: chat.groups })
  })
}))

const openGroupChat = vi.fn()
const openContactChat = vi.fn()
beforeEach(() => {
  chat.groups = []
  chat.accountId = ME
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  useAppStore.setState({
    knotportProfileAuthStatus: SIGNED_IN,
    openGroupChat,
    openContactChat,
    setSidebarPage: vi.fn()
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

async function accept(
  kind: 'personal' | 'group',
  conversationId: ConversationId | null = CHAT,
  chatVerified = true
) {
  const people = peopleSource()
  const onClose = vi.fn()
  const { invites } = stubInvitesApi({
    resolve: vi.fn(async () => ({
      ok: true as const,
      value: kind === 'group' ? GROUP_PREVIEW : PERSONAL_PREVIEW
    })),
    redeem: vi.fn(async () => ({
      ok: true as const,
      value: redeemed(
        kind === 'group'
          ? { outcome: 'opened', kind: 'group', conversationId: GROUP }
          : {
              outcome: 'opened',
              kind: 'personal',
              accountId: NOA,
              name: 'Noa Lind',
              conversationId
            },
        chatVerified
      )
    }))
  })
  const view = renderInvites(
    <JoinInviteDialog invite={kind === 'group' ? GROUP_TOKEN : PERSONAL_TOKEN} onClose={onClose} />,
    people.source
  )
  const name = kind === 'group' ? 'Join group' : 'Accept'
  fireEvent.click(await screen.findByRole('button', { name }))
  await waitFor(() => expect(invites.redeem).toHaveBeenCalled())
  return { invites, people, onClose, view }
}

const passWait = (): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(5_000)
  })

it('opens a new contact by the chat the service named, once the list shows it', async () => {
  const { people, onClose, invites } = await accept('personal')
  // A contact whose chat is not here yet is not enough.
  await act(async () => people.show({ ...READY, contacts: [noaWith(null)] }))
  expect(openContactChat).not.toHaveBeenCalled()
  act(() => people.show({ ...READY, contacts: [noaWith(CHAT)] }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(openContactChat.mock.calls).toEqual([[{ accountId: ME, personId: NOA }]])
  expect(invites.prepareChat).not.toHaveBeenCalled()
})

it('opens the contact when the service named no chat', async () => {
  const { people, onClose } = await accept('personal', null)
  act(() => people.show({ ...READY, contacts: [noaWith(null)] }))
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(openContactChat).toHaveBeenCalledWith({ accountId: ME, personId: NOA })
})

it('offers to open again when the chat does not come, and never accepts twice', async () => {
  const { invites, onClose } = await accept('group')
  await passWait()
  const retry = await screen.findByRole('button', { name: 'Retry open' })
  expect(onClose).not.toHaveBeenCalled()

  invites.prepareChat.mockResolvedValueOnce({ ok: false, error: { kind: 'unreachable' } })
  fireEvent.click(retry)
  await waitFor(() => expect(invites.prepareChat).toHaveBeenCalledTimes(1))
  const again = await screen.findByRole('button', { name: 'Retry open' })

  invites.prepareChat.mockImplementationOnce(async () => {
    chat.groups = [{ id: GROUP }]
    return { ok: true, value: undefined }
  })
  fireEvent.click(again)
  await waitFor(() => expect(onClose).toHaveBeenCalled())
  expect(invites.prepareChat).toHaveBeenLastCalledWith({
    accountId: ME,
    accepted: { outcome: 'opened', kind: 'group', conversationId: GROUP }
  })
  expect(openGroupChat.mock.calls).toEqual([[{ accountId: ME, conversationId: GROUP }]])
  expect(invites.redeem).toHaveBeenCalledTimes(1)
})

it.each(['group', 'personal'] as const)(
  'opens no %s chat from the lists here once the service refuses it',
  async (kind) => {
    const { invites, people, onClose } = await accept(kind)
    await passWait()
    const retry = await screen.findByRole('button', { name: 'Retry open' })
    // The lists still show it, and say so again while the service is asked.
    const showStale = (): void => {
      chat.groups = [{ id: GROUP }]
      chat.listeners.forEach((listener) => listener())
      people.show({ ...READY, contacts: [noaWith(CHAT)] })
    }
    invites.prepareChat.mockImplementationOnce(async () => {
      showStale()
      return { ok: false, error: { kind: 'unreachable' } }
    })
    fireEvent.click(retry)
    expect(await screen.findByRole('button', { name: 'Retry open' })).toBeTruthy()
    await passWait()
    expect(invites.prepareChat).toHaveBeenCalledTimes(1)
    expect(openGroupChat).not.toHaveBeenCalled()
    expect(openContactChat).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  }
)

it.each(['group', 'personal'] as const)(
  'opens no stale %s chat when the first look at it failed, and only looks again',
  async (kind) => {
    // Lost already, but the lists here have not heard of it.
    chat.groups = [{ id: GROUP }]
    const { invites, people, onClose } = await accept(kind, CHAT, false)
    act(() => people.show({ ...READY, contacts: [noaWith(CHAT)] }))
    const retry = await screen.findByRole('button', { name: 'Retry open' })
    await passWait()
    expect(openGroupChat).not.toHaveBeenCalled()
    expect(openContactChat).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(invites.prepareChat).not.toHaveBeenCalled()

    invites.prepareChat.mockResolvedValueOnce({ ok: true, value: undefined })
    fireEvent.click(retry)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(kind === 'group' ? openGroupChat : openContactChat).toHaveBeenCalledTimes(1)
    expect(invites.prepareChat).toHaveBeenCalledTimes(1)
    expect(invites.redeem).toHaveBeenCalledTimes(1)
  }
)

it('takes nobody to a chat after the window was closed', async () => {
  const { view } = await accept('group')
  view.unmount()
  chat.groups = [{ id: GROUP }]
  chat.listeners.forEach((listener) => listener())
  await passWait()
  expect(openGroupChat).not.toHaveBeenCalled()
})

it('opens no group from another account’s list', async () => {
  chat.accountId = 'acct_other'
  chat.groups = [{ id: GROUP }]
  await accept('group')
  await passWait()
  expect(await screen.findByRole('button', { name: 'Retry open' })).toBeTruthy()
  expect(openGroupChat).not.toHaveBeenCalled()
})
