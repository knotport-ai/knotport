import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PreambleParams } from './worker-dispatch-preamble'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import { collectPromptSectionLines } from '../../../../../../config/scripts/static-analysis/ratchets/source-budget/check-prompt-budget-ratchet.mjs'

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
    '95cff86c2143405a2e35261a20ec10086cdebd58aae84750575cf45842d3a914',
  'dispatch:bareShellNoHelpers:guided':
    '2288969ba27366c73e92dfb00a91fbc25373d71b952776c6ed082b3c26d5dcfc',
  'dispatch:chat:frontier-native':
    '26ee6716239b3366462f54d552b99c820a7637fe1fcd74ccb8069c3f4cf9add9',
  'dispatch:chat:guided': 'a4f91de4a3e06b5675b6780145565f95ea56aa2c60d449004893ce144be05f3a',
  'dispatch:terminal:frontier-native':
    '0193d9e46eb2f068d93527d91020c837550169a30abea07c3536e4a82b2dc93c',
  'dispatch:terminal:guided': 'e38528dec36b2978bc05439e5c2d19ed9d8d6a0f6bbaed0acc9b80f5681ffbdd'
}

const EXPECTED: Record<(typeof PLATFORMS)[number], Record<string, string>> = {
  darwin: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      '60b326f88141a381d485777dd912fa68d0563f6a82d4ca6080b587f7aa1401df',
    'bot:claude:guided': '3e69cf2106b4ff7e7a8981d3454407d84fe71a48f8913fe4cd4cda62c652bcd3',
    'bot:codex:frontier-native': '74f8a9004ef875157efa38905b9f844abd2319162f33ecd9f9c8b2eee1a42be4',
    'bot:codex:guided': 'f3ff98e3e0ba0e6207fcb86b2776f2929fac8e81cdf5950f3d30b94aacc04bd0'
  },
  win32: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      '2f9500ec2898fc2cc2c69713cbc4482fb777f0454b76e6e4127c6f2e23641d1a',
    'bot:claude:guided': '60d19b35acbd8fc769487de645c99742635c58100c1db3efbc4fe9ab85b74d0a',
    'bot:codex:frontier-native': '3c9ed6425fac3aa2a9c1f62ba8aa1d5ceb82bba95c30a7df9c414a5404926ad5',
    'bot:codex:guided': '78a0b88d0ff9e453dbb089c9e3fc66c995da2c173511c6278c7e9a60a7bae512'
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

  it('keeps frontier-native bot rules and tools within 40 lines and the worker header within 25', async () => {
    const { botRulesSections, buildDispatchPreamble } = await load(platform)
    for (const agent of ['claude', 'codex', 'gemini'] as const) {
      const frontier = botRulesSections(agent, 'frontier-native')
      const guided = botRulesSections(agent, 'guided')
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
  it('keeps guided process guidance, first-run script and worker cadence', async () => {
    const { botRulesSections, botFirstRunRules, BOT_FIRST_RUN_RULES, buildDispatchPreamble } =
      await load(realPlatform)
    const guided = botRulesSections('claude', 'guided').block
    const frontier = botRulesSections('claude', 'frontier-native').block
    for (const step of [
      'Promise a later update only if something will wake you',
      '--status needs-you',
      'trigger-options --source github',
      'Only on a direct request to leave the waking Slack thread'
    ]) {
      expect(guided).toContain(step)
      expect(frontier).not.toContain(step)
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
