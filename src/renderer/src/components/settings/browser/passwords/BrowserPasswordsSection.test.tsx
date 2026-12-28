// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import type {
  BrowserPasswordEntrySummary,
  BrowserPasswordsStatus
} from '../../../../../../shared/browser/passwords/browser-passwords-types'
import { BrowserPasswordsSection } from './BrowserPasswordsSection'

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/store/retained-views/app-state-view', () => ({
  useAppStateValue: (select: (state: { settingsSearchQuery: string }) => unknown) =>
    select({ settingsSearchQuery: '' })
}))
vi.mock('./BrowserPasswordPreferences', () => ({ BrowserPasswordPreferences: () => null }))
vi.mock('./BrowserPasswordEntryDialog', () => ({ BrowserPasswordEntryDialog: () => null }))
vi.mock('./BrowserPasswordImportMenu', () => ({ BrowserPasswordImportMenu: () => null }))
vi.mock('./BrowserPasswordNeverList', () => ({ BrowserPasswordNeverList: () => null }))
// Deleting a login reads the vault again; the row's own menu is not what these tests are about.
vi.mock('./BrowserPasswordList', () => ({
  BrowserPasswordList: ({
    entries,
    actions
  }: {
    entries: BrowserPasswordEntrySummary[]
    actions: { onDelete: (item: BrowserPasswordEntrySummary) => void }
  }) => (
    <ul>
      {entries.map((item) => (
        <li key={item.id}>
          {item.username}
          <button type="button" onClick={() => actions.onDelete(item)}>
            Delete {item.username}
          </button>
        </li>
      ))}
    </ul>
  )
}))

const STATUS: BrowserPasswordsStatus = {
  availability: { available: true },
  reauthMethod: 'none'
}
const LOGIN: BrowserPasswordEntrySummary = {
  id: 'login-1',
  origin: 'https://shop.example',
  username: 'rin@shop.example',
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: null
}
const REFUSED = 'Couldn’t refresh saved passwords. Showing the last read.'

type Read = {
  resolve: (entries: BrowserPasswordEntrySummary[]) => void
  reject: (e: Error) => void
}
let reads: Read[] = []
let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  reads = []
  const list = vi.fn(
    () =>
      new Promise<BrowserPasswordEntrySummary[]>((resolve, reject) => {
        reads.push({ resolve, reject })
      })
  )
  Object.assign(window, {
    api: {
      browserPasswords: {
        getStatus: vi.fn(async () => STATUS),
        list,
        listNever: vi.fn(async () => []),
        deleteEntry: vi.fn(async () => true)
      }
    }
  })
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  logged.mockRestore()
})

function show(): void {
  render(
    <I18nProvider>
      <TooltipProvider>
        <BrowserPasswordsSection
          browserProfileId="default"
          profileLabel="Default"
          settings={{
            browserPasswordsOfferToSave: true,
            browserPasswordsFillRequiresReauth: false
          }}
          updateSettings={() => undefined}
        />
      </TooltipProvider>
    </I18nProvider>
  )
}

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** Delete the login, which reads the vault again once the delete is done. */
async function deleteLogin(): Promise<void> {
  const count = reads.length
  fireEvent.click(screen.getByRole('button', { name: `Delete ${LOGIN.username}` }))
  await waitFor(() => expect(reads.length).toBe(count + 1))
}

it('keeps the logins it read and says once that a later read was refused, until one answers', async () => {
  show()
  await settle(() => reads[0]?.resolve([LOGIN]))
  expect(screen.getByText(LOGIN.username)).toBeTruthy()
  await deleteLogin()
  await settle(() => reads[1]?.reject(new Error('the vault is locked')))
  expect(screen.getByText(LOGIN.username)).toBeTruthy()
  expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual([REFUSED])
  expect(logged).toHaveBeenCalledWith(
    '[browser-passwords] saved passwords read failed',
    expect.any(Error)
  )
  await deleteLogin()
  await settle(() => reads[2]?.resolve([LOGIN]))
  await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull())
})

it('keeps a newer answer when an older read of the logins fails after it', async () => {
  show()
  await settle(() => reads[0]?.resolve([LOGIN]))
  await deleteLogin()
  await deleteLogin()
  await settle(() => reads[2]?.resolve([LOGIN]))
  await settle(() => reads[1]?.reject(new Error('the vault is locked')))
  expect(screen.queryByText(REFUSED)).toBeNull()
  expect(screen.getByText(LOGIN.username)).toBeTruthy()
})

it('says the refusal when the newest read fails, even after an older one answered', async () => {
  show()
  await settle(() => reads[0]?.resolve([LOGIN]))
  await deleteLogin()
  await deleteLogin()
  await settle(() => reads[2]?.reject(new Error('the vault is locked')))
  await settle(() => reads[1]?.resolve([]))
  expect(screen.getByText(REFUSED)).toBeTruthy()
  expect(screen.getByText(LOGIN.username)).toBeTruthy()
})
