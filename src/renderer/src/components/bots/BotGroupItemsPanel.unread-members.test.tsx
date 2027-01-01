// @vitest-environment happy-dom
// A group whose saved members aren't read yet says why once, in the panel; the header says nothing of it.
// Try again reads only connected computers, so it shows only when one of them refused its list: a member on
// a computer that is away is named by that computer, with nothing to press. A list that answered without a
// saved bot is not a failed read: the group shows as one with no bots. A bot its computer listed, then hidden
// because that computer went away, is away, not gone.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { refreshBotHost } from '@/lib/bot-catalog'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotGroupItemsPanel } from './BotGroupItemsPanel'

type ListRead = {
  target: unknown
  resolve: (answer: unknown) => void
  reject: (error: Error) => void
}
const listReads: ListRead[] = []

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (target: unknown, method: string) =>
    method === 'bots.list'
      ? new Promise((resolve, reject) => listReads.push({ target, resolve, reject }))
      : Promise.resolve({})
}))
vi.mock('./use-bot-group-items', () => ({
  useBotGroupItems: () => ({
    ready: true,
    offline: false,
    outside: 0,
    needsYou: 0,
    working: 0,
    next: null,
    needs: [],
    stoppedForSignIn: [],
    shown: [],
    openCounts: new Map(),
    botOf: () => null,
    botOfUid: () => null,
    seenOf: () => null,
    list: {
      groups: {
        needs_you: [],
        working: [],
        waiting: [],
        planned: [],
        snoozed: [],
        stale: [],
        closed: []
      },
      closedTotal: 0,
      loadMoreClosed: null,
      closedEnded: true
    }
  })
}))

const FAILED = 'Couldn’t load bots'
const AWAY = 'Can’t reach Studio'

// The saved member as its computer lists it: as its own, the catalog stamps the computer on it.
const PAIRED_BOT: Bot = {
  id: 'p',
  name: 'Paired bot',
  hostId: 'local',
  folder: 'paired',
  folderWorkspaceId: 'paired-folder',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'chat-p',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const group: BotGroup = {
  id: 'away-group',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'workspace',
  speaking: 'when_mentioned',
  members: [],
  remoteMembers: [
    {
      environmentId: 'env-1',
      botId: 'p',
      chatSessionId: 'chat-p',
      computer: 'Studio',
      joinedAfter: 0,
      name: 'Paired bot',
      avatar: null,
      agent: 'claude'
    }
  ]
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  useAppStore.setState({
    runtimeEnvironments: [publicRuntimeEnvironment({ id: 'env-1', name: 'Studio' })]
  })
  publishBots([], { threadReplies: false, webhooks: undefined })
  // Each test's paired computer starts unread: dropped from the listing, it comes back fresh.
  setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
})

afterEach(async () => {
  cleanup()
  // A read left out would hold the next test's refresh: each test starts its own.
  await act(async () => {
    for (const read of listReads.splice(0)) {
      read.reject(new Error('test over'))
    }
  })
  vi.restoreAllMocks()
})

function pairedComputer(state: 'live' | 'offline'): void {
  act(() =>
    setBotHostListing({
      hosts: [
        { hostId: 'local', state: 'live' },
        { hostId: 'runtime:env-1', state }
      ],
      updateNeeded: []
    })
  )
}

function renderGroup(): void {
  render(<BotGroupItemsPanel group={group} />, {
    wrapper: ({ children }) => (
      <ConfirmationDialogProvider>
        <TooltipProvider>{children}</TooltipProvider>
      </ConfirmationDialogProvider>
    )
  })
}

it('names the computer a member is on while it is away, once, with no Try again', async () => {
  pairedComputer('offline')
  renderGroup()
  await act(async () => {})
  expect(screen.getAllByText(AWAY)).toHaveLength(1)
  expect(screen.queryByText(FAILED)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(listReads.map((read) => read.target)).not.toContainEqual(
    expect.objectContaining({ environmentId: 'env-1' })
  )
})

it('says a connected computer’s refused list once, and Try again reads that computer again', async () => {
  pairedComputer('live')
  const first = refreshBotHost('runtime:env-1')
  await act(async () => {
    listReads.shift()!.reject(new Error('host busy'))
    await first
  })
  renderGroup()
  expect(screen.getAllByText(FAILED)).toHaveLength(1)
  expect(screen.queryByText(AWAY)).toBeNull()

  listReads.length = 0
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  })
  expect(listReads.map((read) => read.target)).toContainEqual(
    expect.objectContaining({ environmentId: 'env-1' })
  )
})

it('shows a group as empty when its computer’s list answered without the saved bot', async () => {
  pairedComputer('live')
  const first = refreshBotHost('runtime:env-1')
  await act(async () => {
    listReads.shift()!.resolve({ bots: [], threadReplies: true })
    await first
  })
  renderGroup()
  expect(screen.queryByText(FAILED)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  expect(screen.getByText('No bots in this group yet')).toBeTruthy()
})

it('calls an away paired server with no name the Knotport server, not by its id', async () => {
  useAppStore.setState({ runtimeEnvironments: [] })
  pairedComputer('offline')
  renderGroup()
  await act(async () => {})
  expect(screen.getAllByText("Can't reach Knotport server")).toHaveLength(1)
  expect(screen.queryByText(/env-1/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})

it('names the computer, not an empty group, when it goes away after listing the saved bot', async () => {
  pairedComputer('live')
  const first = refreshBotHost('runtime:env-1')
  await act(async () => {
    listReads.shift()!.resolve({ bots: [PAIRED_BOT], threadReplies: true })
    await first
  })
  renderGroup()
  await act(async () => {})
  expect(screen.queryByText(AWAY)).toBeNull()
  expect(screen.queryByText('No bots in this group yet')).toBeNull()

  pairedComputer('offline')
  await act(async () => {})
  expect(screen.getAllByText(AWAY)).toHaveLength(1)
  expect(screen.queryByText('No bots in this group yet')).toBeNull()
  expect(screen.queryByText('No bots in this group')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Manage members' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
})
