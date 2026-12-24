import { expect, it } from 'vitest'
import {
  withReadReply,
  withReplyHistory,
  type AgentSessionLastTurn
} from '../agent-session/lifecycle/records/agent-session-last-turn'
import type { AgentTurnInitiator } from '../agent-session/requests/agent-turn-initiator'
import { botChatsUnreadMark, withBotChatUnreadMarks } from '../bots/bot-chat-unread-marks'
import type { BotChatTreeChat } from '../bots/bot-chat-tree'
import { botChatUnreadFields } from '../bots/bot-unread-replies'
import { unreadMessageLabel } from '../notifications/unread-messages'
import contract from './unread-contract.json'
import { hostBadgeCount, sumUnread, UNREAD_NOTHING, unreadRowMark } from './unread-contract'

type BotEvent =
  | {
      type: 'turn'
      initiator: AgentTurnInitiator | null
      openWork: boolean
      replied: boolean
      personJoined?: boolean
    }
  | { type: 'read'; turn: number }

/** What the bot's host keeps after these turns and reads. */
function lastTurnAfter(events: readonly BotEvent[]): AgentSessionLastTurn | undefined {
  let last: AgentSessionLastTurn | undefined
  let turns = 0
  for (const event of events) {
    if (event.type === 'read') {
      last = last && withReadReply(last, `turn-${event.turn}`)
      continue
    }
    const index = turns++
    last = withReplyHistory(
      last,
      { state: 'settled', at: 100 + index, ...(event.replied ? { replyId: `turn-${index}` } : {}) },
      {
        initiator: event.personJoined ? 'person' : (event.initiator ?? 'person'),
        openWork: event.openWork
      }
    )
  }
  return last
}

function chatOf(chatId: string, last: AgentSessionLastTurn | undefined): BotChatTreeChat {
  const chat: BotChatTreeChat = {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: last?.at ?? 0,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...(last
      ? {
          replyHistory: {
            paneKey: chatId,
            turns: last.replies ?? [],
            sequence: last.replySequence ?? 0,
            baseline: last.replyBaseline ?? 0,
            seenThrough: last.replySeenThrough ?? 0,
            quiet: last.quietReplies ?? [],
            quietSeenAt: last.quietSeenAt
          }
        }
      : {})
  }
  return { ...chat, ...botChatUnreadFields(chat) }
}

it.each(contract.botCases)('counts a bot chat: $name', ({ input, expected }) => {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fixture's events are of this shape; JSON widens their literals.
  const chat = chatOf('chat', lastTurnAfter(input.events as BotEvent[]))
  const shown = input.listed && input.online
  const marked = shown ? withBotChatUnreadMarks([chat], { muted: input.muted }) : []
  expect(botChatsUnreadMark(marked)).toEqual(expected)
})

it.each(contract.labelCases)('writes $count as "$label"', ({ count, label }) => {
  expect(unreadMessageLabel(count)).toBe(label)
})

it.each(contract.appBadgeCases)('adds up the app badge: $name', (example) => {
  const hosts = example.hosts.filter((host) => host.online).map(hostBadgeCount)
  const conversations = example.conversations.map((count) => ({ count }))
  expect(sumUnread(conversations) + hosts.reduce((sum, count) => sum + count, 0)).toBe(
    example.expected
  )
})

it.each(contract.randomLists.map((list, index) => ({ index, ...list })))(
  'keeps the total equal to its rows in random list $index',
  ({ rows, expected }) => {
    const marks = rows.map((row) =>
      unreadRowMark({ ...row, listed: row.listed && (row.kind !== 'bot' || row.online) })
    )
    expect(marks.map((mark) => mark.count)).toEqual(expected.rows)
    expect(marks.map((mark) => mark.dot)).toEqual(expected.dots)
    expect(sumUnread(marks)).toBe(expected.total)
  }
)

/** A small seeded generator, so a failure names the run that caused it. */
function randomOf(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

it('conserves the count through 300 random histories of turns, reads and mutes', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const random = randomOf(seed)
    const muted = random() < 0.2
    let expected = 0
    const chats = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, index) => {
      const events: BotEvent[] = []
      let turns = 0
      // The same rules, told a second way: counted turns since the furthest read.
      let owed = false
      let readThrough = -1
      const counted: number[] = []
      for (let step = Math.floor(random() * 14); step > 0; step--) {
        if (turns > 0 && random() < 0.25) {
          const turn = Math.floor(random() * turns)
          const read = events.filter((event) => event.type === 'turn')[turn]
          events.push({ type: 'read', turn })
          if (read?.replied) {
            readThrough = Math.max(readThrough, turn)
          }
          continue
        }
        const initiator = (['person', 'agent', 'automation', null] as const)[
          Math.floor(random() * 4)
        ]!
        const openWork = random() < 0.4
        const replied = random() < 0.85
        events.push({ type: 'turn', initiator, openWork, replied })
        const person = initiator === 'person' || initiator === null
        const report = initiator === 'agent' && owed && !openWork
        if (replied && (person || report)) {
          counted.push(turns)
        }
        owed = person ? openWork : owed && !(report && replied)
        turns++
      }
      expected += counted.filter((turn) => turn > readThrough).length
      return chatOf(`chat-${index}`, lastTurnAfter(events))
    })
    const rows = withBotChatUnreadMarks(chats, { muted })
    const heading = botChatsUnreadMark(rows)
    expect(heading.count, `seed ${seed}`).toBe(muted ? 0 : expected)
    expect(heading.count).toBe(sumUnread(rows.map((row) => botChatsUnreadMark([row]))))
    // A number or a dot, never both, and nothing lost silently to a mute.
    expect(rows.every((row) => !(row.unreadReplies && row.quietActivity))).toBe(true)
    expect(heading.dot).toBe(heading.count === 0 && rows.some((row) => row.quietActivity))
    if (muted && expected > 0) {
      expect(heading.dot, `seed ${seed}`).toBe(true)
    }
  }
})

it('marks nothing for a row its list leaves out', () => {
  expect(unreadRowMark({ unread: 4, quiet: true, listed: false })).toEqual(UNREAD_NOTHING)
})
