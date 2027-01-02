// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { toast, Toaster } from 'sonner'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  InvitePreview,
  InviteResult,
  PendingInvite
} from '../../../../shared/invites/invite-view'
import { copyNewPersonalInvite } from './copy-invite-link'
import { InviteDialogHost } from './InviteDialogHost'
import {
  closeInviteDialog,
  getInviteDialogRequest,
  openGroupInvites,
  openJoinInvite,
  openPersonalInvites
} from './invite-dialog-store'
import {
  GROUP,
  GROUP_PREVIEW,
  GROUP_TOKEN,
  ME,
  OTHER,
  OTHER_SIGNED_IN,
  peopleSource,
  PERSONAL_TOKEN,
  READY,
  redeemed,
  renderInvites,
  SIGNED_IN,
  SIGNED_OUT,
  stubInvitesApi
} from './invite-test-fixtures'

beforeAll(async () => {
  await import('./JoinInviteDialog')
  await import('./PersonalInviteDialog')
  await import('./GroupInviteDialog')
})
beforeEach(() => useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN }))
afterEach(() => {
  cleanup()
  act(() => closeInviteDialog())
  toast.dismiss()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const MEMBER: InvitePreview = { ...GROUP_PREVIEW, relationship: 'already_member' }
const signIn = (status: typeof SIGNED_IN): void =>
  useAppStore.setState({ knotportProfileAuthStatus: status })

describe('an invite that stays open while the account changes', () => {
  it('is read again for the next account before anything can be pressed', async () => {
    let answer: (result: InviteResult<InvitePreview>) => void = () => {}
    const { invites } = stubInvitesApi({
      resolve: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, value: MEMBER })
        .mockReturnValue(
          new Promise((resolve) => {
            answer = resolve
          })
        )
    })
    const people = peopleSource()
    renderInvites(<InviteDialogHost held={false} />, people.source)
    act(() => openJoinInvite(GROUP_TOKEN))
    const stale = await screen.findByRole('button', { name: 'Open chat' })

    act(() => signIn(SIGNED_OUT))
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull()
    act(() => {
      signIn(OTHER_SIGNED_IN)
      people.show({ kind: 'loading', connection: 'connecting' })
    })
    expect(screen.queryByText('You’re already in Spring launch')).toBeNull()
    expect(invites.resolve).toHaveBeenCalledTimes(1)

    act(() => people.show({ ...READY, accountId: OTHER }))
    await waitFor(() =>
      expect(invites.resolve).toHaveBeenLastCalledWith({ invite: GROUP_TOKEN, accountId: OTHER })
    )
    fireEvent.click(stale)
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull()
    expect(invites.redeem).not.toHaveBeenCalled()

    await act(async () => answer({ ok: true, value: GROUP_PREVIEW }))
    fireEvent.click(await screen.findByRole('button', { name: 'Join group' }))
    expect(invites.redeem.mock.calls).toEqual([[{ invite: GROUP_TOKEN, accountId: OTHER }]])
  })

  it('drops what it showed when account and people change in one step', async () => {
    const { invites } = stubInvitesApi({
      resolve: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, value: MEMBER })
        .mockReturnValue(new Promise(() => {}))
    })
    const people = peopleSource()
    renderInvites(<InviteDialogHost held={false} />, people.source)
    act(() => openJoinInvite(GROUP_TOKEN))
    await screen.findByRole('button', { name: 'Open chat' })
    act(() => {
      signIn(OTHER_SIGNED_IN)
      people.show({ ...READY, accountId: OTHER })
    })
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull()
    expect(invites.resolve).toHaveBeenLastCalledWith({ invite: GROUP_TOKEN, accountId: OTHER })
  })

  it('offers nothing while the people still loaded are another account’s', async () => {
    const { invites } = stubInvitesApi({
      resolve: vi.fn(async () => ({ ok: true as const, value: MEMBER }))
    })
    const people = peopleSource()
    renderInvites(<InviteDialogHost held={false} />, people.source)
    act(() => openJoinInvite(GROUP_TOKEN))
    await screen.findByRole('button', { name: 'Open chat' })
    act(() => signIn(OTHER_SIGNED_IN))
    expect(screen.queryByRole('button', { name: 'Open chat' })).toBeNull()
    expect(screen.getByText('Opening invite…')).toBeTruthy()
    expect(invites.resolve).toHaveBeenCalledTimes(1)
  })

  it('closes once it was used, instead of offering it to the next account', async () => {
    const { invites } = stubInvitesApi({
      resolve: vi.fn(async () => ({ ok: true as const, value: GROUP_PREVIEW })),
      redeem: vi.fn(async () => ({
        ok: true as const,
        value: redeemed({ outcome: 'pending_approval' })
      }))
    })
    renderInvites(<InviteDialogHost held={false} />)
    act(() => openJoinInvite(GROUP_TOKEN))
    fireEvent.click(await screen.findByRole('button', { name: 'Join group' }))
    await screen.findByText('Waiting to be let in')
    act(() => signIn(OTHER_SIGNED_IN))
    expect(getInviteDialogRequest()).toBeNull()
    expect(invites.resolve).toHaveBeenCalledTimes(1)
  })

  it.each([true, false])(
    'closes while it is still being accepted, and comes back only if that failed: %s',
    async (failed) => {
      let pending: PendingInvite | null = { invite: GROUP_TOKEN, fresh: true }
      let settle = (): void => {}
      const answered = new Promise<void>((resolve) => {
        settle = resolve
      })
      const { invites } = stubInvitesApi({
        resolve: vi.fn(async () => ({ ok: true as const, value: GROUP_PREVIEW })),
        // The app's main process drops the answer for an account that left.
        redeem: vi.fn(async () => {
          await answered
          return { ok: false as const, error: { kind: 'off' as const } }
        }),
        peekPending: vi
          .fn()
          .mockImplementationOnce(async () => pending)
          .mockImplementation(async () => {
            await answered
            return pending && { ...pending, fresh: false }
          })
      })
      const people = peopleSource()
      renderInvites(<InviteDialogHost held={false} />, people.source)
      fireEvent.click(await screen.findByRole('button', { name: 'Join group' }))
      act(() => {
        signIn(OTHER_SIGNED_IN)
        people.show({ ...READY, accountId: OTHER })
      })
      expect(getInviteDialogRequest()).toBeNull()
      expect(invites.clearPending).not.toHaveBeenCalled()

      pending = failed ? pending : null
      await act(async () => settle())
      if (failed) {
        await waitFor(() =>
          expect(invites.resolve).toHaveBeenLastCalledWith({
            invite: GROUP_TOKEN,
            accountId: OTHER
          })
        )
      } else {
        expect(getInviteDialogRequest()).toBeNull()
        expect(invites.resolve).toHaveBeenCalledTimes(1)
      }
      expect(invites.redeem).toHaveBeenCalledTimes(1)
    }
  )

  it('says so when people cannot be loaded, and tries again on a press', async () => {
    const { invites } = stubInvitesApi()
    const people = peopleSource()
    people.show({ kind: 'loading', connection: 'disconnected' })
    renderInvites(<InviteDialogHost held={false} />, people.source)
    act(() => openJoinInvite(PERSONAL_TOKEN))
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(people.refresh).toHaveBeenCalled()
    expect(invites.resolve).not.toHaveBeenCalled()
  })
})

describe('an account’s own links', () => {
  it.each([
    ['personal', openPersonalInvites],
    ['group', () => openGroupInvites(GROUP)]
  ])('close at once when the account changes: %s', async (kind, open) => {
    stubInvitesApi()
    renderInvites(<InviteDialogHost held={false} />)
    act(() => open())
    await screen.findByRole('button', { name: 'Create and copy link' })
    expect(document.querySelector(`[data-invite-dialog="${kind}"]`)).toBeTruthy()
    act(() => signIn(OTHER_SIGNED_IN))
    expect(screen.queryByRole('dialog')).toBeNull()
    // Nothing of it is left for when the first account comes back.
    act(() => signIn(SIGNED_IN))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('wait for the people of the account', async () => {
    const { invites } = stubInvitesApi()
    const people = peopleSource()
    people.show({ kind: 'loading', connection: 'connecting' })
    renderInvites(<InviteDialogHost held={false} />, people.source)
    act(() => openPersonalInvites())
    expect(await screen.findByText('Manage links')).toBeTruthy()
    expect(invites.listPersonal).not.toHaveBeenCalled()
    act(() => people.show({ ...READY, accountId: ME }))
    expect(await screen.findByRole('button', { name: 'Create and copy link' })).toBeTruthy()
  })

  it('are not opened by a notice from before the change', async () => {
    stubInvitesApi({
      createPersonal: vi.fn(async () => ({
        ok: true as const,
        value: {
          inviteId: 'one',
          tokenHint: 'p_Ab3_',
          status: 'valid' as const,
          note: null,
          maxUses: null,
          useCount: 0,
          expiresAt: '2027-01-09T00:00:00Z',
          createdAt: '2027-01-02T00:00:00Z',
          url: `https://knotport.com/invite/${PERSONAL_TOKEN}`
        }
      }))
    })
    renderInvites(<Toaster />)
    expect(await copyNewPersonalInvite()).toBeNull()
    const manage = await screen.findByRole('button', { name: 'Manage links' })
    act(() => signIn(OTHER_SIGNED_IN))
    fireEvent.click(manage)
    expect(getInviteDialogRequest()).toBeNull()
  })
})
