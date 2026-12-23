import { afterEach, describe, expect, it, vi } from 'vitest'
import { hardenForThisTest } from '../../../security/nightly-hardening.test-fixture'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import * as botSessionTabs from '../../../bots/bot-session-tabs'
import type { BotAgent } from '../../../../shared/bot-types'
import type { ChatService } from '../../../people/chat/chat-service'
import { installActiveChatService } from '../../../people/chat/chat-service-slot'
import type { RpcContext } from '../core'
import { DISCUSSION_ERROR_CODES } from '../../../../shared/conversations/discussion'
import { BotDiscussParams } from '../../../../shared/rpc-contract/bots-delegate-params'
import { BOT_DISCUSS_METHOD, discussionRefusalText } from './bots-discuss'

const CONVERSATION = '0193a600-1122-7000-8abc-001122334455'
const SESSION = 'bot-group-member-1'
const INPUT = {
  callerSessionId: SESSION,
  conversationId: CONVERSATION,
  toBotId: 'bot_peer',
  topic: 'Export format',
  brief: 'We can wait two weeks',
  maxTurns: 8
}
const DELEGATION = {
  id: '0193a700-1111-7000-8000-000000000001',
  fromAccountId: 'acct_11111111111111111111111111111111',
  toBotId: 'bot_peer',
  subject: 'Export format',
  discussion: { maxTurns: 8 }
}

function setUp(answer: unknown, agent: BotAgent = 'claude') {
  const bot = makeTestBot({ id: 'bot_self', agent })
  vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, id) =>
    id === SESSION ? bot : null
  )
  const create = vi.fn(async (_input: object) => answer)
  const discussionLedgerAdd = vi.fn()
  const store = vi.fn((_scope: object) => ({ discussionLedgerAdd }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these members.
  installActiveChatService({
    delegations: { create },
    snapshot: () => ({ status: 'off' })
  } as unknown as ChatService)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these members.
  const context = {
    runtime: {
      bots: { assertEnabled: () => {}, list: () => [bot] },
      botItems: { people: { store } },
      getSessionConfinementPolicy: (id: string) => (id === 'confined' ? { confined: true } : null)
    }
  } as unknown as RpcContext
  return {
    create,
    discussionLedgerAdd,
    store,
    discuss: (input: object = {}) => BOT_DISCUSS_METHOD.handler({ ...INPUT, ...input }, context)
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  installActiveChatService(null)
})

describe('bots.discuss', () => {
  it('opens a discussion, and keeps the brief on this computer as the consent record', async () => {
    const run = setUp({ ok: true, value: { delegation: DELEGATION } })
    expect(await run.discuss()).toEqual({ delegation: DELEGATION })
    expect(run.create).toHaveBeenCalledWith({
      conversationId: CONVERSATION,
      from: { kind: 'bot', bot_id: 'bot_self' },
      to: { kind: 'bot', bot_id: 'bot_peer' },
      purpose: 'question',
      subject: 'Export format',
      details: '',
      discussion: { topic: 'Export format', max_turns: 8 }
    })
    expect(JSON.stringify(run.create.mock.calls)).not.toContain('two weeks')
    expect(run.store).toHaveBeenCalledWith({
      accountId: DELEGATION.fromAccountId,
      conversationId: CONVERSATION
    })
    expect(run.discussionLedgerAdd).toHaveBeenCalledWith(
      { delegationId: DELEGATION.id, botId: 'bot_self' },
      { kind: 'consent', brief: 'We can wait two weeks' }
    )
  })

  it('refuses a chat whose policy lets it reach no peer, so an envoy can never open one', async () => {
    const run = setUp({})
    for (const callerSessionId of ['confined', `${SESSION}-confined-abcdef012345`]) {
      await expect(run.discuss({ callerSessionId })).rejects.toThrow('This chat cannot open')
    }
    await expect(run.discuss({ toBotId: 'bot_self' })).rejects.toThrow('discuss with itself')
    expect(run.create).not.toHaveBeenCalled()
  })

  it('opens one for a bot on any agent in a regular build', async () => {
    for (const agent of ['antigravity', 'openai-dots', 'gemini'] as const) {
      const run = setUp({ ok: true, value: { delegation: DELEGATION } }, agent)
      await run.discuss()
      expect(run.create).toHaveBeenCalledTimes(1)
    }
  })

  it('refuses a bot whose agent can not be kept off the web where tools are cut off', async () => {
    hardenForThisTest()
    for (const agent of ['antigravity', 'openai-dots'] as const) {
      const run = setUp({}, agent)
      await expect(run.discuss()).rejects.toThrow("can't be kept off the web")
      expect(run.create).not.toHaveBeenCalled()
    }
  })

  it('says why the server refused, in words for the owner', async () => {
    const run = setUp({
      ok: false,
      error: { kind: 'refused', reason: 'x', discussionCode: 'DISCUSSION_PEER_UNSUPPORTED' }
    })
    await expect(run.discuss()).rejects.toThrow(
      "That Bot can't take part in discussions yet. Its owner needs to update Knotport on the computer that hosts it."
    )
    expect(run.discussionLedgerAdd).not.toHaveBeenCalled()
    for (const code of DISCUSSION_ERROR_CODES) {
      expect(discussionRefusalText(code, 'Peer')).toMatch(/^[A-Z].*\.$/)
    }
  })

  it('says so when an older server sent it as a single question', async () => {
    const run = setUp({ ok: true, value: { delegation: { ...DELEGATION, discussion: undefined } } })
    await expect(run.discuss()).rejects.toThrow("doesn't support discussions yet")
  })

  it('bounds the topic and the turns', () => {
    expect(BotDiscussParams.safeParse(INPUT).success).toBe(true)
    expect(BotDiscussParams.safeParse({ ...INPUT, topic: 'x'.repeat(241) }).success).toBe(false)
    expect(BotDiscussParams.safeParse({ ...INPUT, maxTurns: 1 }).success).toBe(false)
    expect(BotDiscussParams.safeParse({ ...INPUT, maxTurns: 21 }).success).toBe(false)
  })
})
