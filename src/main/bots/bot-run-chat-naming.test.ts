import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  createRestTestRig,
  type RestTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import {
  HOST_TEST_LOCATION,
  HOST_TEST_NOW
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { createStructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createStructuredChatNamingHandler } from '../native-chat/structured-chat-naming'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { OWNER_ACTS_FOR } from '../../shared/bots/bot-acts-for'
import { botTurns, runtimeBotAutomationSessions } from './bot-automation-sessions'
import { startBotSession } from './bot-chat-session'
import { BOT_METHODS } from '../runtime/rpc/methods/bots'
import { eraseRpcMethods } from '../runtime/rpc/core'
import { BotSessionStart } from '../../shared/rpc-contract/bots-params'
import { dreamSessionPrefix, lookAroundSessionPrefix } from '../../shared/bots/bot-internal-session'
import { SUPERAGENT_DEFAULT_ID } from '../../shared/bots/default-bots'
import { runQuadrantTurn } from './quadrant-run'
import { UnsettledBotSessions } from './bot-unsettled-sessions'
import type { BotRunSend, BotTurnEnd } from './bot-run-turn-watch'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { readScheduleSource } from '../runtime/orchestration/db/schedule-source'
import { ScheduleScanner } from '../runtime/orchestration/scheduler/scan/scanner'
import { AgentSessionTabTable } from '../runtime/agent-session/records/agent-session-tab-table'

let rig: RestTestRig | undefined

// A bot's start mints its operation id on the clock the rig's host admits it by.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: HOST_TEST_NOW })
})

afterEach(async () => {
  vi.useRealTimers()
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  rig = undefined
})

const bot = makeTestBot({ agent: 'codex' })

/** The real chat host and automatic naming; the model call, the agent and the workspace lookup are stood in. */
async function bots() {
  const generated: string[] = []
  const naming = createStructuredChatNamingHandler({
    getStore: () => rig?.store ?? null,
    getSettings: () => ({}),
    readFirstPrompt: (id, startedAt) => rig!.host.namingPrompt(id, startedAt),
    readJournalFirstPrompt: (id) => rig!.host.namingPrompt(id),
    workerTaskTitle: () => null,
    generate: async (record) => {
      generated.push(record.sessionId)
      return { name: 'Generated title' }
    },
    onNamed: () => {},
    logger: createStructuredAgentSessionLogger()
  })
  const running = await createRestTestRig({
    onSessionStatusChanged: naming,
    conversationNaming: naming
  })
  rig = running
  setStructuredAgentSessionHost(running.host)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a bot conversation's start reads only these
  const runtime = {
    bots: { assertEnabled: () => {}, list: () => [{ ...bot, launch: { model: 'gpt-5.6-sol' } }] },
    publishStructuredAgentSessionTab: async () => {},
    teammateChatList: () => false,
    ensureStructuredAgentSessionHost: async () => {},
    requireStore: () => ({ getSettings: () => ({}) }),
    getOrchestrationDb: () => ({ recordBotConversationActsFor: () => {} }),
    resolveStructuredAgentSessionCreateIntent: async ({
      envelope
    }: {
      envelope: { sessionId: string }
    }) => ({
      envelope,
      location: HOST_TEST_LOCATION,
      provider: 'codex',
      agent: 'codex',
      accountHome: { variable: 'CODEX_HOME', path: '/home/dev/.codex' },
      runtimeKind: 'native'
    })
  } as unknown as KnotportRuntimeService
  return { generated, running, runtime }
}

async function expectPrivateOpening(
  running: RestTestRig,
  { sessionId, clientMessageId }: BotRunSend,
  home: string
) {
  const journal = await running.host.journalReads(sessionId)
  await vi.waitFor(
    async () =>
      expect(await journal.submission(clientMessageId)).toMatchObject({
        dispatchState: 'accepted'
      }),
    { timeout: 5000 }
  )
  expect(sessionId).not.toBe(home)
  expect(running.store.isSessionInBackground(sessionId)).toBe(true)
  expect(running.store.listVisibleSessionIds()).toEqual([home])
  expect(running.sink.publish.mock.calls.every(([summary]) => summary.sessionId === home)).toBe(
    true
  )
  await expect(running.host.revealSession(sessionId)).rejects.toThrow(
    'agent_session_identity_required'
  )
  const events: RestTestRig['statusEvents'] = []
  const dispose = running.host.subscribeStatus({
    id: 'visibility-check',
    emit: (event) => events.push(event)
  })
  dispose()
  for (const event of events) {
    if (event.type === 'snapshot') {
      expect(event.sessions.every((row) => row.sessionId === home)).toBe(true)
      expect(event.conversationNames?.some((name) => name.sessionId === sessionId)).not.toBe(true)
    }
  }
}

it('starts fresh owner chats on the configured Bot launch without reusing an empty chat', async () => {
  const { runtime, running } = await bots()
  const start = eraseRpcMethods(BOT_METHODS).find((method) => method.name === 'bots.session.start')!
  const params = BotSessionStart.parse({ botId: bot.id, fresh: true })
  const sessions = new Set<string>()
  for (let index = 0; index < 2; index++) {
    const result = await start.handler(params, { runtime, caller: { kind: 'desktop' } })
    if (!result || typeof result !== 'object' || !('sessionId' in result)) {
      throw new Error('No session returned')
    }
    const sessionId = String(result.sessionId)
    sessions.add(sessionId)
    expect(running.store.getRecord(sessionId)).toMatchObject({
      provider: 'codex',
      options: { model: 'gpt-5.6-sol' }
    })
  }
  expect(sessions.size).toBe(2)
})

it('spends no title call on a run that is given its name, and still names a chat that is not', async () => {
  const { generated, running, runtime } = await bots()
  const run = await runtimeBotAutomationSessions(runtime).startConversation(bot, {
    text: 'Look around: find what is waiting on your owner',
    title: 'Look around',
    actsFor: { actsFor: [...OWNER_ACTS_FOR] }
  })
  const chat = await startBotSession(runtime, bot, {
    background: true,
    message: { text: 'Plan the release', clientMessageId: randomUUID() }
  })

  await vi.waitFor(() =>
    expect(running.store.getRecord(chat)?.conversationName).toBe('Generated title')
  )
  // Naming is decided on a chat's first working status, so the run had its chance.
  await vi.waitFor(() =>
    expect(running.statusEvents).toContainEqual({
      type: 'status',
      session: expect.objectContaining({ sessionId: run.sessionId, status: 'working' })
    })
  )
  expect(generated).toEqual([chat])
  expect(running.store.getRecord(run.sessionId)).toMatchObject({
    conversationName: 'Look around',
    conversationNameSource: 'user'
  })
})

it('saves a schedule while the planner is private and Superagent Home stays idle', async () => {
  const { generated, running, runtime } = await bots()
  const superagent = makeTestBot({
    ...bot,
    name: 'Superagent',
    defaultPresetId: SUPERAGENT_DEFAULT_ID
  })
  const actsFor = { actsFor: [...OWNER_ACTS_FOR] }
  superagent.chatSessionId = await startBotSession(runtime, superagent, { actsFor })
  const home = superagent.chatSessionId
  const homeBefore = running.store.getRecord(home)
  const homeJournal = await running.host.journalReads(home)
  const cursor = await homeJournal.cursor()
  const active = Promise.withResolvers<BotRunSend>()
  const reply = Promise.withResolvers<BotTurnEnd>()
  const db = new OrchestrationDb(':memory:')
  try {
    const run = db.createRun({
      objective: 'Ship reports',
      coordinatorHandle: 'owner',
      coordinatorPaneKey: null
    })
    const task = db.createTask({ runId: run.id, spec: 'Review the schedule' })
    const sessions = runtimeBotAutomationSessions(runtime, { explicitAgent: true })
    new ScheduleScanner(
      db,
      async (text, signal) => {
        const answer = await runQuadrantTurn(
          {
            sessions,
            watchTurns: async () => ({
              next: (send) => {
                active.resolve(send)
                return reply.promise
              },
              dispose: () => {}
            }),
            power: {
              settled: () => true,
              checkFullWake: async () => true,
              epoch: () => 0,
              suspends: () => 0,
              holdAwake: () => () => {},
              wallNow: Date.now,
              awakeNow: Date.now
            },
            unsettled: new UnsettledBotSessions(),
            stopTurn: botTurns.stop,
            turnRunning: botTurns.running,
            mayStart: () => true,
            quotaAvailable: async () => true
          },
          superagent,
          text,
          signal
        )
        return answer.deferred ? null : { model: 'codex/test', raw: answer.raw }
      },
      5
    )

    const send = await active.promise
    const { sessionId } = send
    await expectPrivateOpening(running, send, home)
    expect(botTurns.running(home)).toBe(false)
    reply.resolve({
      outcome: 'success',
      message: JSON.stringify([
        {
          index: 0,
          quadrant: 3,
          x: 0.7,
          y: 0.2,
          minutes: 12,
          tier: 'L1',
          after: [],
          conflicts: [],
          modules: [],
          rationale: 'Quick review.'
        }
      ])
    })
    await vi.waitFor(() =>
      expect(readScheduleSource(db).scans.get(`task:${task.id}`)?.placement).toMatchObject({
        tier: 'L1',
        preference: { preferredLane: 3 }
      })
    )
    expect(superagent.chatSessionId).toBe(home)
    expect(running.store.getRecord(home)).toEqual(homeBefore)
    expect(await homeJournal.cursor()).toEqual(cursor)
    expect(
      running.statusEvents.some(
        (event) =>
          event.type === 'status' &&
          (event.session.sessionId === sessionId || event.session.status === 'working')
      )
    ).toBe(false)
    expect(generated).toEqual([])
  } finally {
    db.close()
    reply.resolve({ outcome: 'failure', message: '' })
  }
})

it.each([lookAroundSessionPrefix, dreamSessionPrefix])(
  'keeps %s prompts and status out of the bot chat surface',
  async (prefix) => {
    const { running, runtime } = await bots()
    const home = await startBotSession(runtime, bot, { actsFor: { actsFor: [...OWNER_ACTS_FOR] } })
    const journal = await running.host.journalReads(home)
    const before = await journal.cursor()
    const sessionId = prefix + randomUUID()
    const send = await runtimeBotAutomationSessions(runtime, {
      explicitAgent: true
    }).startConversation(bot, {
      text: 'Internal work',
      title: 'Background work',
      sessionId,
      actsFor: { actsFor: [...OWNER_ACTS_FOR] }
    })
    await expectPrivateOpening(running, send, home)
    expect(await journal.cursor()).toEqual(before)
  }
)

it('discards legacy planner tabs from the restored index and rejects attempts to show them again', () => {
  const sessionId = 'quadrant-scan-legacy'
  const table = new AgentSessionTabTable([
    ['leaked-tab', sessionId],
    ['home-tab', 'real-home']
  ])
  table.show(sessionId, 'different-tab')
  expect(table.entries()).toEqual([['home-tab', 'real-home']])
  expect(table.isInBackground(sessionId)).toBe(false)
})
