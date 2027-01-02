import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BotTurnFailureError } from '../../shared/bots/bot-turn-failure'
import { BotIdSchema, ConversationIdSchema } from '../../shared/conversations/chat-view'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  botOwnerNoticeHandlers,
  privateModeOwnerNoticeHandlers,
  sharedConversationWords,
  turnFailureOwnerNotice,
  writeBotOwnerNotice
} from './bot-owner-failover-notice'
import { AccountIdSchema } from '../../shared/conversations/people'
import { makeTestBot } from './bot.test-fixture'
import {
  conversationNameForOwner,
  UNKNOWN_PERSON_NAME
} from './shared-groups/conversation-participants'
import {
  BotReplyWithheldError,
  type ReplyWithheldReason
} from './shared-groups/shared-group-bot-reply-publication'

const home = vi.hoisted(() => {
  const written: { sessionId: string; id: string; text: string; tone: string }[] = []
  return { written, exists: true }
})
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: { store: { getRecord: (id: string) => (home.exists ? { sessionId: id } : null) } }
  })
}))
vi.mock('../providers/failover/session-failover-actions', () => ({
  writeFailoverNote: async (
    _host: unknown,
    sessionId: string,
    id: string,
    text: string,
    tone: string
  ) => {
    home.written.push({ sessionId, id, text, tone })
  }
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the notice writer only installs the host, and the host lookup is mocked.
const runtime = {
  ensureStructuredAgentSessionHost: async () => undefined
} as unknown as KnotportRuntimeService
const BOT_ID = BotIdSchema.parse('bot_1')
const bot = makeTestBot({ id: BOT_ID, chatSessionId: 'home-1' })
const PEER_ID = AccountIdSchema.parse('acct_bob')
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499')
const switched = {
  botId: BOT_ID,
  fromAgent: 'claude' as const,
  toAgent: 'codex' as const,
  cause: 'quota' as const,
  notice: 'Switched to Codex (Claude reached its usage limit)'
}

beforeEach(() => {
  home.written.length = 0
  home.exists = true
})

describe('owner notices', () => {
  it('writes both shared-conversation notices into the Home chat, and nothing once the runner moved on', async () => {
    const onError = vi.fn()
    const current = botOwnerNoticeHandlers({
      getRuntime: () => runtime,
      listBots: () => [bot],
      isCurrent: () => true,
      onError
    })
    // Gating is synchronous, so a notice these drop can never appear later.
    botOwnerNoticeHandlers({
      getRuntime: () => null,
      listBots: () => [bot],
      isCurrent: () => true,
      onError
    }).onProviderSwitched?.({ ...switched, conversationId: CONV_ID, conversationKind: 'group' })
    botOwnerNoticeHandlers({
      getRuntime: () => runtime,
      listBots: () => [],
      isCurrent: () => true,
      onError
    }).onProviderSwitched?.({ ...switched, conversationId: CONV_ID, conversationKind: 'group' })
    botOwnerNoticeHandlers({
      getRuntime: () => runtime,
      listBots: () => [bot],
      isCurrent: () => false,
      onError
    }).onProviderSwitched?.({ ...switched, conversationId: CONV_ID, conversationKind: 'group' })

    current.onProviderSwitched?.({
      ...switched,
      conversationId: CONV_ID,
      conversationKind: 'group',
      conversationTitle: 'Design'
    })
    current.onTurnFailed?.({
      botId: BOT_ID,
      conversationId: CONV_ID,
      conversationKind: 'direct',
      conversationTitle: 'Bob',
      error: new BotTurnFailureError({ kind: 'notSignedIn' })
    })
    await vi.waitFor(() => expect(home.written).toHaveLength(2))
    expect(home.written).toEqual([
      {
        sessionId: 'home-1',
        id: expect.stringMatching(
          /^shared-provider-failover:\d+:0193a600-1122-7000-8abc-001122334499:codex$/
        ),
        text: 'Switched to Codex (Claude reached its usage limit) in the group chat "Design".',
        tone: 'notice'
      },
      {
        sessionId: 'home-1',
        id: expect.stringMatching(/^shared-turn-failed:\d+:0193a600-1122-7000-8abc-001122334499$/),
        text: 'Could not reply in the direct message with Bob: the model provider needs to be signed in again. The requester saw only that no reply came.',
        tone: 'warning'
      }
    ])
    expect(onError).not.toHaveBeenCalled()
  })

  it('tells the owner about a Private Mode switch or failure without naming the peer', async () => {
    const handlers = privateModeOwnerNoticeHandlers({
      getRuntime: () => runtime,
      listBots: () => [bot],
      isCurrent: () => true,
      onError: () => {}
    })
    handlers.onProviderSwitched(switched)
    handlers.onTurnFailed({ botId: 'bot_1', error: new Error('fetch failed') })
    handlers.onTurnFailed({ botId: 'bot_1', error: new Error('something else entirely') })
    await vi.waitFor(() => expect(home.written).toHaveLength(3))
    expect(home.written.map((note) => note.text)).toEqual([
      'Switched to Codex (Claude reached its usage limit) in a Private Mode chat.',
      'Could not reply in a Private Mode chat: the model provider was unavailable. The requester saw only that no reply came.',
      'Could not reply in a Private Mode chat. The requester saw only that no reply came.'
    ])
    expect(home.written.map((note) => note.tone)).toEqual(['notice', 'warning', 'warning'])
  })

  it('writes nothing for a bot without a Home chat, or whose Home chat this host does not hold', async () => {
    const note = { id: 'n1', text: 'Switched', tone: 'notice' as const }
    expect(await writeBotOwnerNotice(runtime, { chatSessionId: null }, note)).toBe(false)
    home.exists = false
    expect(await writeBotOwnerNotice(runtime, bot, note)).toBe(false)
    home.exists = true
    expect(await writeBotOwnerNotice(runtime, bot, note)).toBe(true)
    expect(home.written).toEqual([{ sessionId: 'home-1', ...note }])
  })

  it('names the conversation only when it can be shown, and the cause only when one is known', () => {
    expect(sharedConversationWords('direct', 'Bob')).toBe('the direct message with Bob')
    expect(sharedConversationWords('direct', 'Direct message')).toBe('a direct message')
    expect(sharedConversationWords('direct', undefined)).toBe('a direct message')
    expect(sharedConversationWords('group', 'Design')).toBe('the group chat "Design"')
    expect(sharedConversationWords('group', '  ')).toBe('a group chat')
    expect(sharedConversationWords(undefined, 'Design')).toBe('a shared conversation')
    expect(
      turnFailureOwnerNotice({
        botId: BOT_ID,
        conversationId: CONV_ID,
        conversationKind: 'group',
        conversationTitle: 'Design',
        error: new Error('Cannot read properties of undefined')
      })
    ).toBe('Could not reply in the group chat "Design". The requester saw only that no reply came.')
  })

  it('calls a direct message by who is in it, when that name is known', () => {
    const peer = { kind: 'person' as const, id: PEER_ID, role: 'other_person' as const }
    const named = (name: string, kind: 'direct' | 'group' = 'direct') =>
      conversationNameForOwner({
        kind,
        title: kind === 'direct' ? 'Direct message' : 'Design',
        scopeId: PEER_ID,
        participants: [{ ...peer, name }]
      })
    expect(named('Bob')).toBe('Bob')
    expect(named(UNKNOWN_PERSON_NAME)).toBe('Direct message')
    expect(named('Bob', 'group')).toBe('Design')
  })

  it.each<[ReplyWithheldReason, string]>([
    ['profile_changed', 'what your profile shares with the other person changed'],
    ['profile_unverified', 'Knotport could not check what your profile shares']
  ])('says a finished reply was held back, and how to ask for it again: %s', (reason, why) => {
    const text = turnFailureOwnerNotice({
      botId: BOT_ID,
      conversationId: CONV_ID,
      conversationKind: 'direct',
      conversationTitle: 'Bob',
      error: new BotReplyWithheldError(reason)
    })
    expect(text).toContain('finished its reply in the direct message with Bob, but it was not sent')
    expect(text).toContain(why)
    expect(text).toContain('mention the bot there again and ask only for the reply')
    expect(text).not.toContain('only that no reply came')
  })
})
