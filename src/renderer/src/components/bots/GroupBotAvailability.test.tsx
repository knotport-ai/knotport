// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type * as BotCatalogSnapshot from '@/lib/bot-catalog-snapshot'
import type * as BotHostRefresh from '@/lib/bot-host-refresh'
import { BotSchema, type Bot } from '../../../../shared/bot-types'
import type { BotDirectoryView } from '../../../../shared/conversations/bot-host-wire'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { GroupBotAvailability } from './GroupBotAvailability'

const OWNER = AccountIdSchema.parse('acct_group_owner')
const BOT_ID = BotIdSchema.parse('group-local-bot')
const LOCAL_BOT: Bot = BotSchema.parse({
  id: BOT_ID,
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Planner',
  avatar: null,
  agent: 'claude',
  folder: BOT_ID,
  folderWorkspaceId: 'fw-1',
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  createdAt: 1_765_216_800_000,
  updatedAt: 1_765_216_800_000
})

const refresh = vi.fn(async () => true)
vi.mock('../people/chat-client-store', () => ({
  getChatClientStore: () => ({ refreshBotDirectory: refresh })
}))
vi.mock('@/lib/bot-catalog-snapshot', async (original) => ({
  ...(await original<typeof BotCatalogSnapshot>()),
  readLocalBotCatalogStatus: () => 'ready'
}))
vi.mock('@/lib/bot-host-refresh', async (original) => ({
  ...(await original<typeof BotHostRefresh>()),
  refreshLocalBotsForMention: vi.fn(async () => {})
}))

function directory(overrides: Partial<BotDirectoryView>): BotDirectoryView {
  return {
    syncState: 'ready',
    failure: null,
    retryAt: null,
    registeredLocalIds: [BOT_ID],
    off: false,
    blockedBy: null,
    ...overrides
  }
}

function show(view: BotDirectoryView) {
  const element = (next: BotDirectoryView) => (
    <GroupBotAvailability directory={next} accountId={OWNER} bots={[LOCAL_BOT]}>
      <p>candidates</p>
    </GroupBotAvailability>
  )
  const result = render(element(view))
  return { update: (next: BotDirectoryView) => result.rerender(element(next)) }
}

afterEach(() => {
  cleanup()
  refresh.mockClear()
})

it('shows the self-healing notice while the main process retries and lets the user retry manually', async () => {
  const { update } = show(
    directory({
      syncState: 'failed',
      failure: 'unknown',
      registeredLocalIds: [],
      retryAt: Date.now() + 2_000
    })
  )
  expect(screen.getByText('Couldn’t sync bots yet. Retrying…')).toBeTruthy()
  expect(screen.queryByText('candidates')).toBeNull()
  expect(refresh).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(refresh).toHaveBeenCalledWith(OWNER, true)
  update(directory({}))
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows signing-key error while local bots cannot register and does not auto-loop', () => {
  const failed = directory({
    syncState: 'failed',
    failure: 'signing_key_unavailable',
    registeredLocalIds: [],
    retryAt: null
  })
  const { update } = show(failed)
  expect(screen.queryByText('candidates')).toBeNull()
  expect(
    screen.getByText('Couldn’t unlock this computer’s signing key for cloud sync.')
  ).toBeTruthy()
  expect(refresh).not.toHaveBeenCalled()
  update({ ...failed })
  expect(refresh).not.toHaveBeenCalled()
})

it('asks for exactly one background pass when a network failure has no retry scheduled', () => {
  const failed = directory({ syncState: 'failed', failure: 'network', registeredLocalIds: [] })
  const { update } = show(failed)
  expect(screen.queryByText('candidates')).toBeNull()
  expect(screen.getByText('Couldn’t sync bots. Check your connection.')).toBeTruthy()
  expect(refresh).toHaveBeenCalledWith(OWNER, false)
  update({ ...failed })
  update({ ...failed })
  expect(refresh).toHaveBeenCalledOnce()
})

it('treats a directory that has not started as syncing and shows candidates once registered', () => {
  const { update } = show(directory({ syncState: 'idle', registeredLocalIds: [] }))
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  expect(screen.queryByText('candidates')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  expect(refresh).toHaveBeenCalledWith(OWNER, false)
  update(directory({ syncState: 'syncing', registeredLocalIds: [] }))
  expect(screen.getByText('Syncing your bots…')).toBeTruthy()
  update(directory({}))
  expect(screen.getByText('candidates')).toBeTruthy()
})

it('keeps a host block in front of the retry notice and requests a pass when a ready directory omits a local bot', async () => {
  const { update } = show(
    directory({
      syncState: 'failed',
      failure: 'host_mismatch',
      blockedBy: 'host',
      registeredLocalIds: [],
      retryAt: Date.now() + 25_000
    })
  )
  expect(screen.queryByText('candidates')).toBeNull()
  expect(screen.getByText(/Some bots are linked to another computer/)).toBeTruthy()
  expect(screen.queryByText('Couldn’t sync bots yet. Retrying…')).toBeNull()
  expect(refresh).not.toHaveBeenCalled()

  update(directory({ syncState: 'ready', registeredLocalIds: [] }))
  expect(screen.queryByText('candidates')).toBeNull()
  expect(screen.getByText('This bot hasn’t synced yet. Try again after it connects.')).toBeTruthy()
  expect(refresh).toHaveBeenCalledWith(OWNER, false)
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(refresh).toHaveBeenLastCalledWith(OWNER, true)
})
