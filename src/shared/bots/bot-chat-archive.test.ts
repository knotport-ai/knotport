import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'
import {
  botChatArchivedAt,
  botChatAutoArchiveCandidates,
  isBotChatInactiveForHistory,
  readBotChatArchives,
  withBotChatArchives,
  type BotChatArchives,
  type BotChatAutoArchiveInput
} from './bot-chat-archive'
import {
  BOT_CHAT_AUTO_ARCHIVE_BATCH,
  BOT_CHAT_INACTIVE_HISTORY_MS,
  botChatAutoArchiveIdleMs,
  normalizeBotChatAutoArchiveDays
} from './bot-chat-auto-archive-days'
import { botSidebarListedChats, groupBotWorkspacesByChat } from './bot-sidebar-chat-groups'

const DAY = 24 * 60 * 60 * 1000
const NOW = 400 * DAY
const IDLE = botChatAutoArchiveIdleMs(7)
const STALE = NOW - 10 * DAY
const RECENT = NOW - 2 * DAY

function chat(chatId: string, extra: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: STALE,
    unread: false,
    closed: false,
    tab: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...extra
  }
}

const runningWorker: BotChatTreeWorker = {
  key: 'w1',
  title: 'Build',
  state: 'running',
  startedAt: STALE
}

const NONE: BotChatArchives = { archived: {}, restored: {} }

function picks(chats: BotChatTreeChat[], extra: Partial<BotChatAutoArchiveInput> = {}): string[] {
  return botChatAutoArchiveCandidates({
    chats,
    archives: NONE,
    pins: new Set(),
    openSessionIds: new Set(),
    heldSessionIds: new Set(),
    now: NOW,
    idleMs: IDLE,
    ...extra
  }).map((pick) => pick.chatId)
}

describe('automatic archive eligibility', () => {
  it('archives only an ordinary side chat idle past the threshold, oldest first', () => {
    expect(
      picks([
        chat('recent', { lastActiveAt: RECENT }),
        chat('stale', { lastActiveAt: STALE }),
        chat('older', { lastActiveAt: STALE - DAY }),
        chat('just-inside', { lastActiveAt: NOW - IDLE + 1 }),
        chat('just-past', { lastActiveAt: NOW - IDLE })
      ])
    ).toEqual(['older', 'stale', 'just-past'])
  })

  it('carries the activity it saw so the host can refuse a chat that changed since', () => {
    const [pick] = botChatAutoArchiveCandidates({
      chats: [chat('stale')],
      archives: NONE,
      pins: new Set(),
      openSessionIds: new Set(),
      heldSessionIds: new Set(),
      now: NOW,
      idleMs: IDLE
    })
    expect(pick).toEqual({ chatId: 'stale', activeAt: STALE })
  })

  it('never archives Home, a former Home, an ended chat, a run, a room, a thread or another person’s Home', () => {
    expect(
      picks([
        chat('home', { origin: 'home' }),
        chat('former-home', { formerHomeAt: STALE }),
        chat('ended', { closed: true }),
        chat('slack-thread', { origin: 'slack' }),
        chat('automation', { origin: 'automation' }),
        chat('run', { run: { automationId: 'a', runId: 'r' } }),
        chat('teammate-home', { homeOf: 'Ana' }),
        chat('negotiation', { negotiation: { kind: 'person', name: 'Ana' } })
      ])
    ).toEqual([])
  })

  it('protects pinned, open, unread, new, live, working and waiting chats', () => {
    const protectedChats = [
      chat('pinned'),
      chat('pinned-successor', { liveSessionId: 'pinned-next' }),
      chat('host-tab', { tab: true }),
      chat('unknown-tab', { tab: undefined }),
      chat('local-tab'),
      chat('local-successor-tab', { liveSessionId: 'successor' }),
      chat('unread', { unread: true }),
      chat('unseen', { unseen: true }),
      chat('replying', { live: 'replying' }),
      chat('needs-you', { live: 'needs-you' }),
      chat('running-total', { runningTotal: 1 }),
      chat('running-row', { running: [runningWorker], runningTotal: 0 }),
      chat('needs-you-item', {
        tasks: [
          {
            uid: 'i1',
            number: 1,
            title: 'Decide',
            state: { kind: 'needs-you', questions: 1 },
            workerKeys: []
          }
        ]
      }),
      chat('waiting-item', {
        tasks: [
          {
            uid: 'i2',
            number: 2,
            title: 'Wait',
            state: { kind: 'waiting', on: null },
            workerKeys: []
          }
        ]
      }),
      chat('request', {
        requests: [
          {
            messageId: 'm1',
            from: { kind: 'bot', botId: 'other', name: 'Other bot' },
            purpose: 'question',
            subject: 'Can you check?'
          }
        ]
      }),
      chat('listening')
    ]
    expect(
      picks(protectedChats, {
        pins: new Set(['pinned', 'pinned-next']),
        openSessionIds: new Set(['local-tab', 'successor']),
        heldSessionIds: new Set(['listening'])
      })
    ).toEqual([])
  })

  it('leaves a restored chat in the sidebar for a full idle period after the restore', () => {
    const archives: BotChatArchives = {
      archived: {},
      restored: { 'restored-recently': RECENT, 'restored-long-ago': STALE }
    }
    expect(picks([chat('restored-recently'), chat('restored-long-ago')], { archives })).toEqual([
      'restored-long-ago'
    ])
  })

  it('skips a chat already archived and re-archives one that came back and went quiet again', () => {
    const archives: BotChatArchives = {
      archived: {
        'still-archived': { at: NOW - DAY, activeAt: STALE, by: 'auto' },
        'came-back': { at: STALE - 30 * DAY, activeAt: STALE - 40 * DAY, by: 'auto' }
      },
      restored: {}
    }
    expect(picks([chat('still-archived'), chat('came-back')], { archives })).toEqual(['came-back'])
  })

  it('archives a batch at a time and nothing below the shortest idle period or when Off', () => {
    const many = Array.from({ length: BOT_CHAT_AUTO_ARCHIVE_BATCH + 5 }, (_, index) =>
      chat(`c${index}`, { lastActiveAt: STALE - index })
    )
    expect(picks(many)).toHaveLength(BOT_CHAT_AUTO_ARCHIVE_BATCH)
    expect(picks(many)[0]).toBe(`c${BOT_CHAT_AUTO_ARCHIVE_BATCH + 4}`)
    expect(picks(many, { idleMs: 60_000 })).toEqual([])
    expect(picks(many, { idleMs: botChatAutoArchiveIdleMs(0) })).toEqual([])
    expect(picks([chat('undated', { lastActiveAt: 0 })])).toEqual([])
  })

  it('normalizes the setting to the offered choices, 3 days by default', () => {
    expect(normalizeBotChatAutoArchiveDays(undefined)).toBe(3)
    expect(normalizeBotChatAutoArchiveDays(0)).toBe(0)
    expect(normalizeBotChatAutoArchiveDays(30)).toBe(30)
    expect(normalizeBotChatAutoArchiveDays(5)).toBe(3)
    expect(normalizeBotChatAutoArchiveDays('14')).toBe(3)
  })
})

describe('automation run filtering and 72h inactive history partitioning', () => {
  it('excludes idle/completed/unread automation runs from active sidebar while keeping running, needs-you, and pinned ones', () => {
    const chats = [
      chat('home', { origin: 'home', lastActiveAt: NOW }),
      chat('auto-idle', { origin: 'automation', lastActiveAt: NOW - DAY, tab: false }),
      chat('auto-unread', {
        origin: 'automation',
        lastActiveAt: NOW - DAY,
        tab: undefined,
        unread: true
      }),
      chat('auto-terminal-idle', {
        origin: 'automation',
        lastActiveAt: NOW - DAY,
        run: { automationId: 'a1', runId: 'r1' }
      }),
      chat('auto-running', { origin: 'automation', lastActiveAt: NOW, live: 'replying' }),
      chat('auto-needs-you', { origin: 'automation', lastActiveAt: NOW, live: 'needs-you' }),
      chat('auto-pinned', { origin: 'automation', lastActiveAt: STALE })
    ]
    expect(
      botSidebarListedChats(chats, new Set(['auto-pinned'])).map((entry) => entry.chatId)
    ).toEqual(['home', 'auto-running', 'auto-needs-you', 'auto-pinned'])
  })

  it('moves unpinned idle chats inactive >= 72h out of active sidebar into History while keeping protected chats', () => {
    const justPast3d = NOW - BOT_CHAT_INACTIVE_HISTORY_MS
    const justUnder3d = NOW - BOT_CHAT_INACTIVE_HISTORY_MS + 1_000
    const chats = [
      chat('home', { origin: 'home', lastActiveAt: STALE }),
      chat('recent', { lastActiveAt: justUnder3d }),
      chat('inactive-3d', { lastActiveAt: justPast3d, tab: true }),
      chat('inactive-4d', { lastActiveAt: NOW - 4 * DAY, tab: false }),
      chat('pinned-old', { lastActiveAt: STALE }),
      chat('running-old', { lastActiveAt: STALE, live: 'replying' }),
      chat('needs-you-old', { lastActiveAt: STALE, live: 'needs-you' }),
      chat('opened-from-history', { lastActiveAt: STALE }),
      chat('front-active', { lastActiveAt: STALE }),
      chat('restored-old', { lastActiveAt: STALE }),
      chat('auto-old', { origin: 'automation', lastActiveAt: STALE })
    ]
    const pins = new Set(['pinned-old'])
    const inactive = {
      now: NOW,
      openedAt: new Map([['opened-from-history', NOW - 60_000]]),
      restored: { 'restored-old': NOW - DAY },
      activeSessionIds: new Set(['front-active'])
    }
    expect(
      botSidebarListedChats(chats, pins, false, 'desktop', inactive).map((entry) => entry.chatId)
    ).toEqual([
      'home',
      'recent',
      'pinned-old',
      'running-old',
      'needs-you-old',
      'opened-from-history',
      'front-active',
      'restored-old'
    ])
    expect(
      chats
        .filter((entry) => isBotChatInactiveForHistory(entry, pins.has(entry.chatId), inactive))
        .map((entry) => entry.chatId)
    ).toEqual(['inactive-3d', 'inactive-4d'])
  })
})

describe('archived state', () => {
  const archive = { at: NOW - DAY, activeAt: STALE, by: 'auto' as const }

  it('hides an archived chat until new activity, an unread reply, a pin or work brings it back', () => {
    expect(botChatArchivedAt(chat('a'), archive, false)).toBe(NOW - DAY)
    expect(botChatArchivedAt(chat('a', { lastActiveAt: STALE + 1 }), archive, false)).toBe(
      undefined
    )
    expect(botChatArchivedAt(chat('a', { unread: true }), archive, false)).toBe(undefined)
    expect(botChatArchivedAt(chat('a', { live: 'replying' }), archive, false)).toBe(undefined)
    expect(botChatArchivedAt(chat('a', { runningTotal: 1 }), archive, false)).toBe(undefined)
    expect(botChatArchivedAt(chat('a'), archive, true)).toBe(undefined)
    expect(botChatArchivedAt(chat('a', { closed: true }), archive, false)).toBe(undefined)
    expect(botChatArchivedAt(chat('a'), undefined, false)).toBe(undefined)
  })

  it('marks archived chats and keeps every unchanged chat object', () => {
    const quiet = chat('quiet')
    const archived = chat('archived')
    const chats = [quiet, archived]
    const archives: BotChatArchives = { archived: { archived: archive }, restored: {} }
    const marked = withBotChatArchives(chats, archives, new Set())
    expect(marked[0]).toBe(quiet)
    expect(marked[1]).toEqual({ ...archived, archivedAt: NOW - DAY })
    expect(withBotChatArchives(marked, archives, new Set())).toBe(marked)
    // A pin brings it back: the mark clears.
    expect(withBotChatArchives(marked, archives, new Set(['archived']))[1]).toEqual(archived)
    expect(withBotChatArchives(chats, NONE, new Set())).toBe(chats)
  })

  it('takes archived chats and their workspaces out of the sidebar, Home kept', () => {
    const chats = [
      chat('home', { origin: 'home' }),
      chat('recent', { lastActiveAt: RECENT }),
      chat('archived', { archivedAt: NOW - DAY })
    ]
    expect(botSidebarListedChats(chats).map((entry) => entry.chatId)).toEqual(['home', 'recent'])
    const groups = groupBotWorkspacesByChat(chats, [{ id: 'w-archived' }, { id: 'w-recent' }], {
      'w-archived': 'archived',
      'w-recent': 'recent'
    })
    expect(groups.map((group) => [group.chat.chatId, group.workspaces.map((w) => w.id)])).toEqual([
      ['home', []],
      ['recent', ['w-recent']]
    ])
  })

  it('reads a host’s archive, dropping malformed entries, and none from an older host', () => {
    expect(readBotChatArchives({ groups: [] })).toBeNull()
    expect(readBotChatArchives(null)).toBeNull()
    expect(
      readBotChatArchives({
        archived: {
          good: { at: 2, activeAt: 1, by: 'auto' },
          badBy: { at: 2, activeAt: 1, by: 'agent' },
          badTime: { at: 'x', activeAt: 1, by: 'manual' },
          notObject: 3
        },
        restored: { a: 5, b: -1, c: 'x' }
      })
    ).toEqual({ archived: { good: { at: 2, activeAt: 1, by: 'auto' } }, restored: { a: 5 } })
  })
})
