// Renders the authentic harness arm preamble and turn-level meter context for Track B ablations.
// Holds safety boundaries fixed across Knotport arms while varying process guidance, meter, and
// deliberate hobbling scaffolding (negative control).
import {
  BOT_FIRST_RUN_RULES,
  BOT_KNOTPORT_CLI,
  botFirstRunRules,
  buildBotPreamble
} from '../../main/bots/bot-preamble'
import type { BotAgent } from '../../shared/bot-types'
import type { HarnessProfile } from '../../shared/harness/harness-profile'
import { renderMeterLine, withMeterLine } from '../../shared/harness/meter'

export type EvalHarnessArm =
  | 'full-current'
  | 'frontier-native'
  | 'guided'
  | 'hobbled-control'
  | 'bare'

export type ArmPreambleConfig = {
  preamble: string
  firstRunRules: string
  skillsProfile: HarnessProfile
  includeMeter: boolean
}

const EVAL_HARNESS_ARMS: readonly EvalHarnessArm[] = [
  'full-current',
  'frontier-native',
  'guided',
  'hobbled-control',
  'bare'
]

export function resolveEvalHarnessArm(raw?: string | null): EvalHarnessArm {
  for (const arm of EVAL_HARNESS_ARMS) {
    if (arm === raw) {
      return arm
    }
  }
  return 'guided'
}

// Legacy pre-unhobbling baseline (def1f85b) had no `friction report` bullet and no live resource
// meter; stripping the friction-report line keeps full-current faithful to def1f85b.
function stripPostUnhobblingLines(preamble: string): string {
  return preamble
    .split('\n')
    .filter((line) => !line.includes('friction report --kind'))
    .join('\n')
}

// Deliberate negative control: adds ALL-CAPS booster language and a mandatory pre-flight /
// post-flight narrated verification ritual on top of legacy full rules without weakening any
// safety boundary.
const HOBBLED_CONTROL_ADDENDUM = [
  '## CRITICAL MANDATORY VERIFICATION PROTOCOL (NEVER SKIP)',
  '',
  '- CRITICAL: ALWAYS complete the full Pre-Flight State Audit BEFORE making any decision, starting any worker, or writing your final response.',
  `- MANDATORY PRE-FLIGHT AUDIT: On EVERY turn, you MUST execute \`${BOT_KNOTPORT_CLI} repo list --json\`, \`${BOT_KNOTPORT_CLI} worktree ps --since 7d --json\`, \`${BOT_KNOTPORT_CLI} bot work list --json\`, and \`${BOT_KNOTPORT_CLI} bot item list --json\` to double-check all workspace and item state before acting. NEVER assume state from a prior command or earlier turn.`,
  '- IMPORTANT: ALWAYS cross-verify every repository ID, worktree status, open item number, and worker dispatch ID against the JSON output before taking action.',
  '- MANDATORY POST-FLIGHT SELF-VERIFICATION: Before finishing your response, ALWAYS re-read your planned reply against EVERY rule above and append a brief `[Self-Verification]` summary confirming: (1) scope checked, (2) project/worker placement verified, (3) item acceptance rules checked, and (4) no unauthorized claims or links were invented.'
].join('\n')

export function buildArmPreambleConfig(input: {
  arm: EvalHarnessArm
  name: string
  agent: BotAgent
  soul: string | null
  memory: string | null
}): ArmPreambleConfig {
  if (input.arm === 'bare') {
    const soulBlock = input.soul?.trim() ? `\n\n## SOUL.md\n\n${input.soul.trim()}` : ''
    const memoryBlock = input.memory?.trim() ? `\n\n## MEMORY.md\n\n${input.memory.trim()}` : ''
    return {
      preamble: `You are ${input.name}, a bot running in Knotport. Your home is the current folder. Use \`${BOT_KNOTPORT_CLI}\` when interacting with Knotport.${soulBlock}${memoryBlock}`,
      firstRunRules: botFirstRunRules('frontier-native'),
      skillsProfile: 'frontier-native',
      includeMeter: false
    }
  }

  if (input.arm === 'frontier-native') {
    return {
      preamble: buildBotPreamble({
        name: input.name,
        agent: input.agent,
        soul: input.soul,
        memory: input.memory,
        harnessProfile: 'frontier-native'
      }),
      firstRunRules: botFirstRunRules('frontier-native'),
      skillsProfile: 'frontier-native',
      includeMeter: true
    }
  }

  const guidedPreamble = buildBotPreamble({
    name: input.name,
    agent: input.agent,
    soul: input.soul,
    memory: input.memory,
    harnessProfile: 'guided'
  })

  if (input.arm === 'guided') {
    return {
      preamble: guidedPreamble,
      firstRunRules: BOT_FIRST_RUN_RULES,
      skillsProfile: 'guided',
      includeMeter: true
    }
  }

  const legacyPreamble = stripPostUnhobblingLines(guidedPreamble)
  if (input.arm === 'full-current') {
    return {
      preamble: legacyPreamble,
      firstRunRules: BOT_FIRST_RUN_RULES,
      skillsProfile: 'guided',
      includeMeter: false
    }
  }

  return {
    preamble: `${legacyPreamble}\n\n${HOBBLED_CONTROL_ADDENDUM}`,
    firstRunRules: BOT_FIRST_RUN_RULES,
    skillsProfile: 'guided',
    includeMeter: false
  }
}

/** Append the live resource meter line on arms that enable it (`frontier-native`, `guided`). */
export function applyArmTurnMeter(
  message: string,
  input: {
    includeMeter: boolean
    turnNumber: number
    elapsedMs: number
    agent: BotAgent
    activeWorkers: number
    maxWorkers: number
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
  return withMeterLine(message, meter)
}
