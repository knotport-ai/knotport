// @vitest-environment happy-dom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast, Toaster } from 'sonner'
import type {
  ChatError,
  GroupInviteView,
  GroupJoinRequestView
} from '../../../../shared/conversations/chat-view'
import { copyNewGroupInvite, copyNewPersonalInvite } from './copy-invite-link'
import { GroupInviteDialog } from './GroupInviteDialog'
import type * as ChatClientStore from '../people/chat-client-store'
import { closeInviteDialog, getInviteDialogRequest } from './invite-dialog-store'
import { GROUP, GROUP_TOKEN, ME, NOA, renderInvites, stubInvitesApi } from './invite-test-fixtures'

const URL = `https://knotport.com/invite/${GROUP_TOKEN}`
const LINK: GroupInviteView = {
  inviteId: 'one',
  conversationId: GROUP,
  url: null,
  tokenHint: 'g_Zt4b',
  createdByAccountId: ME,
  expiresAt: null,
  maxUses: null,
  useCount: 0,
  revokedAt: null,
  createdAt: '2027-01-01T00:00:00Z',
  showNameInPreview: true,
  requiresApproval: false
}
const ASKED: GroupJoinRequestView = {
  requestId: 'r1',
  conversationId: GROUP,
  accountId: NOA,
  name: 'Noa Lind',
  handle: 'noa',
  avatarUrl: null,
  createdAt: '2027-01-01T00:00:00Z'
}

const ok = <T,>(value: T) => ({ ok: true as const, value })
const refused = (error: ChatError) => ({ ok: false as const, error })
const chat = {
  createGroupInvite: vi.fn(),
  listGroupInvites: vi.fn(),
  updateGroupInvite: vi.fn(),
  revokeGroupInvite: vi.fn(),
  listGroupJoinRequests: vi.fn(),
  decideGroupJoinRequest: vi.fn(),
  onJoinRequestsChanged: vi.fn()
}
vi.mock('../people/chat-client-store', async (original) => {
  const snapshot = {
    status: 'ready',
    accountId: 'acct_me',
    reachable: true,
    groups: [{ id: '0190d1a0-0000-7000-8000-000000000001', title: 'Spring launch' }]
  }
  return {
    ...(await original<typeof ChatClientStore>()),
    getChatClientStore: () => ({
      api: chat,
      subscribe: () => () => {},
      getSnapshot: () => snapshot
    })
  }
})

let writeClipboardText: ReturnType<typeof stubInvitesApi>['writeClipboardText']
beforeEach(() => {
  ;({ writeClipboardText } = stubInvitesApi())
  chat.createGroupInvite.mockResolvedValue(ok({ ...LINK, inviteId: 'new', url: URL }))
  chat.listGroupInvites.mockResolvedValue(ok([LINK]))
  chat.listGroupJoinRequests.mockResolvedValue(ok([]))
  chat.decideGroupJoinRequest.mockResolvedValue(ok(undefined))
  chat.onJoinRequestsChanged.mockReturnValue(() => {})
})
afterEach(() => {
  cleanup()
  closeInviteDialog()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

const open = (): void => {
  renderInvites(<GroupInviteDialog conversationId={GROUP} onClose={() => {}} />)
}

describe('group links', () => {
  it('shows the name and asks nobody unless the admin says otherwise', async () => {
    open()
    expect(screen.getByText('Invite to Spring launch')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
    await screen.findByText(URL.replace('https://', ''))
    expect(chat.createGroupInvite).toHaveBeenCalledWith({
      conversationId: GROUP,
      expiresInSeconds: 604_800,
      showNameInPreview: true,
      requiresApproval: false
    })
    expect(writeClipboardText.mock.calls).toEqual([[URL]])
  })

  it('makes a link that hides the name and asks first', async () => {
    open()
    fireEvent.click(screen.getByRole('switch', { name: /Show the group’s name/ }))
    fireEvent.click(screen.getByRole('switch', { name: /Approve each person/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
    await waitFor(() =>
      expect(chat.createGroupInvite).toHaveBeenCalledWith(
        expect.objectContaining({ showNameInPreview: false, requiresApproval: true })
      )
    )
  })

  it('keeps the whole address out of the list, and drops it when its link is turned off', async () => {
    chat.revokeGroupInvite.mockImplementation(async () => {
      chat.listGroupInvites.mockResolvedValue(ok([LINK]))
      return ok(undefined)
    })
    open()
    await screen.findByText('g_Zt4b…')
    const made = { ...LINK, inviteId: 'new', tokenHint: 'g_Cd4-', url: URL }
    chat.createGroupInvite.mockResolvedValue(ok(made))
    chat.listGroupInvites.mockResolvedValue(ok([{ ...made, url: null }, LINK]))
    fireEvent.click(screen.getByRole('button', { name: 'Create and copy link' }))
    const row = (await screen.findByText('g_Cd4-…')).closest('li')!
    expect(row.innerHTML).not.toContain(GROUP_TOKEN)
    fireEvent.click(within(row).getByRole('button', { name: 'Turn off' }))
    await screen.findByText('Turn off this link?')
    fireEvent.click(screen.getAllByRole('button', { name: 'Turn off' }).at(-1)!)
    await waitFor(() => expect(screen.queryByText(URL.replace('https://', ''))).toBeNull())
    expect(screen.queryByText('g_Cd4-…')).toBeNull()
  })

  it('lists a link by its first characters and changes it in place', async () => {
    chat.updateGroupInvite.mockImplementation(async () => {
      const changed = { ...LINK, showNameInPreview: false }
      chat.listGroupInvites.mockResolvedValue(ok([changed]))
      return ok(changed)
    })
    open()
    const row = (await screen.findByText('g_Zt4b…')).closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.click(within(row).getByRole('switch', { name: /Show the group’s name/ }))
    await waitFor(() => expect(row.textContent).toContain('Name hidden'))
    expect(chat.updateGroupInvite).toHaveBeenCalledWith({
      conversationId: GROUP,
      inviteId: 'one',
      showNameInPreview: false
    })
  })
})

describe('people who asked to join', () => {
  it.each(['approve', 'decline'] as const)('can be answered with %s', async (decision) => {
    chat.listGroupJoinRequests.mockResolvedValueOnce(ok([ASKED]))
    open()
    expect(await screen.findByText('1 person asked to join')).toBeTruthy()
    const name = decision === 'approve' ? 'Approve' : 'Decline'
    fireEvent.click(screen.getByRole('button', { name }))
    await waitFor(() => expect(screen.queryByText('Noa Lind')).toBeNull())
    expect(chat.decideGroupJoinRequest).toHaveBeenCalledWith({
      conversationId: GROUP,
      requestId: 'r1',
      decision
    })
  })

  it.each<ChatError>([{ kind: 'refused', reason: 'join-request-decided' }, { kind: 'not-found' }])(
    'says when another admin was faster ($kind)',
    async (error) => {
      chat.listGroupJoinRequests.mockResolvedValueOnce(ok([ASKED]))
      chat.decideGroupJoinRequest.mockResolvedValue(refused(error))
      open()
      fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
      expect(await screen.findByText('Someone already answered Noa Lind’s request.')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    }
  )

  it('do not come back from an answer that started before the decision', async () => {
    let late: (value: unknown) => void = () => {}
    chat.listGroupJoinRequests.mockResolvedValueOnce(ok([ASKED])).mockReturnValueOnce(
      new Promise((resolve) => {
        late = resolve
      })
    )
    open()
    await screen.findByText('Noa Lind')
    const [listener] = chat.onJoinRequestsChanged.mock.calls[0]!
    act(() => listener({ conversationId: GROUP, arrived: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.queryByText('Noa Lind')).toBeNull())
    await act(async () => late(ok([ASKED])))
    expect(screen.queryByText('Noa Lind')).toBeNull()
  })

  it('appear while the window is open', async () => {
    open()
    await waitFor(() => expect(chat.onJoinRequestsChanged).toHaveBeenCalled())
    chat.listGroupJoinRequests.mockResolvedValue(ok([ASKED]))
    const [listener] = chat.onJoinRequestsChanged.mock.calls[0]!
    act(() => listener({ conversationId: 'another', arrived: true }))
    expect(chat.listGroupJoinRequests).toHaveBeenCalledTimes(1)
    act(() => listener({ conversationId: GROUP, arrived: true }))
    expect(await screen.findByText('Noa Lind')).toBeTruthy()
  })
})

describe('copying a link from a menu', () => {
  it('copies the website address and says so', async () => {
    const shown = vi.spyOn(toast, 'success').mockReturnValue('id')
    expect(await copyNewGroupInvite(GROUP)).toBeNull()
    expect(writeClipboardText.mock.calls).toEqual([[URL]])
    expect(shown.mock.calls[0]?.[1]?.action).toMatchObject({
      label: 'Manage links',
      onClick: expect.any(Function)
    })
  })

  it('leads from that notice to the group’s links', async () => {
    renderInvites(<Toaster />)
    expect(await copyNewGroupInvite(GROUP)).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: 'Manage links' }))
    expect(getInviteDialogRequest()?.view).toEqual({ kind: 'group', conversationId: GROUP })
  })

  it('gives the button back when the request breaks off', async () => {
    chat.createGroupInvite.mockRejectedValueOnce(new Error('No handler registered'))
    expect(await copyNewGroupInvite(GROUP)).toBe('Couldn’t reach Knotport. Check your connection.')
    stubInvitesApi({ createPersonal: vi.fn(() => Promise.reject(new Error('gone'))) })
    expect(await copyNewPersonalInvite()).toBe('Couldn’t reach Knotport. Check your connection.')
  })

  it('copies nothing when the answer has no link, or is a refusal', async () => {
    chat.createGroupInvite.mockResolvedValueOnce(ok(LINK))
    expect(await copyNewGroupInvite(GROUP)).toBe('Could not copy invite link.')
    chat.createGroupInvite.mockResolvedValueOnce(refused({ kind: 'refused', reason: 'forbidden' }))
    expect(await copyNewGroupInvite(GROUP)).toBe('Only the group’s owner and admins can do this.')
    expect(writeClipboardText).not.toHaveBeenCalled()
  })
})
