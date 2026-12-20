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

it('keeps local bots selectable and shows a non-blocking footer note while cloud sync fails', async () => {
  const { update } = show(
    directory({
      syncState: 'failed',
      failure: 'unknown',
      registeredLocalIds: [],
      retryAt: Date.now() + 2_000
    })
  )
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(screen.queryByText('Couldn’t sync bots yet. Retrying…')).toBeNull()
  expect(
    screen.getByText('Local bots are ready. Cloud sharing will sync once reconnected.')
  ).toBeTruthy()
  expect(refresh).not.toHaveBeenCalled()
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  })
  expect(refresh).toHaveBeenCalledWith(OWNER, true)
  update(directory({}))
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})

it('shows signing-key cloud note without hiding local candidates or auto-looping', () => {
  const failed = directory({
    syncState: 'failed',
    failure: 'signing_key_unavailable',
    registeredLocalIds: [],
    retryAt: null
  })
  const { update } = show(failed)
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(
    screen.getByText('Local bots are ready. Remote sharing needs signing key access.')
  ).toBeTruthy()
  expect(refresh).not.toHaveBeenCalled()
  update({ ...failed })
  expect(refresh).not.toHaveBeenCalled()
})

it('asks for one background pass when a network failure has no retry scheduled without hiding candidates', () => {
  const failed = directory({ syncState: 'failed', failure: 'network', registeredLocalIds: [] })
  const { update } = show(failed)
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(
    screen.getByText('Local bots are ready. Cloud sharing will sync once reconnected.')
  ).toBeTruthy()
  expect(refresh).toHaveBeenCalledWith(OWNER, false)
  update({ ...failed })
  update({ ...failed })
  expect(refresh).toHaveBeenCalledOnce()
})

it('keeps candidates visible without a blocking banner while an idle directory syncs in the background', () => {
  const { update } = show(directory({ syncState: 'idle', registeredLocalIds: [] }))
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(screen.queryByText('Syncing your bots…')).toBeNull()
  expect(refresh).toHaveBeenCalledWith(OWNER, false)
  update(directory({ syncState: 'syncing', registeredLocalIds: [] }))
  expect(screen.getByText('candidates')).toBeTruthy()
  update(directory({}))
  expect(screen.getByText('candidates')).toBeTruthy()
})

it('keeps a host block note unobtrusive alongside local candidates without showing the retry lockout', () => {
  show(
    directory({
      syncState: 'failed',
      failure: 'host_mismatch',
      blockedBy: 'host',
      registeredLocalIds: [],
      retryAt: Date.now() + 25_000
    })
  )
  expect(screen.getByText('candidates')).toBeTruthy()
  expect(screen.getByText(/Some bots are linked to another computer/)).toBeTruthy()
  expect(screen.queryByText('Couldn’t sync bots yet. Retrying…')).toBeNull()
  expect(refresh).not.toHaveBeenCalled()
})
