// Live Track B trial bridge: executes real counterbalanced orchestration-eval trials against
// Knotport's stand-in host with bounded concurrency, strict heldOut exclusion, real token/cache
// extraction, and immutable end-state grading.
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { prepareStandIn } from '../bot-automation-eval/bot-automation-eval-host'
import { installGitPushGuard } from './bot-orchestration-eval-checkout'
import { runBotThread, type EvalThreadOutcome } from './bot-orchestration-eval-conversation'
import {
  brokenTurnIndex,
  gradeThread,
  infrastructureFailure
} from './bot-orchestration-eval-grading'
import { agentVersion } from './bot-orchestration-eval-report'
import { ALL_ORCHESTRATION_SCENARIOS } from './bot-orchestration-eval-scenarios'
import {
  extractFrictionReports,
  extractOrchestrationShape,
  extractTypedEvents,
  isRetryableInfra,
  parseBridgePlan,
  parseFlag,
  readTrialCheckpoint,
  runPool,
  sleep,
  summarizeThreadUsage,
  trialKey,
  writeTrialTranscript
} from './bot-orchestration-eval-track-b-trial'

async function main(): Promise<void> {
  // Every trial here runs a real, paid agent CLI; unit tests must use the runner's --stub mode.
  if (process.env.VITEST) {
    throw new Error('Refusing to run live Track B trials under Vitest.')
  }
  const planPath = parseFlag(process.argv.slice(2), 'plan')
  const outPath = parseFlag(process.argv.slice(2), 'out')
  if (!planPath) {
    throw new Error(
      'Usage: bot-orchestration-eval-track-b-bridge.ts --plan <plan.json> [--out <result.json>]'
    )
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

    const completedByKey =
      plan.resume && plan.checkpointPath
        ? await readTrialCheckpoint(plan.checkpointPath)
        : new Map<string, Record<string, unknown>>()
    if (completedByKey.size > 0) {
      process.stderr.write(
        `[track-b-live] resumed ${completedByKey.size}/${plan.trials.length} completed trial(s) from checkpoint (concurrency=${concurrency})\n`
      )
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
          ownerCheckouts: scenario.ownerCheckouts,
          timeoutMs
        })
        durationMs = Date.now() - startedAt
        infra = infrastructureFailure(thread)
        const brokenTurn = thread.turns[brokenTurnIndex(thread)]
        if (!infra || attempt === maxRetries || !isRetryableInfra(brokenTurn)) {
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
      const failures = infra
        ? [`infrastructure: ${infra}`]
        : gradeThread(finalThread, scenario.checks)
      const pass = !infra && failures.length === 0
      const { usage, providerCostUsd } = summarizeThreadUsage(finalThread, entry.agent)
      const { shape, humanTurns, escalations } = extractOrchestrationShape(finalThread)
      const { events, delegation } = extractTypedEvents(finalThread, entry.scenarioId)
      const frictionReports = extractFrictionReports(finalThread)

      if (plan.transcriptDir) {
        const header = [
          `# step=${entry.step} task=${entry.taskId} scenario=${entry.scenarioId} arm=${entry.arm} agent=${entry.agent} model=${entry.model} trial=${entry.trial}`,
          `# pass=${String(pass)} durationMs=${durationMs} retries=${retries} infra=${infra ?? 'none'}`,
          `# failures=${failures.length > 0 ? failures.join(' | ') : 'none'}`,
          `# usage=${JSON.stringify(usage)} providerCostUsd=${String(providerCostUsd)}`
        ]
        await writeTrialTranscript(plan.transcriptDir, entry, header, finalThread.transcript)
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
        shape,
        events,
        delegation,
        frictionReports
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
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
  )
  process.exitCode = 1
})
