// Renders a harness arm for Track B: the preamble, first-run rules, skill profile, meter and agent
// tool deny list. Arms come from bot-orchestration-eval-arm-bundles.json, the same catalog the bench
// hashes into each arm's sha, so the arm graded is the arm recorded. Safety boundaries stay fixed
// across arms; planted anti-patterns are appended addenda.
import {
  BOT_FIRST_RUN_RULES,
  BOT_KNOTPORT_CLI,
  botFirstRunRules,
  buildBotPreamble
} from '../../main/bots/bot-preamble'
import type { BotAgent } from '../../shared/bot-types'
import type { BotCodeWork } from '../../shared/bots/bot-code-work'
import { isHarnessProfile, type HarnessProfile } from '../../shared/harness/harness-profile'
import { renderMeterLine, withMeterLine } from '../../shared/harness/meter'
import CATALOG from './bot-orchestration-eval-arm-bundles.json'
import {
  buildLegacyGuidedPreamble,
  LEGACY_FIRST_RUN_RULES
} from './bot-orchestration-eval-legacy-preamble'

type ArmBundle = (typeof CATALOG.arms)[keyof typeof CATALOG.arms]
type MeterField = (typeof CATALOG.meterConfigs)[keyof typeof CATALOG.meterConfigs]['fields'][number]

/** Legacy arm ids plus every bundle id (`U`, `C`, `H`, `bare`, `guided`, the `U+..` audit arms). */
export type EvalHarnessArm = keyof typeof CATALOG.arms | keyof typeof CATALOG.aliases

export type ArmPreambleConfig = {
  preamble: string
  firstRunRules: string
  skillsProfile: HarnessProfile
  includeMeter: boolean
  meterFields: readonly MeterField[]
  /** Agent tools the arm withholds (Claude's --disallowedTools). */
  deniedAgentTools: readonly string[]
}

function isArm(raw: string): raw is EvalHarnessArm {
  return Object.hasOwn(CATALOG.arms, raw) || Object.hasOwn(CATALOG.aliases, raw)
}

export function resolveEvalHarnessArm(raw?: string | null): EvalHarnessArm {
  return raw && isArm(raw) ? raw : 'guided'
}

type MeterConfig = (typeof CATALOG.meterConfigs)[keyof typeof CATALOG.meterConfigs]
type ToolSurface = (typeof CATALOG.toolSurfaces)[keyof typeof CATALOG.toolSurfaces]

const ARMS: Readonly<Record<string, ArmBundle>> = CATALOG.arms
const ALIASES: Readonly<Record<string, string>> = CATALOG.aliases
const ADDENDA: Readonly<Record<string, string>> = CATALOG.addenda
const METER_CONFIGS: Readonly<Record<string, MeterConfig>> = CATALOG.meterConfigs
const TOOL_SURFACES: Readonly<Record<string, ToolSurface>> = CATALOG.toolSurfaces

/** A catalog entry by id; the bench's schema test keeps every reference resolvable. */
function catalogEntry<T>(table: Readonly<Record<string, T>>, id: string, what: string): T {
  const entry = Object.hasOwn(table, id) ? table[id] : undefined
  if (entry === undefined) {
    throw new Error(`The arm bundle catalog has no ${what} "${id}".`)
  }
  return entry
}

function bundleFor(arm: EvalHarnessArm): ArmBundle {
  const id = Object.hasOwn(ALIASES, arm) ? catalogEntry(ALIASES, arm, 'alias') : arm
  return catalogEntry(ARMS, id, 'arm')
}

function basePreamble(
  base: ArmBundle['factors']['preamble']['base'],
  input: {
    name: string
    agent: BotAgent
    soul: string | null
    memory: string | null
    codeWork?: BotCodeWork
  }
): string {
  if (base === 'bare') {
    const soulBlock = input.soul?.trim() ? `\n\n## SOUL.md\n\n${input.soul.trim()}` : ''
    const memoryBlock = input.memory?.trim() ? `\n\n## MEMORY.md\n\n${input.memory.trim()}` : ''
    return `You are ${input.name}, a bot running in Knotport. Your home is the current folder. Use \`${BOT_KNOTPORT_CLI}\` when interacting with Knotport.${soulBlock}${memoryBlock}`
  }
  if (base === 'legacy-guided') {
    return buildLegacyGuidedPreamble(input)
  }
  return buildBotPreamble({
    ...input,
    harnessProfile: base === 'frontier-native' ? 'frontier-native' : 'guided'
  })
}

export function buildArmPreambleConfig(input: {
  arm: EvalHarnessArm
  name: string
  agent: BotAgent
  soul: string | null
  memory: string | null
  codeWork?: BotCodeWork
}): ArmPreambleConfig {
  const { factors } = bundleFor(input.arm)
  const addenda = factors.preamble.addenda.map((id) => catalogEntry(ADDENDA, id, 'addendum'))
  const meter = catalogEntry(METER_CONFIGS, factors.meterConfig, 'meter config')
  const tools = catalogEntry(TOOL_SURFACES, factors.toolSurface, 'tool surface')
  const skillsProfile: HarnessProfile = isHarnessProfile(factors.skillProfile)
    ? factors.skillProfile
    : 'guided'
  const firstRunRules =
    factors.preamble.base === 'legacy-guided'
      ? LEGACY_FIRST_RUN_RULES
      : factors.preamble.base === 'guided'
        ? BOT_FIRST_RUN_RULES
        : botFirstRunRules('frontier-native')
  return {
    preamble: [basePreamble(factors.preamble.base, input), ...addenda].join('\n\n'),
    firstRunRules,
    skillsProfile,
    includeMeter: meter.enabled,
    meterFields: meter.fields,
    deniedAgentTools: tools.agentToolDenyList
  }
}

/** Tokens a thread has spent so far, from the agent CLI's reported usage. */
export function tokensSpent(
  usages: readonly ({ input: number | null; output: number | null } | undefined)[]
): number {
  return usages.reduce((sum, usage) => sum + (usage?.input ?? 0) + (usage?.output ?? 0), 0)
}

/** Append the live Meter v2 line on arms that enable it, honoring the arm's budget fields. */
export function applyArmTurnMeter(
  message: string,
  input: {
    includeMeter: boolean
    meterFields?: readonly MeterField[]
    turnNumber: number
    elapsedMs: number
    agent: BotAgent
    activeWorkers: number
    maxWorkers: number
    timeLimitMs?: number
    tokensSpent?: number
    tokenBudget?: number
  }
): string {
  if (!input.includeMeter) {
    return message
  }
  const fields = input.meterFields ?? []
  const includeTimeBudget = fields.includes('timeLimit') && Boolean(input.timeLimitMs)
  const includeTokenBudget = fields.includes('tokenBudget') && Boolean(input.tokenBudget)
  const meter = renderMeterLine({
    elapsedMs: input.elapsedMs,
    ...(includeTimeBudget ? { timeBudgetMs: input.timeLimitMs } : {}),
    turn: input.turnNumber,
    context: { percent: Math.min(95, 6 + input.turnNumber * 4), estimated: true },
    ...(includeTokenBudget
      ? { tokenBudget: input.tokenBudget, tokensSpent: input.tokensSpent ?? 0 }
      : {}),
    providers: [{ name: input.agent, cooldown: null }],
    failoverFrom: null,
    host: { policyMode: 'ac-full', cpuBusyPct: 24, memoryPressure: 'normal' },
    slots: { active: input.activeWorkers, target: input.maxWorkers },
    run: { active: input.activeWorkers, max: input.maxWorkers }
  })
  return withMeterLine(message, meter)
}
