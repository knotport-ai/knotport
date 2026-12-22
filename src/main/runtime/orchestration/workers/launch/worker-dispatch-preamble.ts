import type { OrchestrationCliCommand } from './orchestration-cli-command'
import { workerProtocol } from './worker-protocol-text'
import {
  formatWorkerDispatchCriteria,
  type WorkerDispatchCriteria
} from './worker-dispatch-criteria'
import type { ConsensusIndex } from '../../../../../shared/collab/consensus-render'
import { KNOTPORT_SESSION_ADDRESS_PREFIX } from '../../../../../shared/agent-session/identity/knotport-session-address-prefix'
import { windowsSandboxCliEscalationRule } from '../../../../../shared/cli/windows-sandbox-cli-escalation'

export type PreambleParams = Omit<WorkerDispatchCriteria, 'taskSpec' | 'harnessProfile'> & {
  taskId: string
  // Dispatch ids fence completion authority across retries of one Task.
  dispatchId: string
  taskSpec: string
  /** A terminal handle, or a session's `knotport_session_id:<id>`; a terminal handle is not printed. */
  coordinatorHandle: string
  /** The paired Knotport's name when it coordinates this worker's Run from another computer. */
  coordinatedFrom?: string
  workerHandle: string
  devMode?: boolean
  // Packaged WSL uses knotport-ide; other hosts retain their existing launcher.
  cliCommand?: OrchestrationCliCommand
  // Codex's Windows sandbox account cannot read Knotport's install there (#49301).
  runsOnNativeWindows?: boolean
  // Antigravity's terminal sandbox blocks Knotport runtime metadata/socket access (#55341).
  runsInAntigravity?: boolean
  // Supply actual preflight drift only; spurious warnings train workers to ignore stale-base evidence.
  baseDrift?: {
    base: string
    behind: number
    recentSubjects: string[]
  }
  /** What this Project agreed on. Only for a worker on this computer; it never goes to a paired one. */
  activeConsensus?: ConsensusIndex
  // Prompt-returning agents should idle after completion; bare shells have no reusable agent prompt.
  workerKind?: 'prompt-returning-agent' | 'bare-shell'
  // Do not advertise delegation when depth enforcement will reject it.
  canDispatchSubWorkers?: boolean
  subDispatchAuthorized?: boolean
  subWorkersInOwnRun?: boolean
  unreadMail?: boolean
  // The Dispatch's recorded harness profile; absent keeps guided, the full process cadence.
  harnessProfile?: Parameters<typeof workerProtocol>[0]
  meterLine?: string
}

function isSessionHandle(handle: string): boolean {
  return handle.startsWith(KNOTPORT_SESSION_ADDRESS_PREFIX)
}

function windowsSandboxLine(
  cli: string,
  runsOnNativeWindows: boolean | undefined,
  runsInAntigravity: boolean | undefined
): string {
  // Antigravity gets its own closed-list BypassSandbox instruction below; avoid a second blanket escalation rule.
  return runsOnNativeWindows && !runsInAntigravity
    ? `${windowsSandboxCliEscalationRule(cli, 'worker_done')}\n`
    : ''
}

// Antigravity tries commands sandboxed first "unless mentioned otherwise"; stating the bypass up front avoids a failing turn per call.
function antigravitySandboxLine(cli: string, runsInAntigravity: boolean | undefined): string {
  if (!runsInAntigravity) {
    return ''
  }
  return `Run only these \`${cli} orchestration\` commands (\`check\`, \`ask\`, \`send\`, \`task-update\`, \`reply\`)
with the terminal sandbox bypassed (\`BypassSandbox: true\`); Antigravity's sandbox blocks Knotport runtime access.
Your role is dispatched worker. Once worker_done confirms, end the turn silently with no final message.

`
}

// Chat mail arrives directly; terminal workers need the check syntax so they never guess `check --from`.
function checkLines({
  chat,
  unreadMail,
  cli,
  workerHandle
}: {
  chat: boolean
  unreadMail?: boolean
  cli: string
  workerHandle: string
}): string {
  if (chat) {
    return unreadMail
      ? `  # Messages for this task arrive next, one at a time.

`
      : ''
  }
  const comment = unreadMail
    ? 'Messages for this task are waiting; read them'
    : 'When Knotport says you have messages, read them'
  return `  # ${comment}:
  ${cli} orchestration check --terminal ${workerHandle}

`
}

// No inference from quoted instructions, commit subjects or mail. This directive only
// selects help text. Runtime permission and nesting checks remain authoritative.
export function buildDispatchPreamble(params: PreambleParams): string {
  const cli = params.devMode ? 'knotport-dev' : (params.cliCommand ?? 'knotport')
  const chat = isSessionHandle(params.workerHandle)
  const authorized =
    params.subDispatchAuthorized ?? /^Allow sub-dispatch\.\r?(?:\n|$)/.test(params.taskSpec)
  const helpers = authorized && params.canDispatchSubWorkers
  // Never print a second terminal handle: workers have used it as their own --from.
  const coordinator = params.coordinatedFrom
    ? `Coordinator on ${params.coordinatedFrom}: ${params.coordinatorHandle}`
    : isSessionHandle(params.coordinatorHandle)
      ? `Coordinator: ${params.coordinatorHandle}`
      : 'Mail defaults to your coordinator.'
  const terminal = chat
    ? ''
    : params.workerKind === 'bare-shell'
      ? 'Exit the shell after completion.'
      : 'Do not exit the shell.'
  const guidance = helpers
    ? `=== SUB-DISPATCH ===
${params.subWorkersInOwnRun ? 'Create your own Run first. ' : ''}${cli} skills get knotport-orchestration
Depth capped. Answer helpers. Wait for all to settle before worker_done. Name failures.`
    : 'No helpers or subagents (your context is the budget here).'
  const criteria = formatWorkerDispatchCriteria(params)
  const platform =
    windowsSandboxLine(cli, params.runsOnNativeWindows, params.runsInAntigravity) +
    antigravitySandboxLine(cli, params.runsInAntigravity) +
    checkLines({ chat, unreadMail: params.unreadMail, cli, workerHandle: params.workerHandle })
  const header = `You are working inside Knotport, a multi-agent IDE. You are a dispatched worker.
${coordinator}
Your task ID is: ${params.taskId}
${workerProtocol(params.harnessProfile)}
${params.meterLine?.trim() ? `${params.meterLine.replace(/\s+/g, ' ').trim()}\n` : ''}${criteria}${terminal ? `${terminal}\n` : ''}${platform ? `${platform.trimEnd()}\n` : ''}${cli} orchestration send --from ${params.workerHandle} --type worker_done --subject 'Status' --body 'Summary' --task-id ${params.taskId} --dispatch-id ${params.dispatchId} --outcome succeeded
${guidance}`
  const drift =
    params.baseDrift && params.baseDrift.behind > 0 ? buildDriftSection(params.baseDrift) : ''
  const consensus = buildConsensusSection(cli, params.activeConsensus)
  return `${header}${drift}${consensus}\n\n=== TASK ===\n${params.taskSpec}`
}

function buildConsensusSection(cli: string, consensus: ConsensusIndex | undefined): string {
  if (!consensus || consensus.lines.length === 0) {
    return ''
  }
  const more =
    consensus.more > 0
      ? `\n${consensus.more} more; use ${cli} collab consensus read --search '...'`
      : ''
  return `

--- ACTIVE CONSENSUS ---
${consensus.lines.join('\n')}${more}
If your task conflicts with one of these, do not work around it:
${cli} collab consensus challenge <id> --because '...'

---`
}

function buildDriftSection(drift: NonNullable<PreambleParams['baseDrift']>): string {
  const subjects = drift.recentSubjects.map((s) => `  - ${s}`).join('\n')
  return `

--- BASE DRIFT ---
Your worktree HEAD is ${drift.behind} commits behind ${drift.base}. The 5 most recent
subjects on ${drift.base} NOT in your worktree:
${subjects}

If any look relevant to your task, either pull them in (\`git pull --rebase
${drift.base}\` or equivalent) or escalate to the coordinator before starting.

---`
}
