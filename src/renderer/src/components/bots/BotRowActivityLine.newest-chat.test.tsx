// @vitest-environment happy-dom
// The bot row's line and age follow its most recently active chat; a pin only moves a chat up its list.
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { acceptedAgentStatuses } from '@/store/slices/agent-status/status-ownership/accepted-agent-statuses'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { BotRowLineChat } from '../../../../shared/bots/bot-row-line'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type * as BotOwnWork from '@/lib/bot-own-work'
import type * as BotCatalog from '@/lib/bot-catalog'
import type * as StatusHooks from '@/components/native-chat/session/status/structured-agent-session-status-hooks'
import { botRowLineAge, useBotRowLine } from './BotRowActivityLine'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const NOW = 1_765_400_000_000

const read = vi.hoisted((): { chats: readonly BotRowLineChat[]; now: number } => ({
  chats: [],
  now: 0
}))

vi.mock('@/lib/bot-own-work', async (importOriginal) => {
  const { botOthersWorkScope } = await import('../../../../shared/bots/bot-others-work')
  return {
    ...(await importOriginal<typeof BotOwnWork>()),
    useBotOwnChats: () => read.chats,
    useBotOthersWorkScope: () => botOthersWorkScope(undefined)
  }
})
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBotPairedServerAsk: () => false,
  useBotWaits: () => [],
  useListedBotItemsNeedingOwner: () => null
}))
vi.mock('./bot-needs-you-published', () => ({ usePublishedBotNeedsYou: () => null }))
vi.mock(
  '@/components/native-chat/session/status/structured-agent-session-status-hooks',
  async (importOriginal) => ({
    ...(await importOriginal<typeof StatusHooks>()),
    useStructuredAgentSessionsStarting: () => new Set<string>()
  })
)
vi.mock('./use-bot-worker-statuses', () => ({
  useBotStatusWorkerWorkspaces: () => [],
  useLiveWorkspaceStatuses: () => []
}))
vi.mock('./use-bot-home-status', () => ({ useBotHomeStatus: () => 'inactive' }))
vi.mock('./use-bot-usage-limit-stops', () => ({ useBotUsageLimitStops: () => [null] }))
vi.mock('@/lib/window-activity/use-now', () => ({ useNow: () => read.now }))

const HOME = makeFolderWorkspace({ id: 'helper-home' })
const HOME_KEY = folderWorkspaceKey(HOME.id)

const BOT: Bot = {
  id: 'helper',
  name: 'Helper',
  hostId: 'local',
  folder: 'helper',
  folderWorkspaceId: HOME.id,
  agent: 'codex',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'home-chat',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

type Chat = {
  sessionId: string
  title?: string
  said: string
  at: number
  state?: AgentStatusEntry['state']
}

function entry({ sessionId, said, at, state = 'done' }: Chat): AgentStatusEntry {
  const paneKey = chatPaneKey(sessionId)
  return {
    paneKey,
    worktreeId: HOME_KEY,
    agentType: 'codex',
    state,
    prompt: `Asked in ${sessionId}`,
    lastAssistantMessage: said,
    updatedAt: at,
    stateStartedAt: at,
    stateHistory: []
  }
}

/** The row's line, as the sidebar reads it, with these chats said and these chats pinned. */
function rowLine(chats: readonly Chat[], pinned: readonly string[]) {
  read.now = NOW
  read.chats = chats
    .filter((chat) => chat.sessionId !== BOT.chatSessionId)
    .map((chat) => ({ paneKey: chatPaneKey(chat.sessionId), title: chat.title ?? chat.sessionId }))
  useAppStore.setState({
    pinnedBotChatIds: [...pinned],
    agentStatusByPaneKey: acceptedAgentStatuses(
      chats.map((chat) => [chatPaneKey(chat.sessionId), entry(chat)] as const)
    )
  })
  const { result } = renderHook(() => useBotRowLine(BOT, HOME))
  const { line } = result.current
  return { line, age: botRowLineAge(line, NOW, 'en-US') }
}

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

const homeChat: Chat = {
  sessionId: 'home-chat',
  said: 'Merged the release notes',
  at: NOW - 12 * MINUTE
}
const pinnedDev: Chat = {
  sessionId: 'dev',
  title: 'dev',
  said: 'Pinned dev status',
  at: NOW - 4 * DAY
}
const newerSide: Chat = {
  sessionId: 'notes',
  title: 'Notes',
  said: 'Filed the meeting notes',
  at: NOW - 5 * MINUTE
}

describe('an idle bot row reads its most recently active chat', () => {
  it('reads a newer Home Chat over an older pinned chat, message and age alike', () => {
    expect(rowLine([pinnedDev, homeChat], ['dev'])).toEqual({
      line: { kind: 'activity', place: null, text: 'Merged the release notes', at: homeChat.at },
      age: '12m'
    })
  })

  it('reads a newer unpinned side chat over an older pinned chat', () => {
    expect(rowLine([pinnedDev, newerSide, homeChat], ['dev'])).toEqual({
      line: {
        kind: 'activity',
        place: { source: null, label: 'Notes' },
        text: 'Filed the meeting notes',
        at: newerSide.at
      },
      age: '5m'
    })
  })

  it('reads a pinned chat that is itself the newest', () => {
    const pinnedNewest = { ...pinnedDev, at: NOW - 2 * MINUTE }
    expect(rowLine([pinnedNewest, newerSide, homeChat], ['dev'])).toEqual({
      line: {
        kind: 'activity',
        place: { source: null, label: 'dev' },
        text: 'Pinned dev status',
        at: pinnedNewest.at
      },
      age: '2m'
    })
  })

  it('reads the same line whether or not a chat is pinned', () => {
    const chats = [pinnedDev, newerSide, homeChat]
    const unpinned = rowLine(chats, [])
    expect(rowLine(chats, ['dev'])).toEqual(unpinned)
    expect(rowLine(chats, ['dev', 'notes'])).toEqual(unpinned)
  })

  it('takes the message and the age from one chat', () => {
    for (const pinned of [[], ['dev'], ['notes'], ['dev', 'notes']]) {
      const { line, age } = rowLine([pinnedDev, newerSide, homeChat], pinned)
      expect(line?.kind === 'activity' && [line.text, line.at, age]).toEqual([
        newerSide.said,
        newerSide.at,
        '5m'
      ])
    }
  })
})

describe('what needs the owner or is working still comes first', () => {
  // A fresh ask; one left for half an hour has decayed, as on the sidebar's agent rows.
  it('reads an older chat waiting on the owner over a newer quiet Home Chat', () => {
    const asking: Chat = {
      ...pinnedDev,
      at: NOW - 20 * MINUTE,
      said: 'Which branch should I use?',
      state: 'waiting'
    }
    expect(rowLine([asking, homeChat], []).line).toMatchObject({
      kind: 'activity',
      place: { source: null, label: 'dev' },
      text: 'Which branch should I use?'
    })
  })

  it('reads an older chat still working over a newer quiet chat, pinned or not', () => {
    const working: Chat = {
      ...newerSide,
      at: NOW - 20 * MINUTE,
      said: 'Running the tests',
      state: 'working'
    }
    for (const pinned of [[], ['dev']]) {
      expect(
        rowLine([{ ...pinnedDev, at: NOW - MINUTE }, working, homeChat], pinned).line
      ).toMatchObject({
        kind: 'activity',
        place: { source: null, label: 'Notes' },
        text: 'Running the tests'
      })
    }
  })
})
