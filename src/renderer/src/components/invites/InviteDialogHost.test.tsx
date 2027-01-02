// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import type { GroupJoinRequestsChangedEvent } from '../../../../shared/conversations/chat-view'
import type { PendingInvite } from '../../../../shared/invites/invite-view'
import { InviteDialogHost } from './InviteDialogHost'
import type * as ChatClientStore from '../people/chat-client-store'
import { closeInviteDialog, getInviteDialogRequest } from './invite-dialog-store'
import {
  GROUP,
  peopleSource,
  PERSONAL_PREVIEW,
  PERSONAL_TOKEN,
  renderInvites,
  SIGNED_IN,
  SIGNED_OUT,
  stubInvitesApi
} from './invite-test-fixtures'

const joinRequests = vi.hoisted((): { listener: ((event: unknown) => void) | null } => ({
  listener: null
}))
vi.mock('../people/chat-client-store', async (original) => ({
  ...(await original<typeof ChatClientStore>()),
  getChatClientStore: () => ({
    api: {
      onJoinRequestsChanged: (listener: (event: unknown) => void) => {
        joinRequests.listener = listener
        return () => {}
      }
    },
    subscribe: () => () => {},
    getSnapshot: () => ({
      status: 'ready',
      accountId: 'acct_me',
      groups: [{ id: '0190d1a0-0000-7000-8000-000000000001', title: 'Spring launch' }]
    })
  })
}))

// The window loads on first use; a cold load is slower than a query waits.
beforeAll(() => import('./JoinInviteDialog'))
beforeEach(() => useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN }))
afterEach(() => {
  cleanup()
  act(() => closeInviteDialog())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function pendingApi(initial: PendingInvite | null) {
  let saved = initial
  let announce = (): void => {}
  const api = stubInvitesApi({
    onPending: (callback) => {
      announce = callback
      return () => {}
    },
    peekPending: vi.fn(async () => {
      const answer = saved
      saved = saved && { ...saved, fresh: false }
      return answer
    }),
    resolve: vi.fn(async () => ({ ok: true as const, value: PERSONAL_PREVIEW }))
  })
  return {
    ...api,
    arrive: (invite: string) => {
      saved = { invite, fresh: true }
      announce()
    }
  }
}

it('opens an invite that arrives while the window is open', async () => {
  const api = pendingApi(null)
  renderInvites(<InviteDialogHost held={false} />)
  await waitFor(() => expect(api.invites.peekPending).toHaveBeenCalled())
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => api.arrive(PERSONAL_TOKEN))
  expect(await screen.findByText('Connect with Noa Lind?')).toBeTruthy()
  expect(api.invites.redeem).not.toHaveBeenCalled()
})

it('asks a signed-out person to sign in, then shows the same invite by itself', async () => {
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_OUT })
  const api = pendingApi({ invite: PERSONAL_TOKEN, fresh: true })
  const people = peopleSource(false)
  renderInvites(<InviteDialogHost held={false} />, people.source)
  expect(await screen.findByText('Sign in to open this invite')).toBeTruthy()
  expect(api.invites.resolve).not.toHaveBeenCalled()

  act(() => {
    useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN })
    people.signIn()
  })
  expect(await screen.findByText('Connect with Noa Lind?')).toBeTruthy()
  expect(api.invites.redeem).not.toHaveBeenCalled()
})

it('keeps an invite put off while signed out and brings it back after signing in', async () => {
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_OUT })
  const api = pendingApi({ invite: PERSONAL_TOKEN, fresh: true })
  const people = peopleSource(false)
  renderInvites(<InviteDialogHost held={false} />, people.source)
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(screen.queryByText('Sign in to open this invite')).toBeNull())
  expect(api.invites.clearPending).not.toHaveBeenCalled()

  act(() => {
    useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN })
    people.signIn()
  })
  expect(await screen.findByText('Connect with Noa Lind?')).toBeTruthy()
})

it('does not lose a fresh link when it asks for it twice in a row', async () => {
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_OUT })
  pendingApi({ invite: PERSONAL_TOKEN, fresh: true })
  renderInvites(
    <StrictMode>
      <InviteDialogHost held={false} />
    </StrictMode>,
    peopleSource(false).source
  )
  expect(await screen.findByText('Sign in to open this invite')).toBeTruthy()
})

it('stays quiet about an already shown invite at a signed-out start', async () => {
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_OUT })
  const api = pendingApi({ invite: PERSONAL_TOKEN, fresh: false })
  renderInvites(<InviteDialogHost held={false} />, peopleSource(false).source)
  await waitFor(() => expect(api.invites.peekPending).toHaveBeenCalled())
  await act(async () => {})
  expect(getInviteDialogRequest()).toBeNull()
})

it('waits for first-run setup, and until it is known whether anyone is signed in', async () => {
  const api = pendingApi({ invite: PERSONAL_TOKEN, fresh: true })
  const held = renderInvites(<InviteDialogHost held />)
  await act(async () => {})
  expect(api.invites.peekPending).not.toHaveBeenCalled()
  held.unmount()

  useAppStore.setState({ knotportProfileAuthStatus: null })
  renderInvites(<InviteDialogHost held={false} />, peopleSource(false).source)
  await act(async () => {})
  expect(api.invites.peekPending).not.toHaveBeenCalled()
})

it('tells an admin that someone asked to join, once for each group', () => {
  stubInvitesApi()
  renderInvites(<InviteDialogHost held={false} />)
  const before = toast.getHistory().length
  const event: GroupJoinRequestsChangedEvent = { conversationId: GROUP, arrived: true }
  act(() => {
    joinRequests.listener?.(event)
    joinRequests.listener?.(event)
    joinRequests.listener?.({ ...event, arrived: false })
  })
  const [notice, ...others] = toast.getHistory().slice(before)
  expect(others).toEqual([])
  expect(notice).toMatchObject({
    id: `join-request-${GROUP}`,
    title: 'Someone asked to join Spring launch'
  })
})
