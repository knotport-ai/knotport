import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { UNKNOWN_METER_INPUT } from '../../shared/harness/meter'
import { localBotHomeFilesystem } from './bot-home'
import { createBotTurnContext, type BotMeterReadings } from './bot-turn-context'
import { createBotTurnMeters } from './bot-turn-meter'

const SESSION = '33333333-3333-4333-8333-333333333333'
const BLOCK = '## Tools\n\nTool list.\n\n## Rules\n\nRule list.'
const MINUTE = 60_000

let directory = ''
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'knotport-bot-turn-meter-'))
  writeFileSync(join(directory, 'SOUL.md'), '# Bot\n')
  writeFileSync(join(directory, 'MEMORY.md'), '# Memory\n')
})
afterEach(() => rmSync(directory, { recursive: true, force: true }))

const hi: AgentJournalMessageItem = {
  kind: 'message',
  role: 'user',
  blocks: [{ type: 'text', text: 'hi' }]
}

function chat(readings: () => BotMeterReadings | null) {
  let now = 1_800_000_000_000
  const context = createBotTurnContext(
    localBotHomeFilesystem,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    async () => readings(),
    () => now
  )
  context.launched(SESSION, 'bot-1', directory, { soul: '# Bot\n', memory: '# Memory\n' }, true, {
    block: BLOCK,
    name: 'Bot',
    delivered: true,
    rebuilt: false,
    recorded: null
  })
  return {
    advance: (ms: number) => {
      now += ms
    },
    /** One turn; its instructions receipt is written, as a live provider records it. */
    turn: async () => {
      const plan = await context.plan(SESSION, hi, undefined)
      plan?.given({ instructionsRecorded: true })
      return plan?.text ?? ''
    }
  }
}

const host: BotMeterReadings = {
  ...UNKNOWN_METER_INPUT,
  host: { policyMode: 'ac-full', cpuBusyPct: 20, memoryPressure: 'normal' },
  slots: { active: 1, target: 3 }
}

it('gives a bot turn its Meter alone, again only once a threshold moves', async () => {
  const bot = chat(() => host)
  const first = await bot.turn()
  expect(first).toContain(
    '## Meter\n[Knotport meter] elapsed 00:00 · turn 1 · context ? · quota ? · host ac-full cpu 20% mem ok · slots 1/3 (run ?/?)'
  )
  expect(first).not.toContain('## Rules')
  expect(first).not.toContain('## Tools')

  bot.advance(5 * MINUTE)
  expect(await bot.turn()).not.toContain('## Meter')

  bot.advance(11 * MINUTE)
  const third = await bot.turn()
  expect(third).toContain('## Meter\n[Knotport meter] elapsed 16:00 · turn 3 ·')
  expect(third).not.toContain('Rule list.')
  expect(third).not.toContain('Tool list.')
})

it('honors harnessProfile meterCadence in createBotTurnMeters', async () => {
  let now = 1_800_000_000_000
  const guided = createBotTurnMeters(
    async () => host,
    () => now,
    { harnessProfile: 'guided' }
  )
  const frontier = createBotTurnMeters(
    async () => host,
    () => now,
    {
      harnessProfile: 'frontier-native'
    }
  )
  guided.launched(SESSION)
  frontier.launched(SESSION)
  const g1 = await guided.next(SESSION)
  const f1 = await frontier.next(SESSION)
  now += 5_000
  const g2 = await guided.next(SESSION)
  const f2 = await frontier.next(SESSION)
  expect(g1?.bucket).not.toBe(g2?.bucket)
  expect(f1?.bucket).toBe(f2?.bucket)
  expect(f2?.line).toContain('elapsed 00:05 ·')
})

it('sends a policy change at once and gives a chat without readings no Meter', async () => {
  let readings: BotMeterReadings | null = host
  const bot = chat(() => readings)
  await bot.turn()
  readings = {
    ...host,
    host: { policyMode: 'battery-low', cpuBusyPct: 20, memoryPressure: 'normal' }
  }
  bot.advance(MINUTE)
  expect(await bot.turn()).toContain('host battery-low: hold new starts')
  readings = null
  bot.advance(60 * MINUTE)
  const unmetered = await bot.turn()
  expect(unmetered).not.toContain('## Meter')
  expect(unmetered).not.toContain('## Rules')
})
