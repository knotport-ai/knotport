// @vitest-environment happy-dom
// An ask the owner answered: its item is read to know that all of it was, and the chat then draws the
// ask as one line.
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import { useEffect, useMemo } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as open from '@/components/bots/items/bot-item-open'
import * as read from '@/components/bots/items/use-bot-items'
import * as catalog from '@/lib/bot-catalog'
import { specialistBot as bot } from '@/components/bots/items/shared-task.test-fixture'
import {
  targetBotSidebarTask,
  useBotLinkItemTarget
} from '@/lib/agent-session/open/bot-link-item-target'
import {
  parseBotItemEventId,
  type BotItem,
  type BotItemEvent
} from '../../../../../shared/bots/bot-items'
import { botItemNoteEntry, type BotItemNoteEntry } from '../../../../../shared/bots/bot-item-note'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import { buildNativeChatTranscript } from '../conversation/slots/native-chat-transcript-slots'
import { nativeChatTimelineItems } from '../viewport/timeline/native-chat-timeline-items'
import type { NativeChatBotAskedItem } from '../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import { NativeChatBotAnsweredAskRow } from './NativeChatBotAnsweredAskRow'
import { NativeChatBotNeedsYouCard } from './NativeChatBotNeedsYouCard'
import { useNativeChatAskAnswered, useNativeChatAskChecks } from './use-native-chat-ask-answered'

vi.mock('@/components/bots/bot-workspace', async (load) => ({
  ...(await load<object>()),
  useBotForWorkspace: (workspaceId: string | null) => (workspaceId === 'demo' ? bot : null)
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useBotLinkItemTarget.setState(useBotLinkItemTarget.getInitialState())
})

const ask = (questions: readonly string[]): BotItemEvent => ({
  id: 'e4',
  kind: 'commented',
  actor: { kind: 'bot', botId: bot.id, chatId: 'chat' },
  data: {
    text: questions.join('\n'),
    ask: { intent: 'decision', questions: questions.map((prompt) => ({ prompt, options: [] })) }
  },
  at: 1
})
const answer: BotItemEvent = {
  id: 'e5',
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text: 'CSV', answers: 'e4', questionLine: 0 },
  at: 2
}

/** What the chat's rows hear of an ask once its card has read the item. */
async function heard(
  uid: string,
  events: BotItemEvent[],
  status: 'working' | 'needs_you' = 'working'
): Promise<boolean | undefined> {
  const show = vi.spyOn(read, 'showBotItem').mockResolvedValue({
    item: makeTestBotItem(7, { uid, status, question: null }),
    events
  })
  const asked: NativeChatBotAskedItem = { uid, question: 'CSV or JSON?', questionId: 'e4' }
  const scope = { hostId: bot.hostId, botId: bot.id }
  const { result } = renderHook(() => useNativeChatAskAnswered(scope))
  expect(result.current?.(asked)).toBe(false)
  render(<NativeChatBotNeedsYouCard bot={bot} item={asked} />)
  await waitFor(() => expect(show).toHaveBeenCalled())
  await screen.findByRole('button', { name: status === 'working' ? 'View' : 'Review' })
  // Another ask of the same item is not that one.
  expect(result.current?.({ ...asked, questionId: 'e9' })).toBe(false)
  return result.current?.(asked)
}

it('tells its chat once every question has an answer, and not before', async () => {
  expect(await heard('answered', [ask(['CSV or JSON?']), answer])).toBe(true)
  cleanup()
  expect(await heard('half', [ask(['CSV or JSON?', 'Which file name?']), answer])).toBe(false)
  cleanup()
  // Answered, then asked again: the card shows the new question, so it stays a card.
  expect(await heard('again', [ask(['CSV or JSON?']), answer], 'needs_you')).toBe(false)
})

it("reads back to an ask older than the card's own events before it says anything", async () => {
  const item = makeTestBotItem(7, { uid: 'long-ago', status: 'working', question: null })
  const later: BotItemEvent = { ...ask([]), id: 'e90', data: { text: 'Exported 40 files.' } }
  const pages: string[] = []
  vi.spyOn(read, 'showBotItem').mockImplementation(async (_bot, _uid, page) => {
    pages.push('after' in page ? page.after : 'newest')
    return { item, events: 'after' in page ? [ask(['CSV or JSON?']), answer] : [later] }
  })
  const asked: NativeChatBotAskedItem = {
    uid: 'long-ago',
    question: 'CSV or JSON?',
    questionId: 'e4'
  }
  const { result } = renderHook(() =>
    useNativeChatAskAnswered({ hostId: bot.hostId, botId: bot.id })
  )
  render(<NativeChatBotNeedsYouCard bot={bot} item={asked} />)
  await waitFor(() => expect(result.current?.(asked)).toBe(true))
  expect(pages.at(-1)).toBe('e3')
})

it('has nothing to tell outside a bot chat', () => {
  const { result } = renderHook(() => useNativeChatAskAnswered(undefined))
  expect(result.current).toBeUndefined()
})

const OWNER = { sessionId: 'home', worktreeId: 'demo', target: { kind: 'local' } } as const
const ELSEWHERE = { ...OWNER, worktreeId: 'elsewhere' } as const
const line = (owner: typeof OWNER | typeof ELSEWHERE) => (
  <NativeChatVisualOwnerContext.Provider value={owner}>
    <NativeChatBotAnsweredAskRow asks={[{ uid: 'item-7', question: 'CSV or JSON?' }]} />
  </NativeChatVisualOwnerContext.Provider>
)

it('opens the item from its line, and marks the one a link revealed', () => {
  const opened = vi.spyOn(open, 'openBotItem').mockImplementation(() => {})
  targetBotSidebarTask('home', 'item-7')
  const { container } = render(line(OWNER))
  const row = container.querySelector('[data-native-chat-answered-ask="item-7"]')
  expect(row?.textContent).toBe('Answered CSV or JSON?')
  expect(row?.hasAttribute('data-revealed-bot-item')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Answered CSV or JSON?' }))
  expect(opened).toHaveBeenCalledWith(bot, 'item-7')
})

it('still says what was answered where the item cannot open', () => {
  render(line(ELSEWHERE))
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByText('Answered CSV or JSON?')).toBeTruthy()
})

describe('a chat whose notes say an ask moved on', () => {
  const PAGE = 2
  const TWO = ['CSV or JSON?', 'Which file name?']
  const askOf = (id: string, questions: readonly string[] = TWO): BotItemEvent => ({
    ...ask(questions),
    id
  })
  const byOwner = (
    id: string,
    kind: 'commented' | 'status',
    data: BotItemEvent['data']
  ): BotItemEvent => ({ id, kind, actor: { kind: 'owner' }, data, at: 2 })
  const needsYou = (id: string): BotItemEvent => ({
    ...askOf(id),
    kind: 'status',
    data: { from: 'working', to: 'needs_you' }
  })
  const movedOn = (id: string): BotItemEvent =>
    byOwner(id, 'status', { from: 'needs_you', to: 'working', cause: 'answer' })
  const reply = (id: string, askId: string, line: number, extra: BotItemEvent['data'] = {}) =>
    byOwner(id, 'commented', { text: 'CSV', answers: askId, questionLine: line, ...extra })
  const chatter = (from: number, count: number): BotItemEvent[] =>
    Array.from({ length: count }, (_, index) => ({
      ...askOf(`e${from + index}`),
      data: { text: `Progress ${index}.` }
    }))

  /** A host with these items, whose events it pages a few at a time. Returns every read made. Past
   *  `most` it answers none, so a chat that never stops reading fails its test instead of hanging it. */
  function host(items: Record<string, { item: BotItem; events: BotItemEvent[] }>, most = Infinity) {
    const reads: string[] = []
    vi.spyOn(read, 'showBotItem').mockImplementation(async (of, uid, page) => {
      const held = items[`${of.id}/${uid}`]
      if (!held || !('after' in page)) {
        throw new Error('No such item')
      }
      reads.push(`${of.id}/${uid}@${page.after}`)
      if (reads.length > most) {
        await new Promise(() => {})
      }
      const after = parseBotItemEventId(page.after)!
      const events = held.events.filter(({ id }) => parseBotItemEventId(id)! > after)
      const shown = events.slice(0, PAGE)
      return {
        item: held.item,
        events: shown,
        ...(events.length > PAGE ? { nextCursor: shown.at(-1)!.id } : {})
      }
    })
    return reads
  }

  /** The chat's note of these events as its host writes one. */
  const noteOf = (
    id: string,
    item: BotItem,
    events: readonly BotItemEvent[],
    botId: string = bot.id
  ): NativeChatMessage => {
    const entries = events.flatMap((event): BotItemNoteEntry[] => {
      const entry = botItemNoteEntry(event, item)
      if (!entry) {
        return []
      }
      const text = typeof event.data.text === 'string' ? event.data.text : ''
      return entry.event === 'commented' && event.data.ask !== undefined
        ? [{ ...entry, question: { id: event.id, text } }]
        : [entry]
    })
    return {
      id,
      role: 'system',
      source: 'transcript',
      timestamp: Number(events[0]!.id.slice(1)),
      blocks: [],
      botItemNote: {
        noteId: id,
        by: events[0]!.actor.kind === 'owner' ? 'owner' : 'bot',
        entries,
        ...(botId === bot.id ? {} : { owner: { botId, name: botId } })
      }
    }
  }

  const scope = { hostId: bot.hostId, botId: bot.id, views: [] }
  /** The chat's own path from its rows to what draws, and its timeline stops. */
  function useChat(messages: NativeChatMessage[]) {
    const askAnswered = useNativeChatAskAnswered(scope)
    const { slots, asks } = useMemo(
      () =>
        buildNativeChatTranscript({
          messages,
          turnKeys: messages.map(({ id }) => id),
          liveTurnKey: undefined,
          receipts: new Map(),
          turnStatuses: { active: null, completedByTurn: {} },
          turnDiffs: new Map(),
          expandedTurnKeys: new Set(),
          isWorking: false,
          lifecycleWorking: false,
          botAnswers: true,
          botChat: true,
          decisionScope: scope,
          askAnswered
        }),
      [messages, askAnswered]
    )
    useNativeChatAskChecks(asks, bot)
    const senders = { you: 'You', agent: 'Harbor', other: () => null, imageOnly: '', empty: '' }
    return {
      rows: slots.flatMap((slot) =>
        slot.kind !== 'message' || !slot.drawsMessage
          ? []
          : [
              `${slot.needsYou ? 'card' : slot.message.answeredAsks ? 'line' : 'row'}:${slot.message.id}`
            ]
      ),
      stops: nativeChatTimelineItems(slots, senders, { botChat: true, awaitingInput: false }).map(
        ({ id, decision }) => `${id}:${decision}`
      )
    }
  }
  const settle = async (): Promise<void> => {
    await act(async () => {
      for (let turn = 0; turn < 40; turn += 1) {
        await Promise.resolve()
      }
    })
  }

  it('keeps the card, and its open stop, when the owner sent it on with a question skipped', async () => {
    const item = makeTestBotItem(7, { uid: 'skip', status: 'working', question: null })
    const asked = [askOf('e4'), needsYou('e5')]
    const sent = [reply('e6', 'e4', 0, { skipped: ['Which file name?'] }), movedOn('e7')]
    const reads = host({ [`${bot.id}/skip`]: { item, events: [...asked, ...sent] } })
    const rows = [noteOf('a', item, asked), noteOf('sent', item, sent)]
    // The note keeps nothing of the skip: by its words the ask reads as answered.
    expect(JSON.stringify(rows[1])).not.toContain('skipped')
    const { result } = renderHook(() => useChat(rows))
    await settle()
    expect(reads).toEqual([`${bot.id}/skip@e3`, `${bot.id}/skip@e5`])
    expect(result.current).toEqual({ rows: ['card:a'], stops: ['a:open'] })
  })

  it('becomes a line once every question has its answer, on whatever page the answers are', async () => {
    const item = makeTestBotItem(7, { uid: 'pages', status: 'working', question: null })
    const asked = [askOf('e40'), needsYou('e41')]
    const answers = [
      reply('e42', 'e40', 1),
      ...chatter(43, 5),
      reply('e48', 'e40', 0),
      movedOn('e49')
    ]
    const events = [...chatter(1, 39), ...asked, ...answers, ...chatter(50, 7)]
    const reads = host({ [`${bot.id}/pages`]: { item, events } })
    const rows = [noteOf('a', item, asked), noteOf('sent', item, answers.slice(-2))]
    const { result } = renderHook(() => useChat(rows))
    expect(result.current).toEqual({ rows: ['card:a'], stops: ['a:open'] })
    await settle()
    // From the ask on, and no further than its last answer.
    expect(reads.map((each) => each.split('@')[1])).toEqual(['e39', 'e41', 'e43', 'e45', 'e47'])
    expect(result.current).toEqual({ rows: ['line:a'], stops: ['a:settled'] })
  })

  it('reads the item of the bot that owns it when two use the same id', async () => {
    const item = makeTestBotItem(7, { uid: 'shared', status: 'working', question: null })
    const asked = (id: number) => [askOf(`e${id}`, ['CSV or JSON?']), needsYou(`e${id + 1}`)]
    const mine = [...asked(4), reply('e6', 'e4', 0), movedOn('e7')]
    const theirs = [...asked(14), reply('e16', 'e14', 0, { skipped: ['x'] }), movedOn('e17')]
    vi.spyOn(catalog, 'readBots').mockReturnValue([bot, { ...bot, id: 'other' }])
    const reads = host({
      [`${bot.id}/shared`]: { item, events: mine },
      'other/shared': { item, events: theirs }
    })
    const rows = [
      noteOf('a', item, mine.slice(0, 2)),
      noteOf('b', item, theirs.slice(0, 2), 'other'),
      noteOf('sent-a', item, mine.slice(2)),
      noteOf('sent-b', item, theirs.slice(2), 'other')
    ]
    const { result } = renderHook(() => useChat(rows))
    await settle()
    expect(new Set(reads.map((each) => each.split('@')[0]))).toEqual(
      new Set([`${bot.id}/shared`, 'other/shared'])
    )
    expect(result.current.rows).toEqual(['line:a', 'card:b'])
  })

  it('keeps the card, and its open stop, when one of its questions cannot be read', async () => {
    const item = makeTestBotItem(7, { uid: 'unread', status: 'done', question: null })
    const unread: BotItemEvent = {
      ...askOf('e4'),
      data: {
        text: TWO.join('\n'),
        // The second question came without its options, so none of the ask reads.
        ask: {
          intent: 'decision',
          questions: [{ prompt: TWO[0], options: [] }, { prompt: TWO[1] }]
        }
      }
    }
    const asked = [unread, needsYou('e5')]
    const closed = [
      reply('e6', 'e4', 0),
      byOwner('e7', 'status', { from: 'needs_you', to: 'done' })
    ]
    const reads = host({ [`${bot.id}/unread`]: { item, events: [...asked, ...closed] } })
    const rows = [noteOf('a', item, asked), noteOf('sent', item, closed)]
    const { result } = renderHook(() => useChat(rows))
    await settle()
    expect(reads).toEqual([`${bot.id}/unread@e3`, `${bot.id}/unread@e5`])
    expect(result.current).toEqual({ rows: ['card:a'], stops: ['a:open'] })
  })

  /** A chat with one answered ask more than is remembered of chats no longer open. */
  function longHistory(prefix: string) {
    const uids = Array.from({ length: 1001 }, (_, index) => `${prefix}-${index}`)
    const items = uids.map((uid) => {
      const item = makeTestBotItem(7, { uid, status: 'working', question: null })
      const asked = askOf('e4', ['CSV or JSON?'])
      return { uid, item, asked, sent: [reply('e5', 'e4', 0), movedOn('e6')] }
    })
    const reads = host(
      Object.fromEntries(
        items.map(({ uid, item, asked, sent }) => [
          `${bot.id}/${uid}`,
          { item, events: [asked, ...sent] }
        ])
      ),
      uids.length + 20
    )
    const rows = [
      ...items.map(({ uid, item, asked }) => noteOf(uid, item, [asked])),
      ...items.map(({ uid, item, sent }) => noteOf(`${uid}-sent`, item, sent))
    ]
    return { uids, reads, rows }
  }

  it('reads each ask of a long history once, and keeps every line it drew', async () => {
    const { uids, reads, rows } = longHistory('long')
    const cards: number[] = []
    const { rerender } = renderHook(
      ({ messages }) => {
        cards.push(useChat(messages).rows.filter((row) => row.startsWith('card:')).length)
      },
      { initialProps: { messages: rows } }
    )
    expect(cards.at(-1)).toBe(uids.length)
    for (let turn = 0; turn < 100 && cards.at(-1) !== 0; turn += 1) {
      await settle()
    }
    expect(reads.length).toBe(uids.length)
    expect(cards.at(-1)).toBe(0)
    const settledAt = cards.length
    for (let turn = 0; turn < 5; turn += 1) {
      await settle()
    }
    rerender({ messages: [...rows] })
    await settle()
    // Newest first, each once: the answer to the last did not put the first back in question.
    expect(reads.length).toBe(uids.length)
    expect(reads).toEqual(uids.toReversed().map((uid) => `${bot.id}/${uid}@e3`))
    expect(cards.length).toBeGreaterThan(settledAt)
    expect(Math.max(...cards.slice(settledAt))).toBe(0)
  })

  it('reads a long history once beside another chat of the same window', async () => {
    const { uids, reads, rows } = longHistory('beside')
    const waiting = makeTestBotItem(7, { uid: 'open', status: 'needs_you', question: null })
    const open = [noteOf('open', waiting, [askOf('e4'), needsYou('e5')])]
    const cards: Record<'first' | 'second', number[]> = { first: [], second: [] }
    function Pane({ name, messages }: { name: keyof typeof cards; messages: NativeChatMessage[] }) {
      const drawn = useChat(messages).rows.filter((row) => row.startsWith('card:')).length
      useEffect(() => {
        cards[name].push(drawn)
      })
      return null
    }
    // Every answer redraws both, the short one first.
    render(
      <>
        <Pane name="first" messages={open} />
        <Pane name="second" messages={rows} />
      </>
    )
    expect(cards.second.at(-1)).toBe(uids.length)
    for (let turn = 0; turn < 100 && cards.second.at(-1) !== 0; turn += 1) {
      await settle()
    }
    const settledAt = cards.second.length
    for (let turn = 0; turn < 5; turn += 1) {
      await settle()
    }
    expect(reads.length).toBe(uids.length)
    expect(new Set(reads).size).toBe(uids.length)
    expect(cards.second.length).toBe(settledAt)
    expect(cards.second.at(-1)).toBe(0)
    expect(cards.first.at(-1)).toBe(1)
  })

  it('forgets the oldest answers of closed chats only, and never one a chat still holds', async () => {
    const askIn = (uid: string): NativeChatBotAskedItem => ({
      uid,
      question: 'CSV or JSON?',
      questionId: 'e4'
    })
    const kept = [askIn('kept')]
    const past = Array.from({ length: 1001 }, (_, index) => askIn(`past-${index}`))
    const next = [askIn('next')]
    const item = makeTestBotItem(7, { status: 'working', question: null })
    const reads = host(
      Object.fromEntries(
        [...kept, ...past, ...next].map(({ uid }) => [
          `${bot.id}/${uid}`,
          { item: { ...item, uid }, events: [askOf('e4', ['CSV or JSON?']), reply('e5', 'e4', 0)] }
        ])
      ),
      past.length + 20
    )
    const readsOf = (uid: string): number =>
      reads.filter((each) => each === `${bot.id}/${uid}@e3`).length
    const open = async (loaded: readonly NativeChatBotAskedItem[]) => {
      const chat = renderHook(
        ({ items }) => {
          const askAnswered = useNativeChatAskAnswered(scope)
          const asks = useMemo(
            () => ({
              loaded: items,
              unverified: items
                .filter((each) => !askAnswered?.(each))
                .map(({ uid }) => ({ uid, questionId: 'e4', since: 'moved' }))
            }),
            [items, askAnswered]
          )
          useNativeChatAskChecks(asks, bot)
          return asks.unverified.length
        },
        { initialProps: { items: loaded } }
      )
      for (let turn = 0; turn < 100 && chat.result.current > 0; turn += 1) {
        await settle()
      }
      expect(chat.result.current).toBe(0)
      return chat
    }
    const held = await open(kept)
    const long = await open(past)
    expect(reads.length).toBe(past.length + 1)
    long.unmount()
    await open(next)
    // The oldest answer of all belongs to a chat still open.
    held.rerender({ items: [...kept] })
    await settle()
    expect(held.result.current).toBe(0)
    expect(readsOf('kept')).toBe(1)
    await open(past)
    expect(readsOf('past-0')).toBe(2)
    expect(reads.length).toBe(past.length + 3)
  })

  it('keeps the card when its item cannot be read, and reads again when there is news', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const item = makeTestBotItem(7, { uid: 'away', status: 'working', question: null })
    const asked = [askOf('e4', ['CSV or JSON?']), needsYou('e5')]
    const sent = [reply('e6', 'e4', 0), movedOn('e7')]
    host({})
    const first = [noteOf('a', item, asked), noteOf('sent', item, sent)]
    const { result, rerender } = renderHook(({ rows }) => useChat(rows), {
      initialProps: { rows: first }
    })
    await settle()
    expect(result.current.rows).toEqual(['card:a'])
    host({ [`${bot.id}/away`]: { item, events: [...asked, ...sent] } })
    rerender({ rows: [...first] })
    await settle()
    expect(result.current.rows).toEqual(['line:a'])
  })
})
