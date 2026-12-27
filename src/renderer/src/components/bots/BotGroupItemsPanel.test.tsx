// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { publishBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { useAppStore } from '@/store'
import { ItemChip } from '@/components/native-chat/bot-items/NativeChatBotItemNoteRow'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotItemFilter } from '../../../../shared/bots/bot-item-groups'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { makeTestBotItem } from '../../../../shared/bots/bot-item.test-fixture'
import { BotGroupItemsPanel } from './BotGroupItemsPanel'

const group: BotGroup = {
  id: 'group',
  name: 'Release crew',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'release-crew',
  folderWorkspaceId: 'workspace',
  speaking: 'when_mentioned',
  members: [
    { botId: 'a', sessionId: 'room-a' },
    { botId: 'b', sessionId: 'room-b' }
  ]
}
const planned = makeTestBotItem(1, {
  status: 'planned',
  owner: { botId: 'a', name: 'Release bot' },
  chat: { kind: 'chat', id: 'room-a', title: 'Release crew' }
})
const first = { id: 'a', name: 'Release bot', hostId: 'local', avatar: null, paused: true }
const second = { ...first, id: 'b', name: 'Docs bot' }
let members = [first, second]
let outside = 0
let noItems = false
let capturedFilter: BotItemFilter | undefined
let capturedMembers: readonly { id: string; hostId: string }[] = []
let paneBot: { id: string } | null = null
// A function read keeps TS from narrowing paneBot after the test resets it.
const currentPaneBot = (): { id: string } | null => paneBot

const refreshBots = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => members, readBots: () => [], refreshBots }))
let headerState: string | undefined
vi.mock('./BotGroupPanelHeader', () => ({
  BotGroupPanelHeader: ({ membersState }: { membersState?: string }) => {
    headerState = membersState
    return null
  }
}))
vi.mock('./items/BotItemPane', () => ({
  BotItemPane: ({ bot }: { bot: { id: string } }) => {
    paneBot = bot
    return null
  }
}))
vi.mock('./use-bot-group-items', () => ({
  useBotGroupItems: (shown: typeof capturedMembers, filter: BotItemFilter) => {
    capturedMembers = shown
    capturedFilter = filter
    return {
      ready: true,
      offline: false,
      outside,
      needsYou: outside,
      working: 0,
      needs: [],
      stoppedForSignIn: [],
      shown: noItems ? [] : [planned],
      openCounts: new Map(),
      botOf: () => first,
      // The planned row is the paired member's while it's read.
      botOfUid: () => shown.find((bot) => bot.id === 'p') ?? null,
      seenOf: () => 'e10',
      list: {
        groups: {
          needs_you: [],
          working: [],
          waiting: [],
          planned: noItems ? [] : [planned],
          snoozed: [],
          stale: [],
          closed: []
        },
        closedTotal: 0,
        loadMoreClosed: null,
        closedEnded: true
      }
    }
  }
}))

afterEach(() => {
  cleanup()
  noItems = false
})

it('shows the all-clear when one member resumes in an otherwise idle group', () => {
  members = [first, second]
  outside = 0
  const panel = render(<BotGroupItemsPanel group={group} />, { wrapper: TooltipProvider })
  const allClearStatuses = (): Element[] =>
    screen.queryAllByRole('status').filter((el) => !el.closest('[data-empty-state]'))
  expect(allClearStatuses()).toHaveLength(0)
  members = [first, { ...second, paused: false }]
  panel.rerender(<BotGroupItemsPanel group={group} />)
  expect(allClearStatuses()).toHaveLength(1)
})

it('reads all member work by default', () => {
  render(<BotGroupItemsPanel group={group} />, { wrapper: TooltipProvider })
  expect(capturedFilter?.chatIds).toBeNull()
})

const paired = { ...first, id: 'p', name: 'Paired bot', hostId: 'runtime:env-1' }
const remote = {
  environmentId: 'env-1',
  botId: 'p',
  chatSessionId: 'chat-p',
  computer: 'Studio',
  joinedAfter: 0,
  name: 'Paired bot',
  avatar: null,
  agent: 'claude' as const
}

function pairedHost(state: 'live' | 'offline'): void {
  setBotHostListing({
    hosts: [
      { hostId: 'local', state: 'live' },
      { hostId: 'runtime:env-1', state },
      { hostId: 'runtime:env-2', state: 'live' }
    ],
    updateNeeded: []
  })
}

function shownMembers(): string[] {
  render(<BotGroupItemsPanel group={{ ...group, remoteMembers: [remote] }} />, {
    wrapper: TooltipProvider
  })
  return capturedMembers.map(({ id, hostId }) => `${hostId}/${id}`)
}

it('reads the members on paired computers too', () => {
  pairedHost('live')
  members = [{ ...second, hostId: 'runtime:env-2' }, paired, first, second]
  expect(shownMembers()).toEqual(['local/a', 'local/b', 'runtime:env-1/p'])
})

it('leaves out a member whose paired computer is offline', () => {
  pairedHost('offline')
  members = [paired, first, second]
  expect(shownMembers()).toEqual(['local/a', 'local/b'])
})

it("keeps an open paired member's item up while its computer is offline", () => {
  pairedHost('live')
  members = [paired, first, second]
  render(<BotGroupItemsPanel group={{ ...group, remoteMembers: [remote] }} />, {
    wrapper: TooltipProvider
  })
  fireEvent.click(screen.getByRole('button', { name: /Planned/ }))
  fireEvent.click(screen.getByText(planned.title))
  expect(paneBot?.id).toBe('p')
  paneBot = null
  act(() => pairedHost('offline'))
  expect(currentPaneBot()?.id).toBe('p')
  expect(capturedMembers.map(({ id }) => id)).toContain('p')
})

it("opens a group chat's item chip on the owning member's item", () => {
  pairedHost('live')
  members = [paired, first, second]
  // Its own id keeps an earlier test's open item, held per walk key, out of this panel.
  const room = { ...group, id: 'room', remoteMembers: [remote] }
  publishBotGroups([room])
  useAppStore.setState({ activeWorktreeId: folderWorkspaceKey(group.folderWorkspaceId) })
  paneBot = null
  render(
    <>
      <ItemChip item={{ uid: planned.uid, number: 1, title: 'Chip', status: 'planned' }} />
      <BotGroupItemsPanel group={room} />
    </>,
    { wrapper: TooltipProvider }
  )
  expect(currentPaneBot()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Chip/ }))
  expect(currentPaneBot()?.id).toBe('p')
})

it('renders the Repositories section for linking 0..N repositories to the group', () => {
  members = [first, second]
  render(<BotGroupItemsPanel group={group} />, { wrapper: TooltipProvider })
  expect(screen.getByText('Repositories')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Link repository' })).toBeTruthy()
})

// Whether a group has members is what it saves, not which bots are read yet: a saved member still being
// read loads, one that can't be read now says why (BotGroupItemsPanel.unread-members.test.tsx), and only a
// group that saves none is empty.
it('loads, and says nothing of no bots, while its saved member is still being read', () => {
  pairedHost('live')
  members = []
  render(<BotGroupItemsPanel group={{ ...group, id: 'reading' }} />, { wrapper: TooltipProvider })
  expect(screen.getByText('Loading items…')).toBeTruthy()
  expect(screen.queryByText('No bots in this group yet')).toBeNull()
  expect(screen.queryByText('Couldn’t load bots')).toBeNull()
})

it('says a group that saves no member has no bots', () => {
  pairedHost('live')
  members = [first, second]
  render(<BotGroupItemsPanel group={{ ...group, id: 'none', members: [] }} />, {
    wrapper: TooltipProvider
  })
  expect(screen.getByText('No bots in this group yet')).toBeTruthy()
  expect(screen.queryByText('Loading items…')).toBeNull()
})

// The header counts only once every computer a member is on has read its bots: a local member read while
// the paired computer of another still lists hands it `partial`, and that computer's answer `shown`.
it('tells the header its counts wait while a member’s paired computer still lists its bots', () => {
  pairedHost('live')
  publishBots([makeTestBot({ id: first.id, name: first.name })], {
    threadReplies: false,
    webhooks: undefined
  })
  members = [first]
  const mixed = {
    ...group,
    id: 'mixed',
    members: [{ botId: 'a', sessionId: 'room-a' }],
    remoteMembers: [remote]
  }
  render(<BotGroupItemsPanel group={mixed} />, { wrapper: TooltipProvider })
  expect(headerState).toBe('partial')
  act(() => {
    publishBots(
      [makeTestBot({ id: paired.id, name: paired.name })],
      { threadReplies: false, webhooks: undefined },
      'runtime:env-1'
    )
  })
  expect(headerState).toBe('shown')
})

// Items of a member still being read aren't known: neither "no items" nor the all-clear until it is.
it.each([
  { items: 'none', empty: true, line: 'No items from this group yet' },
  { items: 'only planned ones', empty: false, line: 'Nothing needs you' }
])(
  'says neither no items nor all clear while a member’s paired computer still lists its bots ($items)',
  ({ empty, line }) => {
    // Drop the paired computer so it comes back unread.
    setBotHostListing({ hosts: [{ hostId: 'local', state: 'live' }], updateNeeded: [] })
    pairedHost('live')
    noItems = empty
    const awake = { ...first, paused: false }
    publishBots([makeTestBot({ id: awake.id, name: awake.name })], {
      threadReplies: false,
      webhooks: undefined
    })
    members = [awake]
    const mixed = {
      ...group,
      id: `mixed-${empty}`,
      members: [{ botId: 'a', sessionId: 'room-a' }],
      remoteMembers: [remote]
    }
    render(<BotGroupItemsPanel group={mixed} />, { wrapper: TooltipProvider })
    expect(headerState).toBe('partial')
    expect(screen.queryByText(line)).toBeNull()
    act(() => {
      publishBots(
        [makeTestBot({ id: paired.id, name: paired.name })],
        { threadReplies: false, webhooks: undefined },
        'runtime:env-1'
      )
    })
    expect(headerState).toBe('shown')
    expect(screen.getByText(line)).toBeTruthy()
  }
)
