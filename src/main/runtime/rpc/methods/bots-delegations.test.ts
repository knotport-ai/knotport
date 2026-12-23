import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotDelegationsResult } from '../../../../shared/bots/bot-delegations-list'
import type { ActiveAgentRunView } from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import * as botSessionTabs from '../../../bots/bot-session-tabs'
import type { ChatService } from '../../../people/chat/chat-service'
import {
  installActiveChatService,
  installActivePeopleService
} from '../../../people/chat/chat-service-slot'
import { BOT_DELEGATIONS_METHOD } from './bots-delegations'
import type { RpcContext } from '../core'

const GROUP = '0193a600-1122-7000-8abc-001122334455'
const DIRECT = '0193a600-1122-7000-8abc-001122334466'
const ELSEWHERE = '0193a600-1122-7000-8abc-001122334477'
const ME = 'acct_11111111111111111111111111111111'
const SAM = 'acct_22222222222222222222222222222222'
const SESSION = 'bot-home-1'
const SELF = 'bot_self'
const PEER = 'bot_peer'

const id = (index: number): string => `0193a700-1111-7000-8000-00000000000${index}`
const delegation = (index: number, overrides: object = {}): DelegationView =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: plain strings stand for branded ids.
  ({
    id: id(index),
    conversationId: GROUP,
    fromKind: 'bot',
    fromAccountId: SAM,
    fromBotId: PEER,
    toKind: 'bot',
    toAccountId: ME,
    toBotId: SELF,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: `Task ${index}`,
    details: '',
    state: 'requested',
    questionText: null,
    resultText: null,
    declineReason: null,
    updatedAt: `2026-12-09T18:0${index}:00Z`,
    ...overrides
  }) as unknown as DelegationView

function setUp({
  lists = {},
  behind = [],
  runs = [],
  signedIn = true
}: {
  lists?: Record<string, DelegationView[]>
  /** Chats the service does not answer for. */
  behind?: string[]
  runs?: Partial<ActiveAgentRunView>[]
  signedIn?: boolean
} = {}) {
  const self = makeTestBot({ id: SELF, name: 'Finance' })
  vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, session) =>
    session === SESSION ? self : null
  )
  const member = (botId: string, displayName: string) => ({ botId, displayName })
  const listNow = vi.fn(async ({ conversationId }: { conversationId: string }) => ({
    ok: true,
    value: {
      delegations: lists[conversationId] ?? [],
      upToDate: !behind.includes(conversationId)
    }
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these members.
  installActiveChatService({
    delegations: { listNow },
    agentRuns: { snapshotActiveRunsForSession: () => ({ [GROUP]: runs }) },
    snapshotAsync: async () =>
      signedIn
        ? {
            status: 'ready',
            accountId: ME,
            conversationsByPeer: {
              [SAM]: { id: DIRECT, peerAccountId: SAM, botMembers: [member(SELF, 'Finance')] }
            },
            groups: [
              {
                id: GROUP,
                title: 'Launch',
                members: [{ accountId: SAM, displayName: 'Sam' }],
                botMembers: [member(SELF, 'Finance'), member(PEER, 'Marketing')]
              },
              {
                id: ELSEWHERE,
                title: 'Others',
                members: [],
                botMembers: [member(PEER, 'Marketing')]
              }
            ]
          }
        : { status: 'off' }
  } as unknown as ChatService)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these members.
  const context = {
    runtime: {
      bots: { assertEnabled: () => {}, list: () => [self] },
      getSessionConfinementPolicy: (session: string) =>
        session === 'confined' ? { confined: true } : null
    }
  } as unknown as RpcContext
  return {
    listNow,
    read: (params: object = {}): Promise<BotDelegationsResult> =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method declares this result.
      BOT_DELEGATIONS_METHOD.handler(
        { callerSessionId: SESSION, ...params },
        context
      ) as Promise<BotDelegationsResult>
  }
}
const idsOf = ({ entries }: BotDelegationsResult) => entries.map((entry) => entry.delegation.id)

afterEach(() => {
  vi.restoreAllMocks()
  installActiveChatService(null)
  installActivePeopleService(null)
})

describe('bots.delegations', () => {
  const sent = delegation(1, {
    fromAccountId: ME,
    fromBotId: SELF,
    toAccountId: SAM,
    toBotId: PEER
  })
  const done = delegation(3, { state: 'done', resultText: 'Sent.' })
  const lists = { [GROUP]: [done, delegation(2), sent, delegation(4, { toBotId: 'bot_other' })] }

  it('lists what was sent to the bot and what it sent, open first, from its own chats only', async () => {
    const { read, listNow } = setUp({ lists })
    const all = await read()
    expect(idsOf(all)).toEqual([id(2), id(1), id(3)])
    expect(
      all.entries.map(({ direction, fromName, toName }) => [direction, fromName, toName])
    ).toEqual([
      ['incoming', 'Marketing', 'Finance'],
      ['outgoing', 'Finance', 'Marketing'],
      ['incoming', 'Marketing', 'Finance']
    ])
    expect(listNow.mock.calls.map(([{ conversationId }]) => conversationId).toSorted()).toEqual(
      [DIRECT, GROUP].toSorted()
    )
  })

  it('narrows by direction, state, chat and count', async () => {
    const { read } = setUp({ lists })
    expect(idsOf(await read({ direction: 'incoming' }))).toEqual([id(2), id(3)])
    expect(idsOf(await read({ direction: 'outgoing' }))).toEqual([id(1)])
    expect(idsOf(await read({ state: 'settled' }))).toEqual([id(3)])
    expect(idsOf(await read({ conversationId: DIRECT }))).toEqual([])
    expect(await read({ limit: 1 })).toMatchObject({ total: 3, entries: [{}] })
    await expect(read({ conversationId: ELSEWHERE })).rejects.toThrow('not in that conversation')
  })

  it('tells work not begun from work waiting for approval', async () => {
    const step = 'Waiting for owner approval'
    const { read } = setUp({
      lists: { [GROUP]: [delegation(1), delegation(2)] },
      runs: [{ delegationId: id(2), state: 'working', stepLabel: step }]
    })
    const { entries } = await read()
    expect(entries.map(({ progress }) => progress)).toEqual([
      'waiting-for-owner-approval',
      'not-started'
    ])
  })

  it('never reads an unanswered request as none', async () => {
    const { read } = setUp({ behind: [GROUP] })
    const result = await read()
    expect(result.unchecked).toEqual(['Launch'])
    await expect(setUp({ signedIn: false }).read()).rejects.toThrow('does not mean there are none')
  })

  it('refuses a chat held to someone else whose policy lets it reach no peer', async () => {
    const { read, listNow } = setUp({ lists })
    for (const callerSessionId of ['confined', `${SESSION}-confined-abc`]) {
      await expect(read({ callerSessionId })).rejects.toThrow('This chat cannot read')
    }
    expect(listNow).not.toHaveBeenCalled()
  })
})
