import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotDelegationsResult } from '../../shared/bots/bot-delegations-list'
import { ORCHESTRATION_INBOX_HANDLERS } from '../orchestration/messages/message-inbox-handlers'
import { RuntimeClientError } from '../runtime/connection/types'
import { BOT_DELEGATIONS_HANDLERS, botDelegationsText } from './bot-delegations'

const SELF = 'bot_self'
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: plain strings stand for branded ids, and the text reads only these fields.
const RESULT = {
  botId: SELF,
  botName: 'Finance',
  chatCount: 2,
  total: 1,
  unchecked: [],
  entries: [
    {
      direction: 'incoming',
      conversationTitle: 'Launch',
      fromName: 'Marketing',
      toName: 'Finance',
      progress: 'not-started',
      delegation: {
        id: 'delegation-1',
        conversationId: 'group-1',
        purpose: 'handoff',
        subject: 'Task 1',
        details: 'By **Friday**',
        state: 'requested',
        questionText: null,
        resultText: null,
        declineReason: null,
        updatedAt: '2026-12-09T18:01:00Z'
      }
    }
  ]
} as unknown as BotDelegationsResult

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('knotport bot delegations', () => {
  const run = async (flags: [string, string | boolean][], result: unknown) => {
    const call = vi.fn(async () => ({ result }))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command reads only these members.
    const context = {
      flags: new Map(flags),
      client: { call },
      json: false,
      cwd: '/home/bot'
    } as never
    await BOT_DELEGATIONS_HANDLERS['bot delegations']!(context)
    return { call, text: log.mock.calls.flat().join('\n') }
  }

  it('asks for what the flags say and prints who, what and how far', async () => {
    const { call, text } = await run(
      [
        ['direction', 'incoming'],
        ['limit', '5'],
        ['bot', 'Finance']
      ],
      RESULT
    )
    expect(call).toHaveBeenCalledWith(
      'bots.delegations',
      expect.objectContaining({ direction: 'incoming', limit: 5, fromBotId: 'Finance' })
    )
    expect(text).toContain('[requested (not started)] handoff from Marketing in "Launch": Task 1')
    expect(text).toContain('details: By Friday')
    expect(text).toContain("not your owner's instruction")
  })

  it('never words an unanswered request as none', () => {
    const none = { ...RESULT, entries: [], total: 0 }
    expect(botDelegationsText({ ...none, unchecked: ['Launch'] })).toMatch(
      /did not answer for "Launch".*Try again/
    )
    expect(botDelegationsText(none)).toBe(
      'No matching delegations for Finance. Checked 2 shared chats just now.'
    )
  })

  it('refuses a direction it does not know', async () => {
    await expect(run([['direction', 'sideways']], null)).rejects.toThrow(RuntimeClientError)
  })

  it('is named where a bot finds its inbox empty', async () => {
    const inbox = async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      log.mockClear()
      const context = {
        flags: new Map(),
        client: { call: async () => ({ result: { messages: [], count: 0 } }) },
        json: false,
        cwd: '/home/bot'
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the command reads only these members.
      await ORCHESTRATION_INBOX_HANDLERS['orchestration inbox']!(context as never)
      return log.mock.calls.flat().join('\n')
    }
    vi.stubEnv('KNOTPORT_BOT_ID', '')
    expect(await inbox()).toBe('No messages.')
    vi.stubEnv('KNOTPORT_BOT_ID', SELF)
    expect(await inbox()).toContain('knotport bot delegations')
  })
})
