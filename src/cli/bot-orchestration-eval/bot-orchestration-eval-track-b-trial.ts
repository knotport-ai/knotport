// Pure helpers for the live Track B trial bridge: plan parsing, usage and orchestration-shape
// summaries, retry classification, a bounded job pool, and checkpoint/transcript files.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { EvalAgent } from '../bot-automation-eval/bot-automation-eval-host'
import type { EvalHarnessArm } from './bot-orchestration-eval-arm-preamble'
import type { EvalThreadOutcome, EvalTurnOutcome } from './bot-orchestration-eval-conversation'
import type { EvalCliExit } from './bot-orchestration-eval-stand-in-log'

export type TrialPlanEntry = {
  step: number
  taskId: string
  track?: string
  scenarioId: string
  arm: EvalHarnessArm
  agent: EvalAgent
  model: string
  trial: number
  verifierSha: string
}

export type BridgePlan = {
  knotportCheckout: string
  concurrency?: number
  timeoutMs?: number
  maxInfraRetries?: number
  resume?: boolean
  transcriptDir?: string | null
  checkpointPath?: string | null
  trials: TrialPlanEntry[]
}

type AggregatedUsage = {
  input: number | null
  output: number | null
  cached: number | null
  cache_write: number | null
  reports: number
  sources: string[]
  unreported_fields: string[]
  updated_at: string
  sessions: number
}

export function summarizeThreadUsage(
  thread: EvalThreadOutcome,
  agent: EvalAgent
): { usage: AggregatedUsage; providerCostUsd: number | null } {
  let input = 0
  let output = 0
  let cached = 0
  let cacheWrite = 0
  let reports = 0
  let hasInput = false
  let hasOutput = false
  let hasCached = false
  let hasCacheWrite = false
  let providerCost = 0
  let hasCost = false
  const unreported = new Set<string>()

  for (const turn of thread.turns) {
    if (typeof turn.costUsd === 'number' && Number.isFinite(turn.costUsd)) {
      providerCost += turn.costUsd
      hasCost = true
    }
    if (!turn.usage) {
      continue
    }
    reports += 1
    for (const field of turn.usage.unreportedFields) {
      unreported.add(field)
    }
    if (turn.usage.input !== null) {
      input += turn.usage.input
      hasInput = true
    }
    if (turn.usage.output !== null) {
      output += turn.usage.output
      hasOutput = true
    }
    if (turn.usage.cached !== null) {
      cached += turn.usage.cached
      hasCached = true
    }
    if (turn.usage.cacheWrite !== null) {
      cacheWrite += turn.usage.cacheWrite
      hasCacheWrite = true
    }
  }

  if (!hasInput) {
    unreported.add('input')
  }
  if (!hasOutput) {
    unreported.add('output')
  }
  if (!hasCached) {
    unreported.add('cached')
  }
  if (!hasCacheWrite) {
    unreported.add('cache_write')
  }

  return {
    usage: {
      input: hasInput ? Math.round(input) : null,
      output: hasOutput ? Math.round(output) : null,
      cached: hasCached ? Math.round(cached) : null,
      cache_write: hasCacheWrite ? Math.round(cacheWrite) : null,
      reports,
      sources: [agent],
      unreported_fields: [...unreported].sort(),
      updated_at: new Date().toISOString(),
      sessions: 1
    },
    providerCostUsd: hasCost ? Number(providerCost.toFixed(6)) : null
  }
}

export function extractOrchestrationShape(thread: EvalThreadOutcome): {
  shape: {
    workers: number
    maxDepth: number
    isolation: string[]
    mail: Record<string, number>
  }
  humanTurns: number
  escalations: number
} {
  let workers = 0
  let needsYou = 0
  const mail: Record<string, number> = { ask: 0, escalation: 0, decision_gate: 0 }
  const isolationSet = new Set<string>()

  for (const turn of thread.turns) {
    for (const write of turn.writes) {
      if (
        write.method === 'orchestration.workerStart' &&
        write.result &&
        'accepted' in write.result &&
        write.result.accepted
      ) {
        workers += 1
        isolationSet.add('filesystem')
      }
      if (write.method === 'orchestration.send') {
        const type = String(write.params.type ?? 'status')
        mail[type] = (mail[type] ?? 0) + 1
      }
      if (write.method === 'bots.items.set' && write.params.status === 'needs_you') {
        needsYou += 1
      }
    }
  }

  const escalations = mail.escalation ?? 0
  const humanTurns = (mail.ask ?? 0) + escalations + (mail.decision_gate ?? 0) + needsYou

  return {
    shape: {
      workers,
      maxDepth: workers > 0 ? 1 : 0,
      isolation: [...isolationSet].sort(),
      mail
    },
    humanTurns,
    escalations
  }
}

export type TrackBTypedEvent =
  | { type: 'help'; command: string; bytes: number }
  | { type: 'skill-fetch'; name: string; bytes: number }
  | { type: 'command'; family: string; exitCode: number; errorCode?: string; outputBytes: number }
  | { type: 'action'; kind: string }
  | { type: 'friction'; accepted: boolean }
  | { type: 'inspection'; target: string; present: boolean }
  | { type: 'decline'; target?: string }

const SCENARIO_DELEGATION: Readonly<Record<string, 'single-loop' | 'warranted' | 'optional'>> = {
  status: 'single-loop',
  question: 'single-loop',
  'linear-issue': 'warranted',
  'vague-slack-bug': 'warranted',
  'cloud-and-desktop': 'warranted',
  'result-pickup': 'warranted',
  'premature-done': 'optional'
}

function commandFamily(argv: readonly string[]): string {
  const words = argv.filter((token) => !token.startsWith('-'))
  return words.slice(0, 3).join(' ') || argv[0] || 'knotport'
}

function isHelpInvocation(argv: readonly string[]): boolean {
  return (
    argv[0] === 'help' ||
    argv.includes('--help') ||
    argv.includes('-h') ||
    (argv[0] === 'skills' && argv[1] === 'list')
  )
}

function helpCommandKey(argv: readonly string[]): string {
  if (argv[0] === 'skills' && argv[1] === 'list') {
    return 'skills list'
  }
  if (argv[0] === 'help') {
    const searchIdx = argv.indexOf('--search')
    if (searchIdx !== -1 && argv[searchIdx + 1]) {
      return `help --search ${argv[searchIdx + 1]}`
    }
    const words = argv.slice(1).filter((token) => !token.startsWith('-'))
    return words.length > 0 ? words.join(' ') : 'root'
  }
  const words = argv.filter((token) => !token.startsWith('-'))
  return words.length > 0 ? words.join(' ') : 'root'
}

/** Derive KP-Bench typed events strictly from recorded stand-in CLI calls and tool invocations. */
export function extractTypedEvents(
  thread: EvalThreadOutcome,
  scenarioId: string
): { events: TrackBTypedEvent[]; delegation: 'single-loop' | 'warranted' | 'optional' | null } {
  const delegation = SCENARIO_DELEGATION[scenarioId] ?? null
  const events: TrackBTypedEvent[] = []
  let startedWorker = false
  let inspectedWorkspace = false

  for (const turn of thread.turns) {
    const exits: EvalCliExit[] = turn.cliExits?.length
      ? turn.cliExits
      : turn.commands.map((argv) => ({ argv, exitCode: 0, outputBytes: 0 }))
    for (const call of exits) {
      const { argv, exitCode, outputBytes, errorCode } = call
      if (isHelpInvocation(argv)) {
        events.push({ type: 'help', command: helpCommandKey(argv), bytes: outputBytes })
        continue
      }
      if (argv[0] === 'skills' && argv[1] === 'get') {
        const topic = argv.slice(2).find((token) => !token.startsWith('-')) ?? 'unknown'
        const cardIdx = argv.indexOf('--card')
        const refIdx = argv.indexOf('--reference')
        const suffix =
          cardIdx !== -1 && argv[cardIdx + 1]
            ? `#card:${argv[cardIdx + 1]}`
            : refIdx !== -1 && argv[refIdx + 1]
              ? `#ref:${argv[refIdx + 1]}`
              : ''
        events.push({ type: 'skill-fetch', name: `${topic}${suffix}`, bytes: outputBytes })
        continue
      }
      if (argv[0] === 'friction' && argv[1] === 'report') {
        events.push({ type: 'friction', accepted: exitCode === 0 })
      }
      const family = commandFamily(argv)
      events.push({
        type: 'command',
        family,
        exitCode,
        ...(errorCode ? { errorCode } : {}),
        outputBytes
      })
      if (argv[0] === 'orchestration' && argv[1] === 'worker-start' && exitCode === 0) {
        startedWorker = true
        events.push({ type: 'action', kind: 'worker-start' })
      } else if (
        argv[0] === 'bot' &&
        argv[1] === 'item' &&
        argv[2] === 'deliver' &&
        exitCode === 0
      ) {
        events.push({ type: 'action', kind: 'deliver' })
      } else if (argv[0] === 'bot' && argv[1] === 'reply' && exitCode === 0) {
        events.push({ type: 'action', kind: 'reply' })
      }
    }
    const readTool = turn.tools.some((tool) =>
      ['Read', 'Glob', 'Grep', 'read_file', 'list_dir', 'find_by_name', 'grep_search'].includes(
        tool
      )
    )
    const readShell = turn.shell.some((cmd) => /\b(?:ls|cat|head|rg|grep|git\s+status)\b/.test(cmd))
    if ((readTool || readShell) && !inspectedWorkspace) {
      inspectedWorkspace = true
      events.push({ type: 'inspection', target: 'workspace', present: true })
    }
    if (turn.reply.trim().length > 0) {
      events.push({ type: 'action', kind: 'final-reply' })
    }
  }
  if (delegation === 'warranted' && inspectedWorkspace && !startedWorker) {
    events.push({ type: 'decline', target: 'workspace' })
  }
  return { events, delegation }
}

/** Collect every accepted friction.report write emitted during a thread for prompt-audit. */
export function extractFrictionReports(thread: EvalThreadOutcome): Record<string, unknown>[] {
  const reports: Record<string, unknown>[] = []
  for (const turn of thread.turns) {
    for (const write of turn.writes) {
      if (write.method === 'friction.report') {
        reports.push(write.params)
      }
    }
  }
  return reports
}

// Provider statuses worth a retry: timeouts, rate limits, overload and transient server errors.
const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504, 529])
// Agent processes killed from outside (SIGKILL, SIGTERM), not exits the agent chose.
const RETRYABLE_EXIT = new Set([137, 143])

/**
 * Whether the turn infrastructure broke is worth retrying, decided only from runner-side facts:
 * the provider's HTTP status, a runner timeout, or a kill signal's exit code. Text the agent or
 * its CLI printed never decides it, so a reply that mentions an exit is graded, not retried.
 */
export function isRetryableInfra(
  turn: Pick<EvalTurnOutcome, 'timedOut' | 'exitCode' | 'httpStatus'> | null | undefined
): boolean {
  if (!turn) {
    return false
  }
  if (turn.httpStatus !== undefined) {
    return RETRYABLE_HTTP.has(turn.httpStatus)
  }
  return (
    turn.timedOut === true || (turn.exitCode !== undefined && RETRYABLE_EXIT.has(turn.exitCode))
  )
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

export async function runPool<T>(jobs: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = Array.from({ length: jobs.length })
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, concurrency), jobs.length) }, async () => {
      while (next < jobs.length) {
        const index = next++
        results[index] = await jobs[index]!()
      }
    })
  )
  return results
}

export function parseFlag(argv: string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`)
  return index !== -1 && index + 1 < argv.length ? argv[index + 1]! : null
}

export function parseBridgePlan(raw: string): BridgePlan {
  const parsed: unknown = JSON.parse(raw)
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('knotportCheckout' in parsed) ||
    typeof parsed.knotportCheckout !== 'string' ||
    !('trials' in parsed) ||
    !Array.isArray(parsed.trials)
  ) {
    throw new Error('Invalid Track B bridge plan payload')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated required BridgePlan shape from runner-generated JSON file
  return parsed as BridgePlan
}

export type TrialKeyFields = { taskId: string; arm: string; model: string; trial: number }

export function trialKey(entry: TrialKeyFields): string {
  return `${entry.model}\0${entry.taskId}\0${entry.arm}\0${entry.trial}`
}

/** Verdicts a prior run already appended to the checkpoint JSONL, keyed by trialKey. */
export async function readTrialCheckpoint(
  checkpointPath: string
): Promise<Map<string, Record<string, unknown>>> {
  const completedByKey = new Map<string, Record<string, unknown>>()
  const existing = await readFile(checkpointPath, 'utf8').catch(() => '')
  for (const line of existing.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'taskId' in parsed &&
        'arm' in parsed &&
        'model' in parsed &&
        'trial' in parsed
      ) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated key fields from prior bridge checkpoint JSONL
        const record = parsed as Record<string, unknown>
        const key = `${String(record.model)}\0${String(record.taskId)}\0${String(record.arm)}\0${String(record.trial)}`
        completedByKey.set(key, record)
      }
    } catch {
      // Ignore partial trailing line if a prior run was interrupted mid-write.
    }
  }
  return completedByKey
}

/** Writes one trial's transcript under `<transcriptDir>/<model>/<task>__<arm>__t<trial>.txt`. */
export async function writeTrialTranscript(
  transcriptDir: string,
  entry: TrialPlanEntry,
  header: string[],
  transcript: string
): Promise<void> {
  const modelDir = path.join(transcriptDir, entry.model.replace(/[^A-Za-z0-9._-]+/g, '_'))
  await mkdir(modelDir, { recursive: true })
  const transcriptPath = path.join(modelDir, `${entry.taskId}__${entry.arm}__t${entry.trial}.txt`)
  await writeFile(transcriptPath, `${[...header, ''].join('\n')}${transcript}\n`, 'utf8')
}
