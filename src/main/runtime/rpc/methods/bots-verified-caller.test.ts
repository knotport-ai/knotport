// Who an agent's read or proposal counts as, through the host's real socket admission and dispatcher: its
// signed token decides, and a request that says otherwise is refused before it reads or keeps anything.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { bot, superagent } from '../../../bots/goals/goal-rollup-journey.test-fixture'
import { on, openJourney, type Journey } from '../../../bots/goals/goal-journey.test-fixture'
import { beginRun } from '../../../bots/bot-look-around-state'
import { BOT_TOKEN_ENDED } from '../../../bots/bot-of-caller'
import {
  issueSessionCapabilityToken,
  type SessionCapabilityTokenPayload
} from '../../../security/session-capability-token'
import { clearSessionTaint, markSessionTainted } from '../../../security/taint-policy'
import type { RpcResponse } from '../core'
import type { RpcDispatchStreamingOptions } from '../dispatch/dispatcher-stream-options'
import { RpcDispatcher } from '../dispatcher'
import { KnotportRuntimeRpcServer } from '../server/runtime-rpc'
import { BOT_CHATS_METHODS } from './bots-chats'
import { BOT_GOAL_METHODS } from './bots-goals'
import { BOT_ITEMS_METHODS } from './bots-items'
import { BOT_LOOK_AROUND_METHODS } from './bots-look-around'
import { LOOK_READS_OWN } from './bots-look-reads'
import { CALLER_MISMATCH } from './bots-verified-caller'

const methods = [
  ...BOT_ITEMS_METHODS,
  ...BOT_CHATS_METHODS,
  ...BOT_GOAL_METHODS,
  ...BOT_LOOK_AROUND_METHODS
]
const SUGGESTION = { title: 'Tidy the guide', why: 'It names an old menu.', ask: 'Tidy the guide' }
const FINDING = { source: 'git', key: 'guide-menu', summary: 'The guide names an old menu.' }

let journey: Journey
let server: KnotportRuntimeRpcServer

beforeEach(() => {
  journey = openJourney([bot('docs'), bot('api'), superagent()])
  Object.assign(journey.runtime, {
    getRuntimeId: () => 'fixture-runtime',
    configureNotificationDismissalStore: () => {},
    onBotsWritten: () => {}
  })
  for (const { id } of journey.runtime.bots.list()) {
    journey.runtime.lookAround.update(id, (state) => ({
      state: beginRun(state, `look-${id}`, on(0, 10)),
      result: null
    }))
    journey.items.add(
      {
        ownerBotId: id,
        chatId: `home-${id}`,
        source: { kind: 'home', title: null },
        title: `Work of ${id}`,
        status: 'working',
        links: []
      },
      { kind: 'bot', botId: id, chatId: `home-${id}` }
    )
  }
  server = new KnotportRuntimeRpcServer({
    runtime: journey.runtime,
    methods,
    userDataPath: journey.root
  })
})
afterEach(() => {
  clearSessionTaint('look-docs')
  journey.close()
})

type Params = Record<string, unknown>
type Signed = Partial<Pick<SessionCapabilityTokenPayload, 'actsFor' | 'tainted'>>

/** One request over the agents' socket, signed for a bot's session. */
async function asAgent(
  signed: Signed & { botId: string; sessionId: string },
  method: string,
  params: Params,
  evidence?: Params
): Promise<RpcResponse> {
  const { token } = issueSessionCapabilityToken({
    principalKind: 'bot',
    actsFor: 'owner',
    ...signed
  })
  const request = { id: 'r1', authToken: token, method, params }
  return server['handleMessage'](
    JSON.stringify({ ...request, orchestrationCompatibilityEvidence: evidence }),
    undefined,
    'agent-broker'
  )
}

/** One request with what the transport proved of it, handed straight to the dispatcher. */
const dispatched = (method: string, params: Params, options: RpcDispatchStreamingOptions) =>
  new RpcDispatcher({ runtime: journey.runtime, methods }).dispatch(
    { id: 'r1', authToken: 'unused', method, params },
    options
  )

const docs = { botId: 'docs', sessionId: 'look-docs' }
const chief = { botId: 'chief', sessionId: 'look-chief' }
const refusal = (message: string, code = 'forbidden') => ({ ok: false, error: { code, message } })
const suggestions = (botId: string) => journey.runtime.lookAround.get(botId).suggestions
const nothingKept = () => {
  expect(['docs', 'api', 'chief'].flatMap(suggestions)).toEqual([])
  expect(['docs', 'api', 'chief'].flatMap((id) => journey.goals.listFindings(id, {}))).toEqual([])
}

/** Every way to read or propose, each as `callerSessionId` would have it. */
const ASKS: [string, (callerSessionId: string) => Params][] = [
  ['bots.items.list', (callerSessionId) => ({ callerSessionId, botId: 'api' })],
  ['bots.chats', (callerSessionId) => ({ callerSessionId, botId: 'api' })],
  ['bots.goals.list', (callerSessionId) => ({ callerSessionId })],
  ['bots.proposals.list', (callerSessionId) => ({ callerSessionId })],
  ['bots.findings.record', (callerSessionId) => ({ callerSessionId, ...FINDING })],
  [
    'bots.proposals.draft',
    (callerSessionId) => ({
      callerSessionId,
      goalId: 'g1',
      actionKind: 'suggest',
      evidence: ['f1'],
      ...SUGGESTION,
      assign: 'api'
    })
  ],
  ['bots.suggest', (callerSessionId) => ({ callerSessionId, ...SUGGESTION, assign: 'api' })],
  ['bots.lookAround.set', (callerSessionId) => ({ callerSessionId, on: false })]
]

describe('an agent’s request', () => {
  it.each(ASKS)('%s is refused when its channel proves no agent', async (method, params) => {
    for (const options of [
      { agentBrokerChannel: true },
      {
        caller: {
          kind: 'agent-session' as const,
          principalKind: 'bot' as const,
          actsFor: 'owner' as const,
          tainted: false,
          ...chief
        }
      }
    ]) {
      expect(await dispatched(method, params('look-chief'), options)).toMatchObject({
        ok: false,
        error: { code: 'forbidden', message: expect.stringContaining('UNAUTHORIZED_AGENT_CALLER') }
      })
    }
    nothingKept()
  })

  it.each(ASKS)('%s is refused when it names another bot’s chat', async (method, params) => {
    expect(await asAgent(docs, method, params('look-chief'))).toMatchObject(
      refusal(CALLER_MISMATCH)
    )
    nothingKept()
  })

  it.each(ASKS)('%s is refused when its environment is another chat’s', async (method, params) => {
    const answer = await asAgent(docs, method, params('look-docs'), {
      agentSessionId: 'look-chief'
    })
    expect(answer).toMatchObject({ ok: false })
    nothingKept()
  })

  it.each(ASKS)(
    '%s is refused when its token signs for a bot of another chat',
    async (m, params) => {
      const signed = { botId: 'chief', sessionId: 'look-docs' }
      expect(await asAgent(signed, m, params('look-docs'))).toMatchObject(refusal(CALLER_MISMATCH))
      nothingKept()
    }
  )

  it.each(ASKS)('%s is refused once its bot is gone', async (method, params) => {
    const signed = { botId: 'gone', sessionId: 'look-docs' }
    expect(await asAgent(signed, method, params('look-docs'))).toMatchObject(
      refusal(BOT_TOKEN_ENDED)
    )
  })

  it.each(ASKS)(
    '%s is refused for anyone besides the owner, the Superagent’s too',
    async (method, params) => {
      for (const signed of [{ actsFor: 'non_owner' as const }, { tainted: true }]) {
        expect(await asAgent({ ...chief, ...signed }, method, params('look-chief'))).toMatchObject({
          ok: false,
          error: { code: 'invalid_argument' }
        })
      }
      nothingKept()
    }
  )

  it.each(ASKS.slice(2))(
    '%s is refused once something from outside reached its chat',
    async (method, params) => {
      markSessionTainted('look-docs', 'untrusted_webhook')
      for (const answer of [
        await asAgent(docs, method, params('look-docs')),
        await dispatched(method, params('look-docs'), { caller: { kind: 'local-cli' } })
      ]) {
        expect(answer).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
      }
      nothingKept()
    }
  )

  it('counts as its token’s bot and chat, named or not', async () => {
    for (const named of [{ callerSessionId: 'look-docs' }, {}]) {
      expect(await asAgent(docs, 'bots.items.list', { ...named, botId: 'docs' })).toMatchObject({
        ok: true,
        result: { items: [{ title: 'Work of docs' }] }
      })
      expect(await asAgent(docs, 'bots.items.list', { ...named, botId: 'api' })).toMatchObject(
        refusal(LOOK_READS_OWN, 'invalid_argument')
      )
    }
    expect(
      await asAgent(docs, 'bots.goals.list', { callerSessionId: 'look-docs', botId: 'api' })
    ).toMatchObject({ ok: false })
  })

  it('reads and assigns across bots only for the coordinator its token names', async () => {
    const asked = { callerSessionId: 'look-chief', botId: 'api' }
    expect(await asAgent(chief, 'bots.items.list', asked)).toMatchObject({
      ok: true,
      result: { items: [{ title: 'Work of api' }] }
    })
    const assigned = { ...SUGGESTION, assign: 'api' }
    expect(
      await asAgent(chief, 'bots.suggest', { callerSessionId: 'look-chief', ...assigned })
    ).toMatchObject({ ok: true })
    expect(suggestions('chief')).toMatchObject([{ title: SUGGESTION.title }])
    expect(
      await asAgent(docs, 'bots.suggest', { callerSessionId: 'look-docs', ...assigned })
    ).toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(suggestions('docs')).toEqual([])
  })

  it('has no chat of its own once its run ended, so it proposes nothing', async () => {
    const signed = { botId: 'docs', sessionId: 'worker-of-docs' }
    for (const params of [{ callerSessionId: 'worker-of-docs' }, { botId: 'api' }]) {
      expect(await asAgent(signed, 'bots.goals.list', params)).toMatchObject({ ok: false })
    }
    expect(
      await asAgent(signed, 'bots.suggest', { callerSessionId: 'worker-of-docs', ...SUGGESTION })
    ).toMatchObject({ ok: false })
  })
})

describe('the owner’s own requests', () => {
  it('stay theirs, from their terminal and their window', async () => {
    for (const caller of [{ kind: 'local-cli' as const }, { kind: 'desktop' as const }]) {
      expect(await dispatched('bots.items.list', { botId: 'api' }, { caller })).toMatchObject({
        ok: true
      })
      expect(await dispatched('bots.goals.list', { botId: 'api' }, { caller })).toMatchObject({
        ok: true
      })
    }
  })
})
