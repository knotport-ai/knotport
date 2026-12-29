// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type {
  AccountDeletionPreview,
  AccountDeletionPreviewResult,
  AccountDeletionStartResult
} from '../../../../../../shared/knotport-profiles/account-deletion'
import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import { DeleteAccountDialog } from './DeleteAccountDialog'

const preview: AccountDeletionPreview = {
  email: 'ada@example.test',
  blocked: false,
  blockerReason: null,
  teams: []
}
const bobPreview: AccountDeletionPreview = { ...preview, email: 'bob@example.test' }
const blocked: AccountDeletionPreview = {
  ...preview,
  blocked: true,
  blockerReason: 'team',
  teams: [{ name: 'Harbor', role: 'owner' }]
}

const signedOut: KnotportProfileAuthStatus = {
  activeProfileId: 'local',
  configured: true,
  state: 'local',
  persistence: 'none'
}
const signedInAs = (userId: string): KnotportProfileAuthStatus => ({
  ...signedOut,
  state: 'connected',
  persistence: 'encrypted',
  cloud: { cloudProfileId: 'cloud', userId, email: `${userId}@example.test`, linkedAt: 0 }
})

let answers: ((result: AccountDeletionPreviewResult) => void)[]
/** Who the app is signed in as; the window hears of it through `signIn` or by asking. */
let auth: KnotportProfileAuthStatus
const accountDeletionStart = vi.fn<() => Promise<AccountDeletionStartResult>>()
const authStatus = vi.fn(async () => auth)
const signOutCurrent = vi.fn(async () => {
  auth = signedOut
  return { status: 'signed-out', auth, activeProfileId: 'local', profiles: [] }
})
const onOpenChange = vi.fn()
const success = vi.spyOn(toast, 'success').mockReturnValue('')

const signIn = (userId: string): void => {
  auth = signedInAs(userId)
  useAppStore.setState({ knotportProfileAuthStatus: auth })
}

beforeEach(() => {
  answers = []
  accountDeletionStart.mockReset()
  signOutCurrent.mockClear()
  onOpenChange.mockClear()
  success.mockClear()
  vi.stubGlobal('api', {
    knotportProfiles: {
      accountDeletionPreview: () =>
        new Promise<AccountDeletionPreviewResult>((resolve) => answers.push(resolve)),
      accountDeletionStart,
      authStatus,
      signOutCurrent
    }
  })
  signIn('ada')
  render(<DeleteAccountDialog open onOpenChange={onOpenChange} />)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const answer = (result: AccountDeletionPreviewResult): Promise<void> =>
  act(async () => answers.at(-1)?.(result))
const field = (): HTMLElement => screen.getByRole('textbox')
const typeEmail = (value: string): boolean => fireEvent.change(field(), { target: { value } })
const pressEnter = (): Promise<void> =>
  act(async () => {
    fireEvent.submit(field())
  })
const deleteButton = (): HTMLElement => screen.getByRole('button', { name: 'Delete account' })
const isOff = (element: HTMLElement): boolean => element.hasAttribute('disabled')

/** Confirms as Ada; the returned function answers the deletion. */
async function confirmAsAda(): Promise<(result: AccountDeletionStartResult) => Promise<void>> {
  let settle: (result: AccountDeletionStartResult) => void = () => {}
  accountDeletionStart.mockReturnValue(new Promise((resolve) => (settle = resolve)))
  await answer({ status: 'ok', preview })
  typeEmail(preview.email)
  await pressEnter()
  expect(accountDeletionStart).toHaveBeenCalledOnce()
  return (result) => act(async () => settle(result))
}

it('lays the form out while it checks, and only the answer turns it on', async () => {
  expect(isOff(field())).toBe(true)
  expect(isOff(deleteButton())).toBe(true)
  await answer({ status: 'ok', preview })
  expect(isOff(field())).toBe(false)
  expect(document.activeElement).toBe(field())
  expect(isOff(deleteButton())).toBe(true)
  typeEmail(' ADA@example.test ')
  expect(isOff(deleteButton())).toBe(false)
})

it('keeps what blocks deletion on screen while it checks again', async () => {
  await answer({ status: 'ok', preview: blocked })
  expect(isOff(deleteButton())).toBe(true)
  const again = screen.getByRole('button', { name: 'Check again' })
  fireEvent.click(again)
  expect(answers).toHaveLength(2)
  expect(screen.getByText('You own Harbor')).toBeTruthy()
  expect(again.getAttribute('aria-busy')).toBe('true')
  await answer({ status: 'ok', preview })
  expect(screen.queryByText('You own Harbor')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull()
})

it('asks for the email again after an unknown outcome, so a repeated Enter deletes nothing', async () => {
  const settle = await confirmAsAda()
  await settle({ status: 'failed', error: 'network_timeout', errorCode: 'unknown_outcome' })
  expect(isOff(deleteButton())).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  expect(isOff(deleteButton())).toBe(true)
  await pressEnter()
  await answer({ status: 'ok', preview })
  // The answer moves the focus from Check again to the field, where the next Enter lands.
  expect(document.activeElement).toBe(field())
  await pressEnter()
  await pressEnter()
  expect(accountDeletionStart).toHaveBeenCalledOnce()
  expect(field()).toHaveProperty('value', '')
  expect(isOff(deleteButton())).toBe(true)
  typeEmail(preview.email)
  expect(isOff(deleteButton())).toBe(false)
})

it('starts over for another account, whatever the last one had been told', async () => {
  await answer({ status: 'ok', preview })
  typeEmail(preview.email)
  expect(isOff(deleteButton())).toBe(false)
  act(() => signIn('bob'))
  expect(answers).toHaveLength(2)
  // Nothing of Ada's check stays up while Bob's runs.
  expect(screen.queryAllByText(preview.email)).toHaveLength(0)
  expect(screen.getAllByText(bobPreview.email)).toHaveLength(2)
  expect(field()).toHaveProperty('value', '')
  expect(isOff(field())).toBe(true)
  await answer({ status: 'ok', preview: bobPreview })
  typeEmail(preview.email)
  expect(isOff(deleteButton())).toBe(true)
  typeEmail(bobPreview.email)
  expect(isOff(deleteButton())).toBe(false)
})

it('ignores a check that answers after another account signed in', async () => {
  act(() => signIn('bob'))
  expect(answers).toHaveLength(2)
  await act(async () => answers[0]?.({ status: 'ok', preview: blocked }))
  expect(screen.queryByText('You own Harbor')).toBeNull()
  expect(isOff(field())).toBe(true)
  expect(screen.queryAllByText(preview.email)).toHaveLength(0)
})

it('sends nothing once another account is signed in', async () => {
  await answer({ status: 'ok', preview })
  typeEmail(preview.email)
  await act(async () => {
    signIn('bob')
    fireEvent.submit(field())
  })
  expect(accountDeletionStart).not.toHaveBeenCalled()
})

it('signs the deleted account out and closes', async () => {
  const settle = await confirmAsAda()
  await settle({ status: 'deleting' })
  expect(signOutCurrent).toHaveBeenCalledOnce()
  expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  expect(success).toHaveBeenCalledOnce()
  expect(answers).toHaveLength(1)
})

it.each(['known', 'not yet known'])(
  'leaves another account signed in when a deletion finishes (switch %s here)',
  async (heard) => {
    const settle = await confirmAsAda()
    if (heard === 'known') {
      act(() => signIn('bob'))
    } else {
      auth = signedInAs('bob')
    }
    await settle({ status: 'deleting' })
    expect(signOutCurrent).not.toHaveBeenCalled()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    // The dialog is the new account's now, with a check of its own.
    expect(answers).toHaveLength(2)
    expect(isOff(field())).toBe(true)
  }
)

it.each([
  { next: 'ada', signOuts: 1 },
  { next: 'bob', signOuts: 0 }
])(
  'signs out only the frozen account when the dialog goes away ($next signed in)',
  async ({ next, signOuts }) => {
    const settle = await confirmAsAda()
    await settle({ status: 'started_with_problem' })
    expect(signOutCurrent).not.toHaveBeenCalled()
    auth = signedInAs(next)
    await act(async () => cleanup())
    expect(signOutCurrent).toHaveBeenCalledTimes(signOuts)
  }
)

it('leaves another account signed in when a deletion stalls after the dialog went away', async () => {
  const settle = await confirmAsAda()
  cleanup()
  signIn('bob')
  await settle({ status: 'started_with_problem' })
  expect(signOutCurrent).not.toHaveBeenCalled()
})

it.each(['deleting', 'started_with_problem'] as const)(
  'signs nobody out when it cannot learn who is signed in (%s)',
  async (status) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const settle = await confirmAsAda()
    // Bob has signed in, but this window still remembers Ada and gets no answer.
    auth = signedInAs('bob')
    authStatus.mockRejectedValueOnce(new Error('No answer'))
    await settle({ status })
    if (status === 'started_with_problem') {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Close' }))
      })
    }
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
    expect(signOutCurrent).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(success.mock.calls).toEqual(
      status === 'deleting'
        ? [[expect.any(String), { description: 'Sign out manually to clear this device.' }]]
        : []
    )
  }
)

it.each([
  { changes: 1, closed: 0, why: 'then hears of it' },
  { changes: 2, closed: 1, why: 'never hears of it' }
])(
  'leaves another account signed in when this window renews the last one meanwhile and $why',
  async ({ changes, closed }) => {
    const settle = await confirmAsAda()
    auth = signedInAs('bob')
    for (let change = 0; change < changes; change += 1) {
      // The store drops an answer that arrives after its own state changed, even to the same account.
      authStatus.mockImplementationOnce(async () => {
        useAppStore.setState({ knotportProfileAuthStatus: signedInAs('ada') })
        return auth
      })
    }
    await settle({ status: 'deleting' })
    expect(signOutCurrent).not.toHaveBeenCalled()
    expect(success).not.toHaveBeenCalled()
    // It is Bob's dialog once the window knows of him, and otherwise Ada's, which is done.
    expect(onOpenChange).toHaveBeenCalledTimes(closed)
    expect(answers).toHaveLength(2 - closed)
  }
)

it('leaves another account signed in when they sign in while the last one is being confirmed', async () => {
  const settle = await confirmAsAda()
  authStatus.mockImplementationOnce(async () => {
    const answer = auth
    signIn('bob')
    return answer
  })
  await settle({ status: 'deleting' })
  expect(signOutCurrent).not.toHaveBeenCalled()
  expect(success).not.toHaveBeenCalled()
  expect(onOpenChange).not.toHaveBeenCalled()
})
