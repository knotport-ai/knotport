import {
  KNOTPORT_UNINSTALL_STEPS,
  type KnotportUninstallAgentEntry,
  type KnotportUninstallEntryState,
  type KnotportUninstallHostEntry,
  type KnotportUninstallPlan,
  type KnotportUninstallRunStepArgs,
  type KnotportUninstallStep
} from '../../../../../../shared/uninstall/knotport-uninstall-types'

export function isKnotportUninstallProblem(state: KnotportUninstallEntryState): boolean {
  return state === 'error' || state === 'needs-user'
}

export function getKnotportUninstallStepStates(
  plan: KnotportUninstallPlan,
  step: KnotportUninstallStep
): KnotportUninstallEntryState[] {
  switch (step) {
    case 'agent-hooks':
      return plan.agents.map((entry) => entry.state)
    case 'cli-command':
      return plan.cliCommand ? [plan.cliCommand.state] : []
    case 'background-service':
      return plan.backgroundService ? [plan.backgroundService.state] : []
    case 'hook-scripts':
      return plan.hookScripts ? [plan.hookScripts.state] : []
    case 'ssh-hosts':
      return plan.hosts.map((entry) => entry.state)
    case 'terminal-daemon':
      return plan.terminalDaemon ? [plan.terminalDaemon.state] : []
  }
}

export function countKnotportUninstallProblems(plan: KnotportUninstallPlan): number {
  return KNOTPORT_UNINSTALL_STEPS.flatMap((step) =>
    getKnotportUninstallStepStates(plan, step)
  ).filter(isKnotportUninstallProblem).length
}

/** Kept for a reason that can still clear (an agent that failed), not because another Knotport build uses it. */
export function countKnotportUninstallPendingKept(plan: KnotportUninstallPlan): number {
  if (plan.otherKnotportBuildName) {
    return 0
  }
  return KNOTPORT_UNINSTALL_STEPS.flatMap((step) =>
    getKnotportUninstallStepStates(plan, step)
  ).filter((state) => state === 'kept-shared').length
}

/** The scripts stay while any agent still runs them; once a retry clears the last agent they can go. */
export function shouldRemoveHookScriptsAfterAgentRetry(plan: KnotportUninstallPlan): boolean {
  return (
    plan.otherKnotportBuildName === null &&
    plan.hookScripts !== null &&
    plan.hookScripts.state !== 'removed' &&
    plan.agents.every((entry) => entry.state === 'removed' || entry.state === 'kept-shared')
  )
}

// An entry the step ran on but the returned plan no longer lists is gone from disk.
function mergeById<T extends { state: KnotportUninstallEntryState }>(
  previous: T[],
  next: T[],
  idOf: (entry: T) => string,
  only: readonly string[] | undefined
): T[] {
  const nextById = new Map(next.map((entry) => [idOf(entry), entry]))
  return previous.map((entry) => {
    const id = idOf(entry)
    if (only && !only.includes(id)) {
      return entry
    }
    return nextById.get(id) ?? { ...entry, state: 'removed' }
  })
}

function mergeSimple<T extends { state: KnotportUninstallEntryState }>(
  previous: T | null,
  next: T | null
): T | null {
  if (!previous) {
    return null
  }
  return next ?? { ...previous, state: 'removed' }
}

const agentId = (entry: KnotportUninstallAgentEntry): string => entry.agent
const hostId = (entry: KnotportUninstallHostEntry): string => entry.hostId

/** Takes only the entries the step ran on, so a backend rescan can't drop rows the user is reading. */
export function mergeKnotportUninstallStepResult(
  previous: KnotportUninstallPlan,
  next: KnotportUninstallPlan,
  { step, only }: KnotportUninstallRunStepArgs
): KnotportUninstallPlan {
  switch (step) {
    case 'agent-hooks':
      return { ...previous, agents: mergeById(previous.agents, next.agents, agentId, only) }
    case 'cli-command':
      return { ...previous, cliCommand: mergeSimple(previous.cliCommand, next.cliCommand) }
    case 'background-service':
      return {
        ...previous,
        backgroundService: mergeSimple(previous.backgroundService, next.backgroundService)
      }
    case 'hook-scripts':
      return { ...previous, hookScripts: mergeSimple(previous.hookScripts, next.hookScripts) }
    case 'ssh-hosts':
      return { ...previous, hosts: mergeById(previous.hosts, next.hosts, hostId, only) }
    case 'terminal-daemon':
      return {
        ...previous,
        terminalDaemon: mergeSimple(previous.terminalDaemon, next.terminalDaemon)
      }
  }
}

export function markKnotportUninstallStepFailed(
  plan: KnotportUninstallPlan,
  { step, only }: KnotportUninstallRunStepArgs,
  detail: string
): KnotportUninstallPlan {
  const fail = <T extends { state: KnotportUninstallEntryState; detail: string | null }>(
    entry: T
  ): T => ({ ...entry, state: 'error', detail })
  const failListed = <T extends { state: KnotportUninstallEntryState; detail: string | null }>(
    entries: T[],
    idOf: (entry: T) => string
  ): T[] => entries.map((entry) => (only && !only.includes(idOf(entry)) ? entry : fail(entry)))
  switch (step) {
    case 'agent-hooks':
      return { ...plan, agents: failListed(plan.agents, agentId) }
    case 'cli-command':
      return { ...plan, cliCommand: plan.cliCommand && fail(plan.cliCommand) }
    case 'background-service':
      return { ...plan, backgroundService: plan.backgroundService && fail(plan.backgroundService) }
    case 'hook-scripts':
      return { ...plan, hookScripts: plan.hookScripts && fail(plan.hookScripts) }
    case 'ssh-hosts':
      return { ...plan, hosts: failListed(plan.hosts, hostId) }
    case 'terminal-daemon':
      return { ...plan, terminalDaemon: plan.terminalDaemon && fail(plan.terminalDaemon) }
  }
}

/** Runs one step and folds its result into the plan; a thrown step marks its own rows as errors. */
async function runKnotportUninstallStep(
  plan: KnotportUninstallPlan,
  args: KnotportUninstallRunStepArgs,
  runStep: (args: KnotportUninstallRunStepArgs) => Promise<KnotportUninstallPlan>,
  failureDetail: string
): Promise<KnotportUninstallPlan> {
  try {
    return mergeKnotportUninstallStepResult(plan, await runStep(args), args)
  } catch (error) {
    console.error(`[uninstall] step ${args.step} failed:`, error)
    return markKnotportUninstallStepFailed(plan, args, failureDetail)
  }
}

/** Runs every step the plan has entries for, in order; one failed step doesn't stop the rest. */
export async function runKnotportUninstallSteps(
  initial: KnotportUninstallPlan,
  runStep: (args: KnotportUninstallRunStepArgs) => Promise<KnotportUninstallPlan>,
  failureDetail: string,
  onProgress: (plan: KnotportUninstallPlan, runningStep: KnotportUninstallStep | null) => void
): Promise<KnotportUninstallPlan> {
  let plan = initial
  for (const step of KNOTPORT_UNINSTALL_STEPS) {
    if (getKnotportUninstallStepStates(plan, step).length === 0) {
      continue
    }
    onProgress(plan, step)
    plan = await runKnotportUninstallStep(plan, { step }, runStep, failureDetail)
  }
  onProgress(plan, null)
  return plan
}
