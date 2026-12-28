// @vitest-environment happy-dom
import { useEffect } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../../../shared/bots/bot-group'
import type { BotGroupPostedReply } from '../../../../shared/bots/bot-group-schema'
import type { NativeChatStepDensity } from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import type { BotGroupSession } from './BotGroupSessionReader'

const group: BotGroup = {
  id: 'group-1',
  name: 'Garden crew',
  hostId: 'local',
  revision: 1,
  createdAt: 1,
  folder: 'garden-crew',
  folderWorkspaceId: 'workspace-1',
  speaking: 'when_mentioned',
  members: []
}

type Room = { messages: BotGroupMessage[]; replies: BotGroupPostedReply[]; items: Items }
type Items = Record<string, readonly AgentJournalRenderItem[]>
const room = vi.hoisted((): { now: Room } => ({ now: { messages: [], replies: [], items: {} } }))

vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [group] }))
vi.mock('./use-bot-group-transcript', () => ({
  useBotGroupTranscript: () => ({
    data: { group, messages: room.now.messages, replies: room.now.replies, hasEarlier: false },
    apply: vi.fn(),
    loadEarlier: vi.fn()
  })
}))
vi.mock('./use-bot-group-room-read', () => ({ useBotGroupRoomRead: () => {} }))
vi.mock('./BotGroupTranscriptOwner', () => ({
  BotGroupTranscriptOwner: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useBotGroupFileContexts: () => new Map()
}))
vi.mock('./use-bot-group-composer-room', () => ({
  useBotGroupComposerRoom: () => ({ room: undefined, mentionNames: [], recipientId: null })
}))
vi.mock('./use-bot-group-composer-transport', () => ({ useBotGroupComposerTransport: () => ({}) }))
vi.mock('./use-bot-group-timeline', () => ({
  useBotGroupTimeline: () => ({ items: [], avatars: new Map() })
}))
vi.mock('./BotGroupDelegationList', () => ({ BotGroupDelegationList: () => null }))
vi.mock('./BotGroupRoomTitleRow', () => ({ BotGroupRoomTitleRow: () => null }))
vi.mock('./BotGroupApprovalDock', () => ({ BotGroupApprovalDock: () => null }))
vi.mock('./use-bot-group-room-links', () => ({ useBotGroupLinkContextFor: () => () => null }))
vi.mock('../native-chat/composer/NativeChatComposer', () => ({ NativeChatComposer: () => null }))
vi.mock('../native-chat/use-native-chat-surface', () => ({
  useNativeChatSurface: () => ({
    onLinkClick: vi.fn(),
    requestLinkActions: vi.fn(),
    rootRef: { current: null }
  })
}))
vi.mock('../native-chat/NativeChatSurface', () => ({
  NativeChatSurface: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  NativeChatSurfaceFindBar: () => null
}))
vi.mock('./BotGroupSessionReader', () => ({
  // Each member's session, as its reader reports it: the turns' rows and nothing else.
  BotGroupSessionReader: ({
    turn,
    report
  }: {
    turn: { sessionId: string }
    report: (sessionId: string, session: BotGroupSession | null) => void
  }) => {
    const { items } = room.now
    useEffect(() => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the room reads only these fields of a session.
      const session = {
        isWorking: false,
        submissions: [],
        queuedMessages: { holds: () => false },
        groupTurnItems: (operationId: string) => items[operationId] ?? []
      } as unknown as BotGroupSession
      report(turn.sessionId, session)
    }, [items, report, turn.sessionId])
    return null
  }
}))

import { BotGroupChat } from './BotGroupChat'

function setDensity(nativeChatStepDensity: NativeChatStepDensity | undefined): void {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture-home'), nativeChatStepDensity }
  })
}

beforeEach(() => {
  room.now = { messages: [], replies: [], items: {} }
  setDensity(undefined)
})
afterEach(cleanup)

const turnOf = (id: string): BotGroupTurn => ({
  operationId: id,
  botId: `bot-${id}`,
  botName: `Helper ${id}`,
  avatar: null,
  agent: 'droid',
  sessionId: `session-${id}`
})
const post = (sequence: number, turns: string[]): BotGroupMessage => ({
  id: `post-${sequence}`,
  groupId: group.id,
  sequence,
  createdAt: sequence,
  text: 'Sort the beds.',
  author: { kind: 'owner' },
  turns: turns.map(turnOf)
})
/** A turn's finished reply takes the turn out of its post and into a row of its own. */
const replyOf = (id: string, after: number): BotGroupPostedReply => ({
  order: { after, reply: 1 },
  turn: { ...turnOf(id), reply: `Beds sorted by ${id}.` }
})

/** A turn's rows: its record, two steps, and once it ends its words. */
function rowsOf(id: string, state: 'running' | 'completed'): AgentJournalRenderItem[] {
  const ended = state === 'completed'
  const bodies: [string, AgentJournalItemBody][] = [
    [
      `turn-${id}`,
      {
        kind: 'turn',
        turnId: id,
        state,
        startedAt: 1_000,
        ...(ended ? { outcome: 'success', completedAt: 49_000 } : {})
      }
    ],
    ...['read', 'sort'].map((name): [string, AgentJournalItemBody] => [
      `${name}-${id}`,
      {
        kind: 'tool-call',
        name: 'Bash',
        input: { command: `pnpm ${name}`, description: `Step ${name}` },
        state: ended || name === 'read' ? 'completed' : 'running'
      }
    ]),
    ...(ended
      ? [
          [
            `words-${id}`,
            {
              kind: 'message',
              role: 'assistant',
              blocks: [{ type: 'text', text: `Beds sorted by ${id}.` }]
            }
          ] satisfies [string, AgentJournalItemBody]
        ]
      : [])
  ]
  return bodies.map(([itemId, body], index) => ({
    itemId,
    revision: 1,
    body,
    sequence: index,
    observedAt: 1_000 + index,
    turnScope: { kind: 'turn', turnItemId: `turn-${id}` }
  }))
}

const view = (): React.JSX.Element => (
  <TooltipProvider>
    <BotGroupChat roomId={group.id} tabId="tab-1" isVisible isFocusedGroup />
  </TooltipProvider>
)
function openRoom(now: Room) {
  room.now = now
  const { rerender } = render(view())
  return (next: Room): void => {
    room.now = next
    rerender(view())
  }
}
const turn = (id: string) => document.querySelector<HTMLElement>(`[data-group-turn="${id}"]`)!
const runs = (id: string) => [
  ...turn(id).querySelectorAll<HTMLElement>('[data-native-chat-tool-run-state]')
]
const steps = (id: string) => turn(id).querySelectorAll('[data-native-chat-tool-run-row]')
const bar = (id: string) => turn(id).querySelector<HTMLElement>('[data-native-chat-turn-status]')!

/** The reader scrolls up from the latest messages, or back down to them. */
function readerScrolls(way: 'up' | 'down'): void {
  const scroller = document.querySelector<HTMLElement>('[data-native-chat-scroll]')!
  Object.defineProperties(scroller, {
    clientHeight: { value: 400, configurable: true },
    scrollHeight: { value: 2000, configurable: true }
  })
  const [from, to] = way === 'up' ? [1600, 200] : [200, 1600]
  scroller.scrollTop = from
  fireEvent.scroll(scroller)
  fireEvent.wheel(scroller, { deltaY: to - from })
  scroller.scrollTop = to
  fireEvent.scroll(scroller)
}

const running: Room = {
  messages: [post(1, ['a'])],
  replies: [],
  items: { a: rowsOf('a', 'running') }
}
const ended: Room = { ...running, items: { a: rowsOf('a', 'completed') } }
const replied: Room = { ...ended, replies: [replyOf('a', 1)] }
const next: Room = {
  messages: [post(1, ['a']), post(2, ['b'])],
  replies: replied.replies,
  items: { ...replied.items, b: rowsOf('b', 'running') }
}

describe("a group turn's steps", () => {
  it('fold behind its time as it ends, for a reader at the latest messages', () => {
    const show = openRoom(running)
    expect(runs('a')).toHaveLength(1)
    show(ended)
    expect(screen.getByText('Beds sorted by a.')).toBeTruthy()
    expect(runs('a')).toHaveLength(0)
    show(replied)
    expect(runs('a')).toHaveLength(0)

    fireEvent.click(bar('a'))
    expect(runs('a')).toHaveLength(1)
    expect(steps('a')).toHaveLength(0)
    fireEvent.click(bar('a'))
    expect(runs('a')).toHaveLength(0)
  })

  it.each([
    ['as it ends', [ended]],
    ['as its reply moves it to a row of its own', [replied]],
    ['one after the other', [ended, replied]]
  ])('stay where the reader opened the run, %s', (_case, rooms) => {
    const show = openRoom(running)
    fireEvent.click(runs('a')[0]!)
    expect(steps('a')).toHaveLength(2)
    rooms.forEach(show)
    expect(steps('a')).toHaveLength(2)

    // Another member's turn leaves it open; only the reader folds it.
    show(next)
    expect(steps('a')).toHaveLength(2)
    fireEvent.click(bar('a'))
    expect(runs('a')).toHaveLength(0)
    show({ ...next, items: { ...next.items, b: rowsOf('b', 'completed') } })
    expect(runs('a')).toHaveLength(0)
    expect(runs('b')).toHaveLength(0)
  })

  it('stay for a reader further up, until a turn begins with them back at the end', () => {
    const show = openRoom(running)
    readerScrolls('up')
    show(ended)
    expect(runs('a')).toHaveLength(1)
    show(replied)
    expect(runs('a')).toHaveLength(1)
    readerScrolls('down')
    expect(runs('a')).toHaveLength(1)
    show(next)
    expect(runs('a')).toHaveLength(0)
    expect(runs('b')).toHaveLength(1)
  })

  it('all show until another turn begins, when every step is asked for', () => {
    setDensity('every-step')
    const show = openRoom(running)
    expect(steps('a')).toHaveLength(2)
    show(ended)
    show(replied)
    expect(steps('a')).toHaveLength(2)
    show(next)
    expect(runs('a')).toHaveLength(0)
    expect(steps('b')).toHaveLength(2)
  })

  it('all stay for a reader further up as another turn begins, when every step is asked for', () => {
    setDensity('every-step')
    const show = openRoom(running)
    readerScrolls('up')
    show(replied)
    show(next)
    expect(steps('a')).toHaveLength(2)
  })
})
