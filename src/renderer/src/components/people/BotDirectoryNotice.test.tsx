// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { BotIdSchema, type BotId } from '../../../../shared/conversations/chat-view'
import type { BotRefusalReason } from '../../../../shared/conversations/bot-host-wire'
import { BotDirectoryNotice, type BotDirectoryNoticeStatus } from './BotDirectoryNotice'
import { BotAvailabilityStatus, type MentionDirectory } from './DirectBotMentionStatus'

const mocks = vi.hoisted(() => ({
  rebindBots: vi.fn(async (_accountId: string, _replaceKey: boolean) => true),
  isMac: vi.fn(() => true)
}))
vi.mock('./chat-client-store', () => ({
  getChatClientStore: () => ({
    rebindBots: mocks.rebindBots,
    getSnapshot: () => ({ status: 'ready', accountId: 'acct_owner' })
  })
}))
vi.mock('@/app-shell/platform/user-agent-platform', async (original) => ({
  ...(await original<object>()),
  isMacUserAgent: mocks.isMac
}))
vi.mock('@/lib/bot-catalog-snapshot', async (original) => ({
  ...(await original<object>()),
  readLocalBotCatalogStatus: () => 'ready'
}))

const confirm = vi.fn(async (_options: unknown) => true)
const BOT_ID: BotId = BotIdSchema.parse('bot-a')
const refused = (...reasons: BotRefusalReason[]): BotDirectoryNoticeStatus => ({
  blockedBy: 'host',
  refusedBots: reasons.map((reason) => ({ botId: BOT_ID, reason }))
})

beforeEach(() => {
  mocks.rebindBots.mockResolvedValue(true)
  mocks.isMac.mockReturnValue(true)
  confirm.mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function notice(status: BotDirectoryNoticeStatus) {
  return (
    <ConfirmationDialogContext value={confirm}>
      <BotDirectoryNotice {...status} className="text-xs text-muted-foreground" />
    </ConfirmationDialogContext>
  )
}
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
  })

it('offers to move bots from an offline computer and leaves once they are here', async () => {
  const { rerender } = render(notice(refused('other_host_offline')))
  expect(screen.getByRole('status').textContent).toContain(
    'Some bots are linked to an offline computer.'
  )
  // A computer that is only asleep looks the same as a lost one, so moving its bots asks first.
  confirm.mockResolvedValueOnce(false)
  await press('Rebind to this Mac')
  expect(confirm).toHaveBeenCalledOnce()
  expect(mocks.rebindBots).not.toHaveBeenCalled()
  await press('Rebind to this Mac')
  expect(mocks.rebindBots).toHaveBeenCalledExactlyOnceWith('acct_owner', false)
  rerender(notice({ blockedBy: null }))
  expect(screen.queryByRole('status')).toBeNull()
})

it('opens the dialog and moves the bots only from its confirm button', async () => {
  render(
    <ConfirmationDialogProvider>
      <BotDirectoryNotice {...refused('other_host_offline')} className="text-xs" />
    </ConfirmationDialogProvider>
  )
  await press('Rebind to this Mac')
  const dialog = within(await screen.findByRole('dialog'))
  expect(
    dialog.getByText(/may only be asleep.*moves its bots here.*stay in their groups and chats/)
  ).toBeTruthy()
  expect(mocks.rebindBots).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(dialog.getByRole('button', { name: 'Rebind to this Mac' }))
  })
  expect(mocks.rebindBots).toHaveBeenCalledExactlyOnceWith('acct_owner', false)
})

it('says when a move changed nothing and keeps the action', async () => {
  mocks.rebindBots.mockResolvedValue(false)
  render(notice(refused('other_host_offline')))
  await press('Rebind to this Mac')
  expect(screen.getByRole('status').textContent).toContain('Couldn’t rebind your bots. Try again.')
  expect(screen.getByRole('button', { name: 'Rebind to this Mac' })).toBeTruthy()
})

it.each<[string, BotDirectoryNoticeStatus, string]>([
  [
    'another live computer',
    refused('other_host_online'),
    'Some bots are active on another computer.'
  ],
  ['another account', refused('other_account'), 'Some local bots belong to another account.'],
  ['a removed bot', refused('retired'), 'Some bots were removed from your account.'],
  ['an unfixable refusal', refused('not_reclaimable'), 'Some bots are linked to another computer.'],
  ['an older server', { blockedBy: 'host' }, 'Some bots are linked to another computer.']
])('explains %s without offering a move', (_label, status, message) => {
  render(notice(status))
  expect(screen.getByRole('status').textContent).toContain(message)
  expect(screen.queryByRole('button')).toBeNull()
})

it('replaces an unreadable key only after the owner confirms', async () => {
  confirm.mockResolvedValueOnce(false)
  render(notice({ blockedBy: null, signingKeyReplaceable: true }))
  expect(screen.getByRole('status').textContent).toContain(
    'Couldn’t unlock the key that links your bots to this computer.'
  )
  await press('Rebind bots to this Mac')
  expect(confirm).toHaveBeenCalledOnce()
  expect(mocks.rebindBots).not.toHaveBeenCalled()
  await press('Rebind bots to this Mac')
  expect(mocks.rebindBots).toHaveBeenCalledExactlyOnceWith('acct_owner', true)
})

it('names the computer generically away from macOS', () => {
  mocks.isMac.mockReturnValue(false)
  render(notice(refused('other_host_offline')))
  expect(screen.getByRole('button', { name: 'Rebind to this computer' })).toBeTruthy()
})

function picker(overrides: Partial<MentionDirectory>) {
  return (
    <ConfirmationDialogContext value={confirm}>
      <BotAvailabilityStatus
        bots={[{ id: BOT_ID, hostId: 'local', paused: false }]}
        preview={false}
        directory={{
          registeredLocalBotIds: [],
          botDirectorySync: 'failed',
          botDirectoryFailure: 'host_mismatch',
          botDirectoryRetryAt: Date.now() + 60_000,
          botDirectoryBlock: 'host',
          botDirectoryRefusedBots: undefined,
          botDirectoryKeyReplaceable: undefined,
          botDirectoryOff: false,
          refreshBotDirectory: async () => true,
          ...overrides
        }}
      />
    </ConfirmationDialogContext>
  )
}
const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent)

it('shows the mention picker one action that can help', () => {
  const offline = refused('other_host_offline').refusedBots
  const { rerender } = render(picker({ botDirectoryRefusedBots: offline }))
  expect(buttons()).toEqual(['Rebind to this Mac'])
  rerender(picker({ botDirectoryRefusedBots: refused('other_host_online').refusedBots }))
  expect(buttons()).toEqual([])
  // Without reasons a retry is still the only thing to try.
  rerender(picker({}))
  expect(buttons()).toEqual(['Retry'])
  // Allowing keychain access and retrying keeps the old key, so both choices stay.
  rerender(
    picker({
      botDirectoryBlock: null,
      botDirectoryFailure: 'signing_key_unavailable',
      botDirectoryRetryAt: null,
      botDirectoryKeyReplaceable: true
    })
  )
  expect(buttons()).toEqual(['Retry', 'Rebind bots to this Mac'])
})
