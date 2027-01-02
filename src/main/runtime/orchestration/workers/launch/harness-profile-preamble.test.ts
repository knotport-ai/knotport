import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PreambleParams } from './worker-dispatch-preamble'
import type { HarnessProfile } from '../../../../../shared/harness/harness-profile'
import { BOT_AGENTS } from '../../../../../shared/bot-types'
import { BOT_CODE_WORK_CHOICES } from '../../../../../shared/bots/bot-code-work'
import {
  BOT_PREAMBLE_MAX_BYTES,
  BOT_PREAMBLE_USUAL_MAX_BYTES,
  EVERY_TRUST_CONTEXT,
  LONGEST_BOT_NAMES
} from '../../../../bots/bot-preamble-budget.test-fixture'
import { BUNDLED_SKILL_GUIDES } from '../../../../../cli/skills/bundled-skill-guides'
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
    'b92c0fa1aa940d5dfe8d373967349a8295a203ab9283f69263053ab8441b3b7b',
  'dispatch:bareShellNoHelpers:guided':
    '4b63690f7383c7a628b438f0538c5b0ad38261ef9b528e71eb9d36494bda276a',
  'dispatch:chat:frontier-native':
    '65bfc4d00cadbfdd991729a1511f790daf290130bfa15521f1fd81f67c977cda',
  'dispatch:chat:guided': '323000d6dd1c9dfe87ac7b12ee08ad5e259ec9caa5d9728c587f62892bfffede',
  'dispatch:terminal:frontier-native':
    '1193fc20a925afdc520884aee2cebfba1b1140361e4ae3060916296ebd01ec0a',
  'dispatch:terminal:guided': '8099eb68ada87f6f6d9e9612a418f85731707afb9d6d01ba79990583f1b76b34'
}

const EXPECTED: Record<(typeof PLATFORMS)[number], Record<string, string>> = {
  darwin: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      '6f1b1eb7f832f12a2200e99cc4c3ac870ecf1b943e784e62016f5d8608b9a9b7',
    'bot:claude:guided': '21a94ff0dda6c4d9524873465ab89b8a668fb844fde1be8ae17a400aae1d9d65',
    'bot:codex:frontier-native': '2fb5719afdc8fef2c68d25d2e029672152e8900fe4150a64a9ac40d9f0051ea7',
    'bot:codex:guided': '49ba4b5f4807e60e92cc01f037347551a7cc7ef380a405296a65163279640917'
  },
  win32: {
    ...DISPATCH_DIGESTS,
    'bot:claude:frontier-native':
      '24ec5826049cbe2c40ac317e8e2e81de549d8d6f9fb0510ad74c4d2ed6f0b305',
    'bot:claude:guided': 'a035a4ae46ae7402ba63a93c161d885f1a22f0d9c5be068e7c7286e7bf8be782',
    'bot:codex:frontier-native': 'a240eec78002886858fc22d581092625230dda8eb1e8a9d145896e9a07096844',
    'bot:codex:guided': '54b05a7162ab38fdf28a4f8972dde614011421d689600f46c6f7707327717efd'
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

  it('keeps a frontier-native bot preamble within its budget for every agent, name, trust label and work choice', async () => {
    const { buildBotPreamble } = await load(platform)
    const bytes = (input: Pick<Parameters<typeof buildBotPreamble>[0], 'agent' | 'name'>) =>
      EVERY_TRUST_CONTEXT.flatMap((trustContext) =>
        BOT_CODE_WORK_CHOICES.map((codeWork) =>
          Buffer.byteLength(
            buildBotPreamble({
              ...input,
              soul: null,
              memory: null,
              heartbeat: null,
              trustContext,
              codeWork,
              harnessProfile: 'frontier-native'
            })
          )
        )
      )
    for (const agent of BOT_AGENTS) {
      for (const name of ['Docs', 'Scout', ...LONGEST_BOT_NAMES]) {
        expect(Math.max(...bytes({ agent, name }))).toBeLessThanOrEqual(BOT_PREAMBLE_MAX_BYTES)
      }
      const [untagged] = bytes({ agent, name: 'Scout' })
      expect(untagged).toBeLessThanOrEqual(BOT_PREAMBLE_USUAL_MAX_BYTES)
    }
  })

  it('keeps frontier-native rules/tools within 40 lines, and worker header within 25', async () => {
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

  it.each(PROFILES)(
    'keeps bot and worker coordination in English under %s within the byte budgets',
    async (harnessProfile) => {
      const { botRulesSections, buildDispatchPreamble } = await load(realPlatform)
      const { workerProtocol } = await import('./worker-protocol-text')
      expect(botRulesSections('claude', harnessProfile).rules).toContain(
        'worker specs and worker/bot messages in English; reply to your owner in theirs.'
      )
      const rule = 'Write ask, task-update and worker_done in English.'
      const protocol = workerProtocol(harnessProfile)
      expect(protocol.split(rule)).toHaveLength(2)
      for (const params of Object.values(DISPATCH_VARIANTS)) {
        expect(dispatchHeader(buildDispatchPreamble({ ...params, harnessProfile }))).toContain(rule)
      }
      // The rendered size before the English rule was added; the rule must not grow it.
      expect(Buffer.byteLength(protocol, 'utf8')).toBeLessThanOrEqual(
        harnessProfile === 'guided' ? 877 : 616
      )
    }
  )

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
