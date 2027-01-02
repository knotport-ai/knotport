import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { BOT_FAILURE_COPY } from '../../../shared/bots/bot-failure-copy'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { BotLookAroundStore } from '../bot-look-around-store'
import type { GoalFeedbackRecord } from '../goals/goal-store-rows'
import type { DreamAssessment } from './dream-lessons'
import { runBotDream } from './dream-runtime'
import { BotMemoryLedgerStore } from './ledger-store'

type Probe = {
  folder: string
  saidAt: number
  /** The owner's answers to proposals that memory does not have yet. */
  owed: GoalFeedbackRecord[]
  assess: Mock<() => Promise<DreamAssessment[] | null>>
}
const probe = vi.hoisted((): Probe => ({ folder: '', saidAt: 0, owed: [], assess: vi.fn() }))
vi.mock('../bot-home', async (original) => ({
  ...(await original<object>()),
  botHomeFolder: () => probe.folder
}))
vi.mock('./dream-assessment', () => ({ assessDreamLessons: probe.assess }))
vi.mock('./dream-sources', () => ({
  dreamBotSessions: () => [],
  gatherDreamSignals: async () => ({
    signals: [{ id: 'chat m1', at: probe.saidAt, evidence: 'chat', text: 'Use pnpm, not npm' }],
    chats: 1,
    items: 0
  })
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 20, 4) })
  probe.folder = fs.mkdtempSync(join(tmpdir(), 'dream-runtime-'))
  probe.saidAt = new Date(2026, 11, 19, 12).getTime()
  probe.assess.mockReset()
  probe.owed = []
})

afterEach(() => {
  vi.useRealTimers()
  fs.rmSync(probe.folder, { recursive: true, force: true })
})

function host() {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Dream reads only these fields of its bot here.
  const bot = { id: 'bot', createdAt: 1, paused: false } as Bot
  const lookAround = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
  const memory = new BotMemoryLedgerStore()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a fake host carrying only what Dream uses.
  const runtime = {
    lookAround,
    bots: { memory, enabled: () => true, list: () => [bot] },
    goals: {
      owedFeedback: async () => probe.owed,
      feedbackConsolidated: async (ids: number[]) => {
        probe.owed = probe.owed.filter(({ id }) => !ids.includes(id))
      }
    },
    unsettledBotSessions: { has: () => false },
    notifyBotsChanged: () => {}
  } as unknown as KnotportRuntimeService
  return {
    memory,
    dream: (useAgent = true) => runBotDream(runtime, bot, 'night', useAgent),
    lastRun: () => lookAround.get('bot').tidyUp?.runs.at(-1),
    learned: async () =>
      (await memory.ensureReady('bot', probe.folder)).active.map(({ text }) => text)
  }
}

it('says a Dream whose assessment failed did not finish, and learns from the same words next time', async () => {
  const { dream, lastRun, learned } = host()
  probe.assess.mockResolvedValueOnce(null)
  await dream()
  expect(lastRun()?.error).toBe(BOT_FAILURE_COPY.tidyUpUnfinished)
  expect(await learned()).toEqual([])

  probe.assess.mockResolvedValueOnce([{ candidate: 0, keep: true, kind: 'rule' }])
  await dream()
  expect(lastRun()?.error).toBeUndefined()
  expect(await learned()).toEqual(['Use pnpm, not npm'])
})

it('keeps what it put off on its first run, however much later it gets to it', async () => {
  const DAY = 86_400_000
  probe.saidAt = Date.now() - 13 * DAY
  // An existing bot without a checkpoint: nothing to tidy, and no room for the agent.
  await host().dream(false)

  vi.setSystemTime(Date.now() + 7 * DAY)
  const restarted = host()
  probe.assess.mockResolvedValue([{ candidate: 0, keep: true }])
  await restarted.dream()
  expect(await restarted.learned()).toEqual(['Use pnpm, not npm'])

  vi.setSystemTime(Date.now() + DAY)
  await host().dream()
  expect(probe.assess).toHaveBeenCalledTimes(1)
})

it('waits without an error when there is no room to run the agent', async () => {
  const { dream, lastRun, learned } = host()
  await dream(false)
  expect(probe.assess).not.toHaveBeenCalled()
  expect(lastRun()?.error).toBeUndefined()
  expect(await learned()).toEqual([])
})

describe('a first run with an answer to a proposal to write down', () => {
  const memoryFile = () => join(probe.folder, 'MEMORY.md')
  const metaFile = () => join(probe.folder, 'memory', '.render-meta.json')
  const preference = 'The owner wants fewer proposals like: "Tidy the docs"'

  /** A bot with one rule, a line the owner wrote in the file since, and the answer still owed. */
  async function edited() {
    const { memory } = host()
    await memory.add(
      'bot',
      probe.folder,
      { kind: 'rule', text: 'Keep logs structured' },
      { authority: 'owner', source: 'owner-settings' }
    )
    fs.appendFileSync(memoryFile(), '- Never force-push main\n')
    probe.owed = [
      {
        id: 1,
        botId: 'bot',
        goalId: 'g1',
        proposalId: 'p1',
        kind: 'less_like_this',
        title: 'Tidy the docs',
        urgent: false,
        at: Date.now()
      }
    ]
  }

  it('keeps both that and what the owner wrote in MEMORY.md', async () => {
    await edited()
    await host().dream(false)
    expect(probe.owed).toEqual([])
    const all = ['Keep logs structured', 'Never force-push main', preference]
    expect(await host().learned()).toEqual(all)
    for (const text of all) {
      expect(fs.readFileSync(memoryFile(), 'utf8')).toContain(text)
    }
  })

  it.each([
    ['is not JSON', () => fs.writeFileSync(metaFile(), '{"lastSeq":1,"lastRend')],
    ['has no digest', () => fs.writeFileSync(metaFile(), '{"lastSeq":1}')],
    ['is gone', () => fs.rmSync(metaFile())]
  ])('writes nothing when the record of the last rendering %s', async (_, damage) => {
    await edited()
    damage()
    const ledger = join(probe.folder, 'memory', 'ledger.jsonl')
    const before = [fs.readFileSync(memoryFile()), fs.readFileSync(ledger)]
    const { dream, lastRun, memory } = host()

    await expect(dream()).rejects.toThrow('cannot be checked')
    expect(lastRun()?.error).toBe(BOT_FAILURE_COPY.tidyUpUnfinished)
    expect([fs.readFileSync(memoryFile()), fs.readFileSync(ledger)]).toEqual(before)
    expect((await memory.ensureReady('bot', probe.folder)).dreamThrough).toBeUndefined()
    expect(probe.owed).toHaveLength(1)
    expect(probe.assess).not.toHaveBeenCalled()
  })
})
