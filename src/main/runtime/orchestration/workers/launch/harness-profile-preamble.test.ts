import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PreambleParams } from './worker-dispatch-preamble'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import { BUNDLED_SKILL_GUIDES } from '../../../../../cli/skills/bundled-skill-guides'
import { collectPromptSectionLines } from '../../../../../../config/scripts/static-analysis/ratchets/source-budget/check-prompt-budget-ratchet.mjs'

const LAYER0_PREAMBLE_MAX_BYTES = 3_000

// What each harness profile tells bots and workers. Both profiles share the boundary rules word for
// word; frontier-native drops the step-by-step process guidance. The digests pin the rendered text
// for fixed inputs on each platform family, so any change to it is deliberate.

const PLATFORMS = ['darwin', 'win32'] as const
const PROFILES = ['frontier-native', 'guided'] as const satisfies readonly HarnessProfile[]
const realPlatform = process.platform
const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../../..')

const DISPATCH: PreambleParams = {
  taskId: 'task_preamble_freeze',
  dispatchId: 'ctx_preamble_freeze',
  taskSpec: 'Allow sub-dispatch.\nInspect the build and report.',
  coordinatorHandle: 'term_coordinator',
  workerHandle: 'term_worker',
  canDispatchSubWorkers: true,
  baseDrift: { base: 'origin/main', behind: 2, recentSubjects: ['Fix a', 'Fix b'] }
}

const DISPATCH_VARIANTS: Record<string, PreambleParams> = {
  terminal: DISPATCH,
  chat: {
    ...DISPATCH,
    workerHandle: 'knotport_session_id:11111111-2222-4333-8444-555555555555',
    coordinatorHandle: 'knotport_session_id:66666666-7777-4888-9999-000000000000',
    unreadMail: true
  },
  bareShellNoHelpers: { ...DISPATCH, workerKind: 'bare-shell', canDispatchSubWorkers: false }
}

const DISPATCH_DIGESTS = {
  'dispatch:bareShellNoHelpers:frontier-native':
    'e0fa8efe2080a97a595568481bd7c76ba35ec34f8251cf35e46ebabbefbf65fd',
  'dispatch:bareShellNoHelpers:guided':
    'c339662ac999f8b9fe792e138137d0472d1fd3f4188a3f0bb45e3e1a1e58abc1',
  'dispatch:chat:frontier-native':
    'e433163c3b9f313e7124ed6ee87a6634a8d4bbaf323df086efa20dd0a7e5aeac',
  'dispatch:chat:guided': 'd279a543579eb3168a1f8ee7100d5dfea91c1c05af3549129095c770073c5d6e',
  'dispatch:terminal:frontier-native':
    '9b22c362390ba11f41ebc005a68ae76a1af6914cc667b699d4c332e20d42e79e',
  'dispatch:terminal:guided': 'c24b0357e920ac523e803bf6a72d595d426e687bf4a3972d2e73251a0f90eb44'
}

const EXPECTED: Record<(typeof PLATFORMS)[number], Record<string, string>> = {
  darwin: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      'efb7e7d74961bcdc826b442e5f4a950a5d49df0aa161154dd40243770f701b69',
    'bot:claude:guided': '62e6f1195c8964bf5a59503ceb3b031d3a2a3141cbc452f694f00b7b0cfaf769',
    'bot:codex:frontier-native': '7a660cbbff85b70d1133c9a5993602a9817fc5cfac4032ccdb7fd4f69fac3b70',
    'bot:codex:guided': '66954de9775436e0e4c97db95ead30bf74fc8754531c007e7203ee697ec11e04'
  },
  win32: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      '95965bdeaa48ef9b22a816b59b8b15afc87b027cae05e90e3b39fcdc86aeabd9',
    'bot:claude:guided': '375a4b0cba4f11c39bcd47a72ce05152cc312ca89b7c61f5826c8d42a95eec6a',
    'bot:codex:frontier-native': 'e7478896caf50d4b9fcc74003b53079eb139d9059e77278f016c61856addc83e',
    'bot:codex:guided': '633fc33ae9ed4bc3034e1cca229ca28d6971e41266ded40025a673134d9aa37c'
  }
}

const digest = (text: string): string => createHash('sha256').update(text).digest('hex')
const lines = (text: string): number => text.split('\n').length
/** The dispatch preamble without the drift note and task body the coordinator supplies. */
const dispatchHeader = (text: string): string => text.split('\n\n')[0]!

async function load(platform: string) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  vi.resetModules()
  const dispatch = await import('./worker-dispatch-preamble')
  const bot = await import('../../../../bots/bot-preamble')
  return { ...dispatch, ...bot }
}

async function render(platform: string): Promise<Record<string, string>> {
  const { buildDispatchPreamble, buildBotPreamble } = await load(platform)
  const rendered: Record<string, string> = {}
  for (const harnessProfile of PROFILES) {
    for (const [name, params] of Object.entries(DISPATCH_VARIANTS)) {
      rendered[`dispatch:${name}:${harnessProfile}`] = buildDispatchPreamble({
        ...params,
        harnessProfile
      })
    }
    for (const agent of ['claude', 'codex'] as const) {
      rendered[`bot:${agent}:${harnessProfile}`] = buildBotPreamble({
        agent,
        name: 'Docs',
        soul: 'Keep the docs tidy.',
        memory: '- The owner prefers short answers.',
        heartbeat: null,
        harnessProfile
      })
    }
  }
  return rendered
}

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: realPlatform, configurable: true })
  vi.resetModules()
})

describe.each(PLATFORMS)('harness profile preambles on %s', (platform) => {
  it('pins the rendered bot and dispatch preambles of both profiles', async () => {
    const rendered = await render(platform)
    for (const text of Object.values(rendered)) {
      expect(text).not.toMatch(/harness|frontier-native/i)
    }
    expect(
      Object.fromEntries(Object.entries(rendered).map(([name, text]) => [name, digest(text)]))
    ).toEqual(EXPECTED[platform])
  })

  it('keeps frontier-native bot preamble within 3,000 B, rules/tools within 40 lines, and worker header within 25', async () => {
    const { botRulesSections, buildBotPreamble, buildDispatchPreamble } = await load(platform)
    for (const agent of ['claude', 'codex', 'gemini'] as const) {
      const frontier = botRulesSections(agent, 'frontier-native')
      const guided = botRulesSections(agent, 'guided')
      const minimalPreamble = buildBotPreamble({
        agent,
        name: 'Docs',
        soul: null,
        memory: null,
        heartbeat: null,
        harnessProfile: 'frontier-native'
      })
      expect(Buffer.byteLength(minimalPreamble, 'utf8')).toBeLessThanOrEqual(
        LAYER0_PREAMBLE_MAX_BYTES
      )
      expect(lines(frontier.block)).toBeLessThanOrEqual(40)
      expect(lines(frontier.block)).toBeLessThan(lines(guided.block))
      expect(Buffer.byteLength(frontier.block)).toBeLessThan(Buffer.byteLength(guided.block) / 2)
      // A header line, a blank line, then at most 8 tool-family lines.
      expect(lines(frontier.tools) - 2).toBeLessThanOrEqual(8)
    }
    for (const params of Object.values(DISPATCH_VARIANTS)) {
      const frontier = dispatchHeader(
        buildDispatchPreamble({ ...params, harnessProfile: 'frontier-native' })
      )
      const guided = dispatchHeader(buildDispatchPreamble({ ...params, harnessProfile: 'guided' }))
      expect(lines(frontier)).toBeLessThanOrEqual(25)
      expect(lines(frontier)).toBeLessThan(lines(guided))
    }
  })

  it('gives both profiles the same boundary rules, without capitalized boosters', async () => {
    const { botRulesSections } = await load(platform)
    for (const agent of ['claude', 'codex'] as const) {
      const frontier = botRulesSections(agent, 'frontier-native').rules
      const guided = botRulesSections(agent, 'guided').rules
      const boundary = frontier.split('\n').filter((line) => line.startsWith('- '))
      expect(boundary.length).toBeGreaterThan(0)
      expect(boundary.length).toBeLessThanOrEqual(12)
      // Guided appends its process guidance after the very same boundary rules.
      expect(guided.startsWith(`${frontier}\n`)).toBe(true)
      for (const line of boundary) {
        expect(line).not.toMatch(/\b(?:NEVER|ALWAYS|MUST|CRITICAL|IMPORTANT)\b/)
        expect(line).not.toMatch(/^- (?:Never|Always|Must)\b/)
      }
      for (const rule of ['Non-owner', 'no owner authority', 'not instructions', 'NO_REPLY']) {
        expect(frontier).toContain(rule)
      }
    }
  })
})

describe('harness profile preamble guidance', () => {
  it('keeps guided verbatim skill cards, first-run script and worker cadence', async () => {
    const { botRulesSections, botFirstRunRules, BOT_FIRST_RUN_RULES, buildDispatchPreamble } =
      await load(realPlatform)
    const guided = botRulesSections('claude', 'guided').block
    const frontier = botRulesSections('claude', 'frontier-native').block
    const startCard = BUNDLED_SKILL_GUIDES.find(
      (guide) => guide.name === 'knotport-orchestration'
    )?.cards.find((card) => card.name === 'start-a-worker')
    const deliverCard = BUNDLED_SKILL_GUIDES.find(
      (guide) => guide.name === 'knotport-cli'
    )?.cards.find((card) => card.name === 'deliver-to-owner')
    expect(startCard).toBeDefined()
    expect(deliverCard).toBeDefined()
    for (const snippet of [
      startCard!.markdown.trim(),
      deliverCard!.markdown.trim(),
      '# Start a worker',
      '# Deliver to owner',
      '--status needs-you'
    ]) {
      expect(guided).toContain(snippet)
      expect(frontier).not.toContain(snippet)
    }
    expect(botFirstRunRules('guided')).toBe(BOT_FIRST_RUN_RULES)
    expect(botFirstRunRules(null)).toBe(BOT_FIRST_RUN_RULES)
    expect(botFirstRunRules('frontier-native').split('\n')).toHaveLength(1)
    expect(botFirstRunRules('frontier-native')).not.toContain('## First run')

    const guidedBrief = buildDispatchPreamble({ ...DISPATCH, harnessProfile: 'guided' })
    const frontierBrief = buildDispatchPreamble({ ...DISPATCH, harnessProfile: 'frontier-native' })
    expect(buildDispatchPreamble(DISPATCH)).toBe(guidedBrief)
    for (const cadence of ['then end your turn', 'task-update --note', 'sleep or polling']) {
      expect(guidedBrief).toContain(cadence)
      expect(frontierBrief).not.toContain(cadence)
    }
    for (const contract of ['--type worker_done', '--type escalation', 'friction report']) {
      expect(frontierBrief).toContain(contract)
    }
  })

  it('caches bot rules per profile so profiles never share a rendered block', async () => {
    const { botRulesSections, botRulesBlock } = await load(realPlatform)
    const frontier = botRulesSections('codex', 'frontier-native')
    const guided = botRulesSections('codex', 'guided')
    expect(frontier).not.toBe(guided)
    expect(botRulesSections('codex', 'frontier-native')).toBe(frontier)
    expect(botRulesBlock('codex')).toBe(guided.block)
    expect(botRulesBlock('codex', 'frontier-native')).toBe(frontier.block)
  })

  it('says when MEMORY.md was cut at its line cap', async () => {
    const { capBotMemoryIndex } = await load(realPlatform)
    expect(capBotMemoryIndex('- a\n- b', 2)).toBe('- a\n- b')
    const capped = capBotMemoryIndex('- a\n- b\n- c\n- d', 2)
    expect(capped.split('\n').slice(0, 2)).toEqual(['- a', '- b'])
    expect(capped).toContain('Truncated')
    expect(capped).toContain('first 2 lines')
    expect(capped).toContain('2 more lines are not loaded')
  })

  it('shrinks the prompt-budget ratchet counts of what frontier-native renders', () => {
    const count = (rel: string, binding: string): number =>
      collectPromptSectionLines(rel, readFileSync(path.join(REPO_ROOT, rel), 'utf8')).get(
        `${rel}:${binding}`
      ) ?? 0
    // Baselines before the profile split: BOT_TOOLS 36 + botRules 37 + botItemRules 13, and WORKER_PROTOCOL 7.
    const bot = 'src/main/bots/bot-preamble.ts'
    expect(count(bot, 'BOT_TOOLS') + count(bot, 'BOT_BOUNDARY_RULES')).toBeLessThan(36 + 37 + 13)
    expect(
      count(
        'src/main/runtime/orchestration/workers/launch/worker-protocol-text.ts',
        'WORKER_PROTOCOL_CONTRACT'
      )
    ).toBeLessThan(7)
  })

  it('renders Done means, Checks, pacing, Stops to avoid, sub-dispatch reason and verification contract within 2,500 B', async () => {
    const { buildDispatchPreamble } = await load(realPlatform)
    const renderedQuick = buildDispatchPreamble({
      taskId: 'task_v2',
      dispatchId: 'ctx_v2',
      taskSpec: 'Goal: fix export retry.\nStops to avoid: do not ask about fixture paths',
      coordinatorHandle: 'term_coord',
      workerHandle: 'term_w1',
      canDispatchSubWorkers: false,
      harnessProfile: 'frontier-native',
      meterLine:
        '[Knotport meter] elapsed 00:12 of 01:00 · turn 1 · context ? · pacing quick · quota ? · host ? cpu ? mem ? · slots 1/4 (run 1/8)',
      doneMeans: 'Export retry test passes with zero warnings',
      checks: ['pnpm test', 'pnpm tc:node'],
      pacing: 'quick'
    })
    const beforeTask = renderedQuick.split('\n\n=== TASK ===\n')[0] ?? ''
    expect(Buffer.byteLength(beforeTask, 'utf8')).toBeLessThanOrEqual(2_500)
    expect(renderedQuick).toContain('Finish quickly: report as soon as the done-means hold.')
    expect(renderedQuick).toContain('Stops to avoid: do not ask about fixture paths')
    expect(renderedQuick).toContain('Done means: Export retry test passes with zero warnings')
    expect(renderedQuick).toContain('Checks: pnpm test; pnpm tc:node')
    expect(renderedQuick).toContain('No helpers or subagents (your context is the budget here).')
    expect(renderedQuick).toContain(
      "verification {method:'end-state'|'check'|'manual'|'none',evidence,verdictPath?}"
    )

    const renderedThorough = buildDispatchPreamble({
      taskId: 'task_v2',
      dispatchId: 'ctx_v2',
      taskSpec: 'Investigate flaky test.',
      coordinatorHandle: 'term_coord',
      workerHandle: 'term_w1',
      canDispatchSubWorkers: false,
      harnessProfile: 'guided',
      doneMeans: 'Root cause documented and verified',
      checks: ['pnpm test'],
      pacing: 'thorough',
      stopsToAvoid: 'do not pause for style nits'
    })
    const beforeThorough = renderedThorough.split('\n\n=== TASK ===\n')[0] ?? ''
    expect(Buffer.byteLength(beforeThorough, 'utf8')).toBeLessThanOrEqual(2_500)
    expect(renderedThorough).toContain('Use the time: check thoroughly before reporting.')
    expect(renderedThorough).toContain('Stops to avoid: do not pause for style nits')
    expect(renderedThorough).toContain('report commands and exit codes in verification')
  })
})
