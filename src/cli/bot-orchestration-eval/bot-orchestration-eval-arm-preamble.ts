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
import { isHarnessProfile, type HarnessProfile } from '../../shared/harness/harness-profile'
import { renderMeterLine, withMeterLine } from '../../shared/harness/meter'
import CATALOG from './bot-orchestration-eval-arm-bundles.json'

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

// The pre-unhobbling baseline had no `friction report` bullet; dropping it keeps C faithful.
function stripPostUnhobblingLines(preamble: string): string {
  return preamble
    .split('\n')
    .filter((line) => !line.includes('friction report --kind'))
    .join('\n')
}

function basePreamble(
  base: ArmBundle['factors']['preamble']['base'],
  input: { name: string; agent: BotAgent; soul: string | null; memory: string | null }
): string {
  if (base === 'bare') {
    const soulBlock = input.soul?.trim() ? `\n\n## SOUL.md\n\n${input.soul.trim()}` : ''
    const memoryBlock = input.memory?.trim() ? `\n\n## MEMORY.md\n\n${input.memory.trim()}` : ''
    return `You are ${input.name}, a bot running in Knotport. Your home is the current folder. Use \`${BOT_KNOTPORT_CLI}\` when interacting with Knotport.${soulBlock}${memoryBlock}`
  }
  const preamble = buildBotPreamble({
    ...input,
    harnessProfile: base === 'frontier-native' ? 'frontier-native' : 'guided'
  })
  return base === 'legacy-guided' ? stripPostUnhobblingLines(preamble) : preamble
}

export function buildArmPreambleConfig(input: {
  arm: EvalHarnessArm
  name: string
  agent: BotAgent
  soul: string | null
  memory: string | null
}): ArmPreambleConfig {
  const { factors } = bundleFor(input.arm)
  const addenda = factors.preamble.addenda.map((id) => catalogEntry(ADDENDA, id, 'addendum'))
  const meter = catalogEntry(METER_CONFIGS, factors.meterConfig, 'meter config')
  const tools = catalogEntry(TOOL_SURFACES, factors.toolSurface, 'tool surface')
  const skillsProfile: HarnessProfile = isHarnessProfile(factors.skillProfile)
    ? factors.skillProfile
    : 'guided'
  const guidedRules =
    factors.preamble.base === 'guided' || factors.preamble.base === 'legacy-guided'
  return {
    preamble: [basePreamble(factors.preamble.base, input), ...addenda].join('\n\n'),
    firstRunRules: guidedRules ? BOT_FIRST_RUN_RULES : botFirstRunRules('frontier-native'),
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

function budgetSuffix(
  fields: readonly MeterField[],
  input: { elapsedMs: number; timeLimitMs?: number; tokensSpent?: number; tokenBudget?: number }
): string {
  const parts: string[] = []
  if (fields.includes('timeLimit') && input.timeLimitMs) {
    const remaining = Math.max(0, Math.round((input.timeLimitMs - input.elapsedMs) / 1000))
    const left = fields.includes('timeRemaining') ? `, ${remaining}s left` : ''
    parts.push(`time limit ${Math.round(input.timeLimitMs / 1000)}s${left}`)
  }
  if (fields.includes('tokensSpent') && input.tokensSpent !== undefined) {
    const budget =
      fields.includes('tokenBudget') && input.tokenBudget ? ` of ${input.tokenBudget}` : ''
    const left =
      fields.includes('tokensRemaining') && input.tokenBudget
        ? `, ${Math.max(0, input.tokenBudget - input.tokensSpent)} left`
        : ''
    parts.push(`tokens ${input.tokensSpent}${budget}${left}`)
  }
  return parts.length > 0 ? ` · ${parts.join(' · ')}` : ''
}

/** Append the live resource meter line on arms that enable it, with the arm's budget fields. */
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
  const meter = renderMeterLine({
    elapsedMs: input.elapsedMs,
    turn: input.turnNumber,
    context: { percent: Math.min(95, 6 + input.turnNumber * 4), estimated: true },
    providers: [{ name: input.agent, cooldown: null }],
    failoverFrom: null,
    host: { policyMode: 'ac-full', cpuBusyPct: 24, memoryPressure: 'normal' },
    slots: { active: input.activeWorkers, target: input.maxWorkers },
    run: { active: input.activeWorkers, max: input.maxWorkers }
  })
  return withMeterLine(message, `${meter}${budgetSuffix(input.meterFields ?? [], input)}`)
}
