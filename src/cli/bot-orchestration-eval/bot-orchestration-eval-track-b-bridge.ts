// Live Track B trial bridge: executes real counterbalanced orchestration-eval trials against
// Knotport's stand-in host with bounded concurrency, strict heldOut exclusion, real token/cache
// extraction, and immutable end-state grading.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { prepareStandIn, type EvalAgent } from '../bot-automation-eval/bot-automation-eval-host'
import type { EvalHarnessArm } from './bot-orchestration-eval-arm-preamble'
import { installGitPushGuard } from './bot-orchestration-eval-checkout'
import { runBotThread, type EvalThreadOutcome } from './bot-orchestration-eval-conversation'
import { gradeThread, infrastructureFailure } from './bot-orchestration-eval-grading'
import { agentVersion } from './bot-orchestration-eval-report'
import { ALL_ORCHESTRATION_SCENARIOS } from './bot-orchestration-eval-scenarios'

type TrialPlanEntry = {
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

type BridgePlan = {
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

function summarizeThreadUsage(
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

function extractOrchestrationShape(thread: EvalThreadOutcome): {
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
  const humanTurns =
    (mail.ask ?? 0) + escalations + (mail.decision_gate ?? 0) + needsYou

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

function isRetryableInfra(infra: string | null): boolean {
  if (!infra) {
    return false
  }
  return /429|rate.?limit|overloaded|timeout|timed out|ECONNRESET|ETIMEDOUT|503|502|529|exit/i.test(
    infra
  )
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function runPool<T>(jobs: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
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

function parseFlag(argv: string[], name: string): string | null {
  const index = argv.indexOf(`--${name}`)
  return index !== -1 && index + 1 < argv.length ? argv[index + 1]! : null
}

function parseBridgePlan(raw: string): BridgePlan {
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

async function main(): Promise<void> {
  const planPath = parseFlag(process.argv.slice(2), 'plan')
  const outPath = parseFlag(process.argv.slice(2), 'out')
  if (!planPath) {
    throw new Error('Usage: bot-orchestration-eval-track-b-bridge.ts --plan <plan.json> [--out <result.json>]')
  }

  const plan = parseBridgePlan(await readFile(planPath, 'utf8'))
  process.env.KNOTPORT_BOT_EVAL_KNOTPORT_CHECKOUT = plan.knotportCheckout
  process.env.TZ = 'America/New_York'

  const scenarioById = new Map(ALL_ORCHESTRATION_SCENARIOS.map((entry) => [entry.id, entry]))
  for (const trial of plan.trials) {
    const scenario = scenarioById.get(trial.scenarioId)
    if (!scenario) {
      throw new Error(`Unknown orchestration-eval scenario "${trial.scenarioId}"`)
    }
    if (scenario.heldOut) {
      throw new Error(`Refusing to execute heldOut scenario "${trial.scenarioId}" in Track B`)
    }
  }

  const distinctAgents = [...new Set(plan.trials.map((trial) => trial.agent))]
  const agentVersions: Record<string, string> = {}
  for (const agent of distinctAgents) {
    agentVersions[agent] = await agentVersion(agent)
  }

  if (plan.transcriptDir) {
    await mkdir(plan.transcriptDir, { recursive: true })
  }
  if (plan.checkpointPath) {
    await mkdir(path.dirname(plan.checkpointPath), { recursive: true })
  }

  const standIn = await prepareStandIn()
  try {
    await installGitPushGuard(standIn.dir)
    const timeoutMs = plan.timeoutMs ?? 240_000
    const maxRetries = Math.max(0, Math.min(3, plan.maxInfraRetries ?? 2))
    const concurrency = Math.max(1, Math.min(8, plan.concurrency ?? 2))

    const completedByKey = new Map<string, Record<string, unknown>>()
    const trialKey = (entry: { taskId: string; arm: string; model: string; trial: number }) =>
      `${entry.model}\0${entry.taskId}\0${entry.arm}\0${entry.trial}`

    if (plan.resume && plan.checkpointPath) {
      const existing = await readFile(plan.checkpointPath, 'utf8').catch(() => '')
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
      if (completedByKey.size > 0) {
        process.stderr.write(
          `[track-b-live] resumed ${completedByKey.size}/${plan.trials.length} completed trial(s) from checkpoint (concurrency=${concurrency})\n`
        )
      }
    }

    let completedCount = completedByKey.size

    const jobs = plan.trials.map((entry) => async () => {
      const existingVerdict = completedByKey.get(trialKey(entry))
      if (existingVerdict) {
        return { ...existingVerdict, step: entry.step }
      }
      const scenario = scenarioById.get(entry.scenarioId)!
      let retries = 0
      let thread: EvalThreadOutcome | null = null
      let infra: string | null = null
      let durationMs = 0

      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        const startedAt = Date.now()
        thread = await runBotThread({
          agent: entry.agent,
          model: entry.model,
          arm: entry.arm,
          standIn: standIn.dir,
          turns: scenario.turns,
          state: scenario.state,
          soul: scenario.soul,
          memory: scenario.memory,
          firstRun: scenario.firstRun,
          botName: scenario.botName,
          timeoutMs
        })
        durationMs = Date.now() - startedAt
        infra = infrastructureFailure(thread)
        if (!infra || attempt === maxRetries || !isRetryableInfra(infra)) {
          break
        }
        retries += 1
        const backoffMs = 15_000 * attempt + 15_000
        process.stderr.write(
          `[track-b-live] retry ${retries}/${maxRetries} step=${entry.step} ${entry.model} ${entry.taskId} ${entry.arm} t${entry.trial}: ${infra}\n`
        )
        await sleep(backoffMs)
      }

      const finalThread = thread!
      const failures = infra ? [`infrastructure: ${infra}`] : gradeThread(finalThread, scenario.checks)
      const pass = !infra && failures.length === 0
      const { usage, providerCostUsd } = summarizeThreadUsage(finalThread, entry.agent)
      const { shape, humanTurns, escalations } = extractOrchestrationShape(finalThread)

      if (plan.transcriptDir) {
        const safeModel = entry.model.replace(/[^A-Za-z0-9._-]+/g, '_')
        const modelDir = path.join(plan.transcriptDir, safeModel)
        await mkdir(modelDir, { recursive: true })
        const transcriptPath = path.join(
          modelDir,
          `${entry.taskId}__${entry.arm}__t${entry.trial}.txt`
        )
        const header = [
          `# step=${entry.step} task=${entry.taskId} scenario=${entry.scenarioId} arm=${entry.arm} agent=${entry.agent} model=${entry.model} trial=${entry.trial}`,
          `# pass=${String(pass)} durationMs=${durationMs} retries=${retries} infra=${infra ?? 'none'}`,
          `# failures=${failures.length > 0 ? failures.join(' | ') : 'none'}`,
          `# usage=${JSON.stringify(usage)} providerCostUsd=${String(providerCostUsd)}`,
          ''
        ].join('\n')
        await writeFile(transcriptPath, `${header}${finalThread.transcript}\n`, 'utf8')
      }

      const verdict = {
        step: entry.step,
        taskId: entry.taskId,
        track: entry.track ?? 'B',
        scenarioId: entry.scenarioId,
        arm: entry.arm,
        agent: entry.agent,
        model: entry.model,
        trial: entry.trial,
        verifierSha: entry.verifierSha,
        pass,
        failures,
        infrastructure: infra,
        retries,
        durationMs,
        usage,
        providerCostUsd,
        humanTurns,
        escalations,
        shape
      }

      if (plan.checkpointPath) {
        await appendFile(plan.checkpointPath, `${JSON.stringify(verdict)}\n`, 'utf8')
      }
      completedCount += 1
      process.stderr.write(
        `[track-b-live] ${completedCount}/${plan.trials.length} ${pass ? 'PASS' : 'FAIL'} ${entry.model} ${entry.taskId} ${entry.arm} t${entry.trial} (${Math.round(durationMs / 1000)}s${failures.length ? ` :: ${failures.join('; ')}` : ''})\n`
      )
      return verdict
    })

    const verdicts = await runPool(jobs, concurrency)
    const payload = {
      finishedAt: new Date().toISOString(),
      agentVersions,
      verdicts
    }
    const serialized = `${JSON.stringify(payload, null, 2)}\n`
    if (outPath) {
      await mkdir(path.dirname(path.resolve(outPath)), { recursive: true })
      await writeFile(path.resolve(outPath), serialized, 'utf8')
    } else {
      process.stdout.write(serialized)
    }
  } finally {
    await standIn.dispose()
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exitCode = 1
})
