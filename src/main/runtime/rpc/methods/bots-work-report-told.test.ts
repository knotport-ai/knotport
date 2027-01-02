// A bot names the workers' reports its reply tells. Only the chat whose worker it was may: not another bot,
// nor another chat of the same one.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { isKnotportSessionId } from '../../../../shared/agent-session/identity/knotport-session-address'
import { BotReportTold } from '../../../../shared/rpc-contract/bots-work-params'
import { makeTestBot } from '../../../bots/bot.test-fixture'
import * as botRunningTurn from '../../../bots/bot-running-turn'
import * as botSessionTabs from '../../../bots/bot-session-tabs'
import type * as Lineage from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { ownerReportTellingsSince } from '../../orchestration/db/bot-requests/owner-worker-reports'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type { RpcContext } from '../core'
import { BOT_WORK_METHODS } from './bots-work'

const HOME = '7d3c1e52-9a4b-4f0e-8c21-5b6a7f8e9d01'
const HOME_CLEARED = '7d3c1e52-9a4b-4f0e-8c21-5b6a7f8e9d02'
const SIDE = '8e4d2f63-0b5c-4a1f-9d32-6c7b8a9f0e12'
const RIVAL = '9f5e3a74-1c6d-4b2a-8e43-7d8c9b0a1f23'
const NO_BOT = 'a06f4b85-2d7e-4c3b-9f54-8e9dac1b2a34'

vi.mock(
  '../../orchestration/addressing/session-lineage/structured-session-lineage',
  async (actual) => ({
    ...(await actual<typeof Lineage>()),
    readAgentSessionRecordStore: () => ({
      latestClearedFrom: (id: string) => (id === HOME_CLEARED ? HOME : null)
    })
  })
)

const scout = makeTestBot({ id: 'scout', name: 'Scout' })
const rival = makeTestBot({ id: 'rival', name: 'Rival' })
const botOf: Record<string, typeof scout> = {
  [HOME]: scout,
  [HOME_CLEARED]: scout,
  [SIDE]: scout,
  [RIVAL]: rival
}

let db: OrchestrationDb
beforeEach(() => {
  db = new OrchestrationDb(':memory:')
  vi.spyOn(botRunningTurn, 'runningTurnItemId').mockImplementation((id) =>
    id === SIDE ? null : `turn of ${id}`
  )
  vi.spyOn(botSessionTabs, 'botOfSession').mockImplementation((_bots, id) => botOf[id] ?? null)
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
})

function reportTo(chat: string): string {
  if (!isKnotportSessionId(chat)) {
    throw new Error('fixture needs a Knotport session id')
  }
  const runId = db.createRun({
    objective: 'Checks',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorKnotportSessionId: chat
  }).id
  const { id: dispatchId } = db.createStartingWorkerDispatch({
    creator: { kind: 'session', knotportSessionId: chat },
    maxDepth: Number.MAX_SAFE_INTEGER,
    taskSpec: 'Check',
    taskTitle: 'Check',
    taskRunId: runId,
    startOptions: {}
  }).dispatch
  return db.insertMessage({
    from: `dispatch:${dispatchId}`,
    to: `run:${runId}`,
    subject: 'Checked',
    type: 'worker_done',
    payload: JSON.stringify({ dispatchId, outcome: 'succeeded' }),
    runId,
    senderDispatchId: dispatchId
  }).id
}

async function tell(
  messageIds: string[],
  callerSessionId: string,
  over: Partial<RpcContext> = {}
): Promise<unknown> {
  const method = BOT_WORK_METHODS.find(({ name }) => name === 'bots.work.reportTold')!
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these runtime members.
  const context = {
    runtime: {
      bots: { enabled: () => true, assertEnabled: () => {}, list: () => [scout, rival] },
      lookAround: { botOfLook: () => null },
      getOrchestrationDb: () => db
    },
    ...over
  } as unknown as RpcContext
  return method.handler(BotReportTold.parse({ callerSessionId, messageIds }), context)
}
/** The reports it was said of, each with the turn that ran then. */
const kept = (): [string, string | null][] =>
  ownerReportTellingsSince(db, 0).map((told) => [told.message_id, told.turn_item_id])

it('keeps which of its own chat’s reports the bot named, and in which turn', async () => {
  const [auth, billing] = [reportTo(HOME), reportTo(HOME)]
  reportTo(HOME)
  expect(await tell([auth, billing, auth], HOME)).toEqual({ told: [auth, billing] })
  // Said again in the same turn, it is no news.
  await tell([auth], HOME)
  expect(kept().toSorted()).toEqual([auth, billing].map((id) => [id, `turn of ${HOME}`]).toSorted())
})

it('keeps them when its host does not know the turn', async () => {
  const mail = reportTo(SIDE)
  await tell([mail], SIDE)
  expect(kept()).toEqual([[mail, null]])
})

it('goes on for the same chat after /clear', async () => {
  const mail = reportTo(HOME)
  await tell([mail], HOME_CLEARED)
  expect(kept()).toEqual([[mail, `turn of ${HOME_CLEARED}`]])
})

it.each([
  ['another bot', RIVAL],
  ['another chat of the same bot', SIDE]
])('refuses %s, and keeps nothing', async (_, caller) => {
  const mail = reportTo(HOME)
  await expect(tell([mail], caller)).rejects.toThrow(mail)
  expect(kept()).toEqual([])
})

it('keeps nothing of a list that names one it does not know', async () => {
  const mail = reportTo(HOME)
  await expect(tell([mail, 'msg_unknown'], HOME)).rejects.toThrow(
    /message id msg_unknown, so nothing was recorded/
  )
  expect(kept()).toEqual([])
})

it('is for a bot’s own chat, as the chat it came from', async () => {
  const mail = reportTo(HOME)
  await expect(tell([mail], NO_BOT)).rejects.toThrow('from the bot’s chat')
  // A paired client's claim names no chat here.
  await expect(tell([mail], HOME, { pairedDeviceId: 'phone' })).rejects.toThrow(
    'from the bot’s chat'
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields of the token are read.
  const agentPrincipal = {
    principalKind: 'bot',
    botId: 'rival',
    sessionId: RIVAL
  } as RpcContext['agentPrincipal']
  // The rival's signed token, with Scout's chat claimed.
  await expect(tell([mail], HOME, { agentPrincipal })).rejects.toThrow('names another chat')
  expect(kept()).toEqual([])
})

it('takes one to a hundred ids, and says which chat names them', () => {
  const parse = (messageIds: unknown) =>
    BotReportTold.safeParse({ callerSessionId: HOME, messageIds }).success
  expect(parse([])).toBe(false)
  expect(parse([''])).toBe(false)
  expect(parse(['msg_a'])).toBe(true)
  expect(parse(Array.from({ length: 101 }, (_, i) => `msg_${i}`))).toBe(false)
  expect(BotReportTold.safeParse({ messageIds: ['msg_a'] }).success).toBe(false)
})
