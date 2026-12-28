import { describe, expect, it } from 'vitest'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { projectAgentSessionConversationOutline } from '../../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import { projectStructuredAgentSessionMessages } from '../../../../../../shared/agent-session/view/structured-agent-session-message-projection'
import type { AutomationRunMessage } from '../../../../../../shared/automations/automation-run-message'
import { CONNECTOR_SOURCES } from '../../../../../../shared/connectors/external-conversation-link'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatMessageSlot } from '../../conversation/slots/native-chat-transcript-slots'
import {
  nativeChatTimelineItems,
  nativeChatTimelineJumpItems,
  withUnloadedTimeline
} from './native-chat-timeline-items'
import { selectStructuredTimelineOutline } from './structured-agent-session-timeline-outline'
import type { TimelineItem } from './timeline-item'

const SENDERS = {
  you: 'You',
  agent: 'Reviewer',
  other: () => null,
  imageOnly: 'Image',
  empty: 'Message'
}

const message = (id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage => ({
  id,
  role,
  timestamp: 1,
  source: 'transcript',
  blocks: text ? [{ type: 'text', text }] : []
})

const slot = (
  entry: NativeChatMessage,
  rest: Partial<NativeChatMessageSlot> = {}
): NativeChatMessageSlot => ({
  kind: 'message',
  message: entry,
  turnKey: undefined,
  activeTurnIsWorking: false,
  trailingRun: false,
  receipt: undefined,
  status: undefined,
  folded: false,
  drawsMessage: true,
  turnFolds: false,
  turnDiff: undefined,
  estimatedHeight: 80,
  ...rest
})

const read = (slots: NativeChatMessageSlot[], awaitingInput = false) =>
  nativeChatTimelineItems(slots, SENDERS, { botChat: false, awaitingInput })

const RUN: AutomationRunMessage = {
  runId: 'run-1',
  automation: {
    id: 'automation-1',
    name: 'Morning digest',
    enabled: true,
    nextRunAt: 0,
    updatedAt: 0,
    dtstart: 0,
    rrule: '',
    workspaceId: 'workspace-1'
  },
  trigger: 'scheduled',
  instructionsLength: 0
}

const WORKER_MAIL: NonNullable<NativeChatMessage['from']> = {
  kind: 'agent',
  senders: [
    {
      party: { address: 'worker', terminalHandle: null, knotportSessionId: null },
      name: 'Worker'
    }
  ],
  orchestration: null
}

const ASKER: NonNullable<NativeChatMessage['asker']> = {
  source: CONNECTOR_SOURCES[0],
  userId: 'U1',
  name: 'Sam',
  role: 'member',
  place: { kind: 'channel', id: 'C1' }
}

const requestIds = (items: readonly TimelineItem[]): string[] =>
  items.filter(({ humanRequest }) => humanRequest).map(({ id }) => id)

describe('nativeChatTimelineItems', () => {
  it('gives prompts and replies a tick, and tool steps and folded work none', () => {
    const items = read([
      slot(message('p', 'user', 'Check the build')),
      slot(message('t', 'tool', 'ran a command')),
      slot(message('f', 'assistant', 'Looking'), { folded: true }),
      slot(message('q', 'assistant', '')),
      slot(message('h', 'assistant', 'Hidden'), { drawsMessage: false }),
      slot(message('r', 'assistant', 'The build is **green**.'))
    ])
    expect(items.map(({ id, slotIndex, senderName }) => [id, slotIndex, senderName])).toEqual([
      ['p', 0, 'You'],
      ['r', 5, 'Reviewer']
    ])
  })

  it('marks the newest reply while the chat waits for the reader', () => {
    const slots = [
      slot(message('p', 'user', 'Check')),
      slot(message('r', 'assistant', 'Ship it now?'))
    ]
    expect(read(slots, true).map(({ decision }) => decision)).toEqual([undefined, 'open'])
    expect(read(slots.slice(0, 1), true)[0]!.decision).toBeUndefined()
  })

  it('puts unloaded prompts and their replies first, without repeating what is loaded', () => {
    const loaded = read([slot(message('b', 'user', 'Second'))])
    const items = withUnloadedTimeline(
      [
        { id: 'a', text: 'First', hasImages: false, reply: 'Done' },
        { id: 'b', text: 'Second', hasImages: false, reply: 'Done too' }
      ],
      loaded,
      SENDERS
    )
    expect(items.map(({ id, rowId, slotIndex }) => [id, rowId, slotIndex])).toEqual([
      ['a', 'a', null],
      ['a:reply', 'a:reply', null],
      ['b', 'b', 0]
    ])
    expect(withUnloadedTimeline(null, loaded, SENDERS)).toBe(loaded)
  })
})

describe('human requests in an agent or bot chat', () => {
  it('marks what a person asked, in words or pictures, and no reply, decision or run', () => {
    const items = read(
      [
        slot(message('words', 'user', 'Check the build')),
        slot(message('answer', 'assistant', 'It is green.')),
        slot({
          ...message('picture', 'user', ''),
          blocks: [{ type: 'image-ref', path: '/pictures/chart.png' }]
        }),
        slot({ ...message('run', 'user', 'Post the digest'), automationRun: RUN }),
        slot(message('digest', 'assistant', 'Three things today.')),
        slot(message('question', 'assistant', 'Which one?'), {
          receipt: {
            kind: 'question',
            question: 'Which one?',
            options: [],
            resolution: {
              state: 'resolved',
              selectedOptionId: null,
              resolvedBy: null,
              resolvedAt: null
            }
          }
        }),
        slot({ ...message('elsewhere', 'user', 'And from our channel?'), asker: ASKER }),
        slot({ ...message('app', 'user', 'Deploy finished'), asker: { ...ASKER, app: true } }),
        slot({
          ...message('their-bot', 'user', 'Sam wonders'),
          asker: { ...ASKER, via: { userId: 'U2', name: 'Helper' } }
        }),
        slot({
          ...message('paired', 'user', 'From my other computer'),
          typist: { name: 'Sam', accountId: 'account-2' }
        }),
        slot({ ...message('carries', 'user', 'Go on'), automationResultsCarried: 2 }),
        slot(message('newest', 'assistant', 'Ship it now?'))
      ],
      true
    )
    expect(items).toHaveLength(12)
    expect(requestIds(items)).toEqual(['words', 'picture', 'elsewhere', 'paired', 'carries'])
  })

  it('gives mail, notices and sends taken back no item at all', () => {
    const items = read([
      slot({ ...message('mail', 'user', 'Report'), from: WORKER_MAIL }),
      slot({ ...message('created', 'user', 'Hello'), knotportNotice: 'bot-created' }),
      slot({ ...message('back', 'user', 'Never mind'), stoppedBeforeStart: true })
    ])
    expect(items).toEqual([])
  })

  it('keeps the same requests wherever the loaded window starts', () => {
    const asked: [string, Partial<AgentJournalMessageItem>][] = [
      ['ask-1', {}],
      ['run', { origin: 'automation-run', automationRun: RUN }],
      ['ask-2', {}],
      // Its run is missing, as on a chat an automation started.
      ['bare-run', { origin: 'automation-run' }],
      // An agent sent it from a terminal, and named no sender.
      ['agent-send', { typedBy: { by: 'agent' } }],
      ['ask-3', {}]
    ]
    const journal = asked
      .flatMap(([id, marks]): [string, AgentJournalMessageItem][] => [
        [id, { kind: 'message', role: 'user', blocks: [], ...marks }],
        [`${id}-reply`, { kind: 'message', role: 'assistant', blocks: [] }]
      ])
      .map(([itemId, body], index): AgentJournalRenderItem => ({
        itemId,
        revision: 1,
        sequence: index + 1,
        observedAt: index + 1,
        body: { ...body, blocks: [{ type: 'text', text: `Words of ${itemId}` }] }
      }))
    const outline = {
      sessionId: 'session-1',
      humanMessagesOnly: true as const,
      cursor: { epoch: 'epoch-1', sequence: journal.length },
      entries: projectAgentSessionConversationOutline(journal, []),
      omittedEntries: 0
    }
    for (let first = 0; first < journal.length; first += 1) {
      const loaded = journal.slice(first)
      const view = selectStructuredTimelineOutline(outline, {
        epoch: 'epoch-1',
        oldestLoadedSequence: loaded[0]!.sequence,
        hasOlder: first > 0,
        contextFloor: 0
      })
      const items = withUnloadedTimeline(
        view.kind === 'fresh' ? view.entries : null,
        read(projectStructuredAgentSessionMessages(loaded, [], []).map((entry) => slot(entry))),
        SENDERS
      )
      expect(requestIds(items), `loaded from ${journal[first]!.itemId}`).toEqual([
        'ask-1',
        'ask-2',
        'ask-3'
      ])
      // The rest keep a place for a search to go to.
      for (const id of ['run', 'bare-run', 'agent-send']) {
        expect(items.find((item) => item.id === id)?.humanRequest).toBe(false)
      }
    }
  })

  it('leaves out unloaded prompts an older host cannot vouch for', () => {
    const items = withUnloadedTimeline(
      [{ id: 'old', text: 'Who wrote this?', hasImages: false, reply: 'Done' }],
      read([slot(message('new', 'user', 'Me'))]),
      SENDERS
    )
    expect(items.map(({ id }) => id)).toEqual(['old', 'old:reply', 'new'])
    expect(requestIds(items)).toEqual(['new'])
  })
})

describe('nativeChatTimelineJumpItems', () => {
  const jumpsOf = (slots: NativeChatMessageSlot[]) =>
    nativeChatTimelineJumpItems(read(slots), slots).filter(({ id }) => id.endsWith(':reply'))

  it("finds a reply picked before it was loaded at its turn's last words", () => {
    const turn = { turnKey: 'ask' }
    const slots = [
      slot(message('ask', 'user', 'Compare the two builds'), turn),
      slot(message('aside', 'assistant', 'Reading both logs'), turn),
      slot(message('steer', 'user', 'Only the slow one'), turn),
      slot(message('answer', 'assistant', 'The second build is slower.'), turn),
      slot(
        {
          ...message('chart', 'assistant', ''),
          blocks: [{ type: 'image-ref', path: '/pictures/chart.png' }]
        },
        turn
      ),
      slot(message('next', 'user', 'Thanks'), { turnKey: 'next' }),
      slot(message('welcome', 'assistant', 'Any time.'), { turnKey: 'next' })
    ]
    expect(jumpsOf(slots)).toEqual([
      { id: 'next:reply', slotIndex: 6, landsOn: 'welcome' },
      { id: 'ask:reply', slotIndex: 3, landsOn: 'answer' }
    ])
  })

  it('falls back to the prompt when the chat draws no reply', () => {
    const turn = { turnKey: 'ask' }
    const slots = [
      slot(message('ask', 'user', 'Check quietly'), turn),
      slot(message('hidden', 'assistant', 'Nothing new'), { ...turn, folded: true })
    ]
    expect(jumpsOf(slots)).toEqual([{ id: 'ask:reply', slotIndex: 0, landsOn: 'ask' }])
  })

  it('does not find it before its prompt or its words are loaded', () => {
    const items = withUnloadedTimeline(
      [{ id: 'ask', text: 'Compare', hasImages: false, reply: 'The second is slower.' }],
      read([slot(message('new', 'user', 'Me'), { turnKey: 'new' })]),
      SENDERS
    )
    expect(
      nativeChatTimelineJumpItems(items, [slot(message('new', 'user', 'Me'))]).filter(
        ({ slotIndex }) => slotIndex === null
      )
    ).toEqual([
      { id: 'ask', slotIndex: null },
      { id: 'ask:reply', slotIndex: null }
    ])
  })
})
