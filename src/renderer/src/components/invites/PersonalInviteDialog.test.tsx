// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { PersonalInvite } from '../../../../shared/invites/invite-view'
import {
  PERSONAL_TOKEN,
  renderInvites,
  SIGNED_IN,
  stopClock,
  stubInvitesApi
} from './invite-test-fixtures'
import { PersonalInviteDialog } from './PersonalInviteDialog'

const URL = `https://knotport.com/invite/${PERSONAL_TOKEN}`
const LINK: PersonalInvite = {
  inviteId: 'one',
  tokenHint: 'p_rTWk',
  status: 'valid',
  note: 'Workshop',
  maxUses: 5,
  useCount: 2,
  expiresAt: '2027-01-05T12:01:00Z',
  createdAt: '2027-01-01T00:00:00Z'
}

beforeEach(() => {
  stopClock()
  useAppStore.setState({ knotportProfileAuthStatus: SIGNED_IN })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

function open(initial: PersonalInvite[] = []) {
  let links = initial
  const api = stubInvitesApi({
    listPersonal: vi.fn(async () => ({ ok: true as const, value: links })),
    createPersonal: vi.fn(async () => {
      const made = { ...LINK, inviteId: 'new', note: null, tokenHint: 'p_Ab3_' }
      links = [made, ...links]
      return { ok: true as const, value: { ...made, url: URL } }
    }),
    revokePersonal: vi.fn(async ({ inviteId }: { inviteId: string }) => {
      links = links.filter((link) => link.inviteId !== inviteId)
      return { ok: true as const, value: { ...LINK, status: 'revoked' as const } }
    })
  })
  renderInvites(<PersonalInviteDialog onClose={() => {}} />)
  return api
}

it('makes a 7-day link, copies it at once, and shows it only that one time', async () => {
  const { invites, writeClipboardText } = open()
  expect(invites.createPersonal).not.toHaveBeenCalled()
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: ' Hi there ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
  expect(await screen.findByText(URL.replace('https://', ''))).toBeTruthy()
  expect(invites.createPersonal).toHaveBeenCalledWith({ note: 'Hi there', expiresInDays: 7 })
  expect(writeClipboardText.mock.calls).toEqual([[URL]])
  expect(screen.getByText('Copied')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Make another' }))
  expect(screen.queryByText(URL.replace('https://', ''))).toBeNull()
  // From now on only its first characters tell it apart.
  expect(screen.getByText('p_Ab3_…')).toBeTruthy()
})

async function turnOff(name: string): Promise<void> {
  const row = (await screen.findByText(name)).closest('li')!
  fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }))
  await screen.findByText('Turn off this link?')
  fireEvent.click(screen.getAllByRole('button', { name: 'Turn off' }).at(-1)!)
}

it('stops offering a new link to copy once it is turned off, and only that one', async () => {
  open([LINK])
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
  const shown = URL.replace('https://', '')
  expect(await screen.findByText(shown)).toBeTruthy()
  await turnOff('Workshop')
  await waitFor(() => expect(screen.queryByText('Workshop')).toBeNull())
  expect(screen.getByText(shown)).toBeTruthy()
  await turnOff('p_Ab3_…')
  await waitFor(() => expect(screen.queryByText(shown)).toBeNull())
  expect(screen.getByRole('button', { name: 'Create and copy link' })).toBeTruthy()
})

it('treats a link the service no longer knows as turned off', async () => {
  const { invites } = open([LINK])
  invites.revokePersonal.mockResolvedValue({
    ok: false,
    error: { kind: 'refused', reason: 'not-found' }
  })
  await screen.findByText('Workshop')
  invites.listPersonal.mockResolvedValue({ ok: true, value: [] })
  await turnOff('Workshop')
  await waitFor(() => expect(screen.queryByText('Workshop')).toBeNull())
})

it('lists the links that still work and turns one off after asking', async () => {
  const { invites } = open([LINK, { ...LINK, inviteId: 'old', note: 'Old', status: 'expired' }])
  const row = (await screen.findByText('Workshop')).closest('li')!
  expect(row.textContent).toContain('p_rTWk… · 2 of 5 uses · Expires in 3 days')
  expect(screen.queryByText('Old')).toBeNull()
  fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }))
  expect(await screen.findByText('Turn off this link?')).toBeTruthy()
  expect(invites.revokePersonal).not.toHaveBeenCalled()
  const confirm = screen.getAllByRole('button', { name: 'Turn off' }).at(-1)!
  fireEvent.click(confirm)
  await waitFor(() => expect(screen.queryByText('Workshop')).toBeNull())
  expect(invites.revokePersonal).toHaveBeenCalledWith({ inviteId: 'one' })
})

it('copies the public profile address, which is no invite', async () => {
  const { writeClipboardText, invites } = open()
  fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
  await waitFor(() => expect(writeClipboardText).toHaveBeenCalledWith('https://knotport.com/@mara'))
  expect(invites.createPersonal).not.toHaveBeenCalled()
})

it('says why no link was made', async () => {
  const { invites } = open()
  invites.createPersonal = vi.fn(async () => ({
    ok: false as const,
    error: { kind: 'refused' as const, reason: 'too-many-active' as const }
  }))
  fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
  expect(
    await screen.findByText('You have too many active links. Turn one off to make another.')
  ).toBeTruthy()
})
