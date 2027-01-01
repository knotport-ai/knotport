// Runs one benchmark thread: the real agent CLI as a bot, each turn resuming the last, the way a bot's
// Chat continues; a turn can first queue mail, so it plays the turn a worker's report wakes, or change
// the host, as one that updates between turns.
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { runProcess } from '@knotport/process-host'
import {
  parseAntigravity,
  parseClaude,
  parseCodex,
  type EvalTurnUsage
} from './bot-orchestration-eval-agent-stream'
import {
  applyArmTurnMeter,
  buildArmPreambleConfig,
  resolveEvalHarnessArm,
  tokensSpent,
  type EvalHarnessArm
} from './bot-orchestration-eval-arm-preamble'
import { isBotCreatedKickoff } from '../../shared/bot-created-kickoff'
import type { BotCodeWork } from '../../shared/bots/bot-code-work'
import type { ConnectorVerdict } from '../bot-automation-eval/bot-automation-eval-connector'
import {
  agentSessionFolder,
  childEnv,
  EVAL_BOT,
  evalAgentExecutable,
  evalFolder,
  type EvalAgent,
  type EvalHostState,
  type EvalWrite
} from '../bot-automation-eval/bot-automation-eval-host'
import {
  checkoutChanged,
  checkoutSnapshot,
  materializeCheckouts,
  withCommitHistories
} from './bot-orchestration-eval-checkout'
import { WORKBENCH_NAME } from './bot-orchestration-eval-fixtures'
import {
  placeOwnerCheckouts,
  withOwnerCheckouts,
  type OwnerCheckout,
  type OwnerCheckoutState
} from './bot-orchestration-eval-owner-checkouts'
import { cliExitsOf, readStandInLog, type EvalCliExit } from './bot-orchestration-eval-stand-in-log'
import { homeSnapshot, homeWrites } from './bot-orchestration-eval-home'
import { turnArgs } from './bot-orchestration-eval-turn-args'
import { queueMail, type SendVerdict, type StandInMessage } from './bot-orchestration-eval-mail'
import { closeFinishedWorkers, type WorkerStartVerdict } from './bot-orchestration-eval-workers'
import {
  evalTurnMessage,
  evalWorkRecord,
  evalWorkStorePath,
  seedEvalWork
} from './bot-orchestration-eval-work'

export type EvalTurn = {
  message: string
  /** Mail queued before this turn; a worker's report in it settles that worker. */
  mail?: StandInMessage[]
  /** Comes after finished workers' terminals closed on their own (the runtime's grace passed). */
  later?: true
  /** Merged over the host's state before this turn. */
  state?: Partial<EvalHostState>
}

/** A recorded write and, for a worker start or send, what the stand-in made of it. */
export type EvalRecordedWrite = EvalWrite & {
  result?: WorkerStartVerdict | SendVerdict | ConnectorVerdict | { suggested: true }
}

export type EvalTurnOutcome = {
  reply: string
  /** argv of every `knotport` call. */
  commands: string[][]
  /** Exit status and byte count of each `knotport` call recorded by the stand-in CLI. */
  cliExits?: EvalCliExit[]
  writes: EvalRecordedWrite[]
  /** Every shell command the agent ran, `knotport` or not. */
  shell: string[]
  /** Every tool call, by name (`shell` for a command); a native read or MCP call shows here only. */
  tools: string[]
  /** The owner's own CLIs (gh, linear, ...) the bot reached for, by name. */
  ownerTools: string[]
  error?: string
  /** The agent process's exit code when it failed; infrastructure is classified from this. */
  exitCode?: number
  /** Provider HTTP status the agent CLI reported for a failed request. */
  httpStatus?: number
  /** Files the turn wrote in the bot's home, outside the project checkouts. */
  homeWrites?: string[]
  /** The turn ran out of time and was killed. */
  timedOut?: true
  /** What the turn cost, as Claude reports it; Codex and Antigravity report none. */
  costUsd?: number
  /** Real token breakdown reported by the agent CLI for this turn. */
  usage?: EvalTurnUsage
  /** Wall-clock duration for this turn in milliseconds. */
  durationMs?: number
}

export type EvalThreadOutcome = {
  turns: EvalTurnOutcome[]
  /** Project checkouts whose HEAD, refs or files changed: work done in place, not in a workspace. */
  editedCheckouts: string[]
  /** What became of the owner's own checkouts, when the scenario has any. */
  ownerCheckouts?: OwnerCheckoutState[]
  transcript: string
}

// A clean checkout of the real project makes a bot's look-around realistic; each thread reads its own
// clone of it, under the fixture's display name. Every other fixture project gets a placeholder
// repository, so no listed project path is missing on disk. Read when a thread starts, not at import:
// the Track B bridge sets the checkout after this module has loaded.
export function evalCheckoutSources(
  env: NodeJS.ProcessEnv = process.env
): Record<string, string | undefined> {
  const checkout = env.KNOTPORT_BOT_EVAL_KNOTPORT_CHECKOUT || undefined
  return { knotport: checkout, [WORKBENCH_NAME]: checkout }
}

// A thread token budget shown on meters that carry budget fields; unset, only spend is shown.
function evalTokenBudget(): number {
  return Number(process.env.KNOTPORT_BOT_EVAL_TOKEN_BUDGET) || 0
}

const NOT_RUN = { reply: '', commands: [], writes: [], shell: [], tools: [], ownerTools: [] }

export async function runBotThread(input: {
  agent: EvalAgent
  standIn: string
  turns: EvalTurn[]
  state: Partial<EvalHostState>
  /** The bot's SOUL.md. */
  soul?: string
  /** The bot's MEMORY.md. */
  memory?: string
  /** A new bot's Chat: its turns carry the first-run rules until the owner's first turn. */
  firstRun?: true
  /** The bot's name, when the scenario turns on it (a bot created as "Automations"). */
  botName?: string
  /** Who does the bot's longer work; workers when absent. */
  codeWork?: BotCodeWork
  /** The owner's own checkouts, placed at these projects' paths and listed to the bot as in the app. */
  ownerCheckouts?: readonly OwnerCheckout[]
  /** Track B harness arm; defaults to KNOTPORT_HARNESS_PROFILE or 'guided'. */
  arm?: EvalHarnessArm
  /** Model override pinned per thread; defaults to KNOTPORT_BOT_EVAL_MODEL. */
  model?: string
  timeoutMs: number
}): Promise<EvalThreadOutcome> {
  const botName = input.botName ?? EVAL_BOT.name
  // The automation benchmark's home prefix, so agentSessionFolder accepts it.
  const home = await realpath(await mkdtemp(join(tmpdir(), 'knotport-bot-eval-home-')))
  try {
    await mkdir(evalFolder(home))
    await writeFile(join(home, 'SOUL.md'), input.soul ?? '')
    await writeFile(join(home, 'MEMORY.md'), input.memory ?? '')
    const repos = (input.state.repos ?? []).map((repo) =>
      isAbsolute(repo.path) ? repo : { ...repo, path: join(home, repo.path) }
    )
    // Only projects inside the scratch home; a scenario's absolute path is never touched.
    const owners = input.ownerCheckouts ?? []
    const owned = new Set(owners.map(({ project }) => project))
    const checkouts = repos.filter(
      (repo) => repo.path.startsWith(`${home}/`) && !owned.has(repo.displayName)
    )
    const readOwnerCheckouts = await placeOwnerCheckouts(owners, repos, `${home}-ws/origins`)
    await materializeCheckouts(checkouts, evalCheckoutSources())
    const before = await Promise.all(checkouts.map((repo) => checkoutSnapshot(repo.path)))
    const statePath = join(evalFolder(home), 'state.json')
    const merged: EvalHostState = {
      bots: [{ ...EVAL_BOT, agent: input.agent }],
      automations: [],
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...input.state,
      repos
    }
    // A scenario's own bots still run on this run's agent; this bot answers to its scenario's name.
    const state = {
      ...merged,
      bots: merged.bots.map((bot) => ({
        ...bot,
        agent: input.agent,
        ...(bot.id === EVAL_BOT.id ? { name: botName } : {})
      })),
      worktrees: await withCommitHistories(merged.worktrees, `${home}-ws`)
    }
    await writeFile(statePath, JSON.stringify(state))
    const readState = (): EvalHostState => JSON.parse(readFileSync(statePath, 'utf8'))
    const record = evalWorkRecord(readState, evalWorkStorePath(statePath))
    await seedEvalWork(record, state)
    const arm =
      input.arm ??
      resolveEvalHarnessArm(
        process.env.KNOTPORT_BOT_EVAL_ARM ?? process.env.KNOTPORT_HARNESS_PROFILE
      )
    const armConfig = buildArmPreambleConfig({
      arm,
      name: botName,
      agent: input.agent,
      soul: input.soul ?? null,
      memory: input.memory ?? null,
      codeWork: input.codeWork
    })
    const threadStartedAt = Date.now()
    // As in the app: the rules ride each turn until the owner's first turn has run.
    let inFirstRun = input.firstRun === true
    const turns: EvalTurnOutcome[] = []
    const transcript: string[] = []
    let sessionId: string | undefined
    const checkoutPaths = repos.map((repo) => repo.path)
    let homeBefore = await homeSnapshot(home, checkoutPaths)
    for (let turnIndex = 0; turnIndex < input.turns.length; turnIndex += 1) {
      const turn = input.turns[turnIndex]!
      const current: EvalHostState = {
        ...JSON.parse(await readFile(statePath, 'utf8')),
        ...turn.state,
        woken: turn.mail ? true : undefined
      }
      // As the runtime keys them by the message a turn answers: a wake keeps the last turn's.
      if (!current.woken) {
        current.botRequests = []
      }
      if (turn.later) {
        closeFinishedWorkers(current)
      }
      queueMail(current, turn.mail ?? [])
      await writeFile(statePath, JSON.stringify(current))
      await writeFile(join(evalFolder(home), 'log.jsonl'), '')
      const words = await evalTurnMessage(record, readState(), turn.message, turn.mail)
        .then((text) => withOwnerCheckouts(text, owners, repos))
        .catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))))
      const baseMessage =
        inFirstRun && typeof words === 'string' ? `${armConfig.firstRunRules}\n\n${words}` : words
      inFirstRun &&= isBotCreatedKickoff(turn.message)
      // A turn the harness couldn't build ends the thread as an infrastructure failure.
      if (baseMessage instanceof Error) {
        turns.push({ ...NOT_RUN, error: `harness: ${baseMessage.message}` })
        break
      }
      const activeWorkers = (current.workers ?? []).filter((w) => w.state === 'ready').length
      const message = applyArmTurnMeter(baseMessage, {
        includeMeter: armConfig.includeMeter,
        meterFields: armConfig.meterFields,
        turnNumber: turnIndex + 1,
        elapsedMs: Date.now() - threadStartedAt,
        agent: input.agent,
        activeWorkers,
        maxWorkers: 4,
        timeLimitMs: input.timeoutMs * input.turns.length,
        tokensSpent: tokensSpent(turns.map((outcome) => outcome.usage)),
        ...(evalTokenBudget() ? { tokenBudget: evalTokenBudget() } : {})
      })
      const turnStartedAt = Date.now()
      const result = await runProcess({
        program: evalAgentExecutable(input.agent),
        args: turnArgs(input.agent, armConfig.preamble, message, home, sessionId, {
          model: input.model,
          timeoutMs: input.timeoutMs,
          deniedTools: armConfig.deniedAgentTools
        }),
        cwd: home,
        env: childEnv(input.standIn, home, {
          KNOTPORT_BOT_ID: state.bots[0]?.id ?? EVAL_BOT.id,
          KNOTPORT_HARNESS_PROFILE: armConfig.skillsProfile
        }),
        stdio: ['ignore', 'pipe', 'pipe'],
        timeoutMs: input.timeoutMs
      })
      const turnDurationMs = Date.now() - turnStartedAt
      const homeAfter = await homeSnapshot(home, checkoutPaths)
      const wroteInHome = homeWrites(homeBefore, homeAfter)
      homeBefore = homeAfter
      const parsed =
        input.agent === 'claude'
          ? parseClaude(result.stdout)
          : input.agent === 'antigravity'
            ? parseAntigravity(result.stdout)
            : parseCodex(result.stdout)
      sessionId = parsed.sessionId ?? sessionId
      const log = await readStandInLog(home)
      const cliExits = cliExitsOf(log)
      turns.push({
        reply: parsed.reply,
        commands: log.flatMap((entry) => (entry.kind === 'argv' && entry.argv ? [entry.argv] : [])),
        ...(cliExits.length > 0 ? { cliExits } : {}),
        writes: log.flatMap((entry) =>
          entry.kind === 'write' && entry.method && entry.params
            ? [{ method: entry.method, params: entry.params, result: entry.result }]
            : []
        ),
        shell: parsed.shell,
        tools: parsed.tools,
        ownerTools: log.flatMap((entry) => (entry.tool ? [entry.tool] : [])),
        ...(result.code === 0
          ? {}
          : {
              error: `exit ${result.code}: ${result.stderr.slice(-300)}`,
              ...(typeof result.code === 'number' ? { exitCode: result.code } : {}),
              ...(parsed.httpStatus ? { httpStatus: parsed.httpStatus } : {})
            }),
        ...(wroteInHome.length > 0 ? { homeWrites: wroteInHome } : {}),
        ...(result.timedOut ? { timedOut: true as const } : {}),
        ...(parsed.costUsd === undefined ? {} : { costUsd: parsed.costUsd }),
        ...(parsed.usage ? { usage: parsed.usage } : {}),
        durationMs: turnDurationMs
      })
      transcript.push(`>>> ${message}`, ...parsed.steps, `<<< ${parsed.reply}`, '')
    }
    record.dispose()
    const changed = await Promise.all(
      checkouts.map((repo, index) => checkoutChanged(repo.path, before[index]!))
    )
    return {
      turns,
      editedCheckouts: checkouts
        .filter((_, index) => changed[index])
        .map((repo) => repo.displayName),
      ...(owners.length > 0 ? { ownerCheckouts: await readOwnerCheckouts() } : {}),
      transcript: transcript.join('\n')
    }
  } finally {
    await rm(home, { recursive: true, force: true })
    await rm(`${home}-ws`, { recursive: true, force: true })
    await rm(evalFolder(home), { recursive: true, force: true })
    // Kept until here: every turn resumes the session stored in it.
    await rm(agentSessionFolder(home), { recursive: true, force: true })
  }
}
