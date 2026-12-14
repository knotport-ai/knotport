import { ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY } from '../../../../../../../shared/orchestration/orchestration-runtime-capabilities'
import type { KnotportRuntimeService } from '../../../../../knotport-runtime'
import type { OrchestrationDb } from '../../../../../orchestration/db/orchestration-db'
import { getRemoteDispatch } from '../../../../../orchestration/db/remote-owned/remote-dispatch-records'
import { getRemoteRunLink } from '../../../../../orchestration/db/remote-owned/remote-run-links'

import { OrchestrationError } from '../../../../../orchestration/orchestration-error'
import {
  createPendingWorkerLaunchReceipt,
  formatDroppedRetryLaunchWarning,
  joinWorkerStartWarnings,
  resolveFederatedWorkerLaunchPreferences,
  type OrchestrationWorkerLaunchReceipt
} from './launch/worker-launch-preferences'
import { parseRecordedWorkerLaunchOptions } from './launch/recorded-worker-launch-options'
import {
  retryWorkspaceGoneError,
  translateRemoteRetryWorkspaceError
} from './worker-start-selector-refusal'
import { matchesRetriedAgent, inheritRemoteRetryWorktree } from './worker-retry-remote-worktree'
import { isWorkspaceNamingDataError } from './legacy-workspace-naming-error'
import type { WorkerStartInput } from './worker-start-input'

export type RetryLaunchRuntime = Partial<
  Pick<
    KnotportRuntimeService,
    'resolveOrchestrationAgentLauncher' | 'resolveOrchestrationWorkerServer'
  >
>

type RetryWorkspaceOptions = Pick<
  WorkerStartInput,
  'worktree' | 'repo' | 'name' | 'baseBranch' | 'displayName' | 'comment' | 'setup'
> & { inheritedWorktree?: true }

const REMOTE_LAUNCH_PREFERENCE_MESSAGE =
  /launch-time model selection|only supports --model and --effort in Chat mode|needs a provider\/id model|does not support effort|requested launch preferences|^--effort requires --model\.$/

/** Rehydrates `--worktree`, `--agent`, `--model`, and `--effort` from a retried Dispatch when `--terminal` is absent. */
export async function withRetryWorkerLaunchDefaults<
  T extends {
    on?: string
    worktree?: string
    retryOf?: string
    terminal?: string
    agent?: string
    model?: string
    effort?: string
    name?: string
    repo?: string
    baseBranch?: string
    displayName?: string
    comment?: string
    setup?: 'run' | 'skip' | 'inherit'
    inheritedLaunchPreferences?: boolean
    inheritedWorktree?: boolean
  }
>(
  runtime: RetryLaunchRuntime,
  db: OrchestrationDb,
  taskId: string | undefined,
  params: T
): Promise<T & { inheritedLaunchPreferences?: boolean; inheritedWorktree?: boolean }> {
  if (!params.retryOf || params.terminal) {
    return params
  }
  const priorContext = db.getDispatchContextById(params.retryOf)
  if (!priorContext) {
    const remotePrior = getRemoteDispatch(db, params.retryOf)
    if (!remotePrior || (taskId !== undefined && remotePrior.task_id !== taskId)) {
      return params
    }
    const agent = params.agent ?? remotePrior.agent ?? undefined
    const inherited =
      params.worktree === undefined
        ? await inheritRemoteRetryWorktree(runtime, params.retryOf, params.on, {
            environmentId: remotePrior.environment_id,
            worktreeId: remotePrior.worktree_id,
            recordedName: getRemoteRunLink(db, remotePrior.conversation_id)?.server_name,
            peerResolvesMissing: true
          })
        : {}
    if (agent === params.agent && inherited.worktree === undefined) {
      return params
    }
    return { ...params, ...(agent !== undefined ? { agent } : {}), ...inherited }
  }
  if (taskId !== undefined && priorContext.task_id !== taskId) {
    return params
  }
  const priorWorker = db.getWorkerDispatch(params.retryOf)
  if (!priorWorker) {
    if (params.worktree === undefined && !params.on) {
      throw retryWorkspaceGoneError(params.retryOf)
    }
    return params
  }
  const prior = parseRecordedWorkerLaunchOptions(priorWorker.start_options)
  const federatedPrior = db.getFederatedDispatch(params.retryOf)
  let inherited: RetryWorkspaceOptions = {}
  if (params.worktree === undefined) {
    if (federatedPrior) {
      inherited = await inheritRemoteRetryWorktree(runtime, params.retryOf, params.on, {
        environmentId: federatedPrior.environment_id,
        worktreeId: federatedPrior.remote_worktree_id ?? priorWorker.worktree_id,
        recordedName: federatedPrior.environment_name
      })
    } else if (!params.on) {
      const priorWorktreeId = priorWorker.worktree_id ?? prior.resolvedWorktreeId
      if (priorWorktreeId) {
        inherited = { worktree: `id:${priorWorktreeId}`, inheritedWorktree: true }
      } else if (
        prior.newWorkspace &&
        priorWorker.state === 'failed' &&
        priorWorker.stage === 'worktree_create' &&
        isWorkspaceNamingDataError(priorWorker.last_error)
      ) {
        // Historical catalog failures happened before Git created a workspace or branch.
        inherited = {
          worktree: prior.newWorkspace.worktree,
          repo: params.repo ?? prior.newWorkspace.repo,
          name: params.name ?? prior.newWorkspace.name,
          baseBranch: params.baseBranch ?? prior.newWorkspace.baseBranch,
          displayName: params.displayName ?? prior.newWorkspace.displayName,
          comment: params.comment ?? prior.newWorkspace.comment,
          setup: params.setup ?? prior.newWorkspace.setup
        }
      } else {
        throw retryWorkspaceGoneError(params.retryOf)
      }
    }
  }
  const agent = params.agent ?? prior.agent
  const sameAgent = matchesRetriedAgent(runtime, Boolean(params.on), agent, prior)
  const callerSpecifiedPreferences = params.model !== undefined || params.effort !== undefined
  const inheritPreferences =
    !callerSpecifiedPreferences && sameAgent && Boolean(prior.model || prior.effort)
  if (agent === params.agent && !inheritPreferences && inherited.worktree === undefined) {
    return params
  }
  return {
    ...params,
    ...inherited,
    ...(agent !== undefined ? { agent } : {}),
    ...(inheritPreferences && prior.model !== undefined ? { model: prior.model } : {}),
    ...(inheritPreferences && prior.effort !== undefined ? { effort: prior.effort } : {}),
    ...(inheritPreferences ? { inheritedLaunchPreferences: true } : {})
  }
}

export async function prepareRemoteOwnedRetryLaunch<
  T extends {
    agent?: string
    model?: string
    effort?: string
    worktree?: string
    inheritedLaunchPreferences?: boolean
  }
>(
  params: T,
  serverName: string,
  supportsLaunchPreferences: () => Promise<boolean>
): Promise<{ params: T; warning?: string }> {
  if (!params.model && !params.effort) {
    return { params }
  }
  const capabilities = (await supportsLaunchPreferences())
    ? [ORCHESTRATION_WORKER_LAUNCH_PREFERENCES_RUNTIME_CAPABILITY]
    : []
  const createsWorktree = params.worktree === 'new-top-level' || params.worktree === 'new-child'
  try {
    const plan = resolveFederatedWorkerLaunchPreferences({
      params,
      createsWorktree,
      capabilities,
      serverName
    })
    return {
      params: { ...params, model: plan.model, effort: plan.effort },
      ...(plan.warning ? { warning: plan.warning } : {})
    }
  } catch (error) {
    if (error instanceof OrchestrationError) {
      throw new OrchestrationError(error.code, error.message, { effectsApplied: false })
    }
    throw error
  }
}

export async function callRemoteStartWithRetryLaunchFallback<T>(args: {
  inherited?: boolean
  retryWorktree?: {
    inheritedWorktree?: boolean
    retryOf?: string
    worktree?: string
    effectsApplied?: boolean
  }
  model?: string
  effort?: string
  requestedLaunch?: OrchestrationWorkerLaunchReceipt
  warning?: string
  onFallback?: (dropped: {
    warning: string
    requestedLaunch: OrchestrationWorkerLaunchReceipt
  }) => void
  send: (overrides: { model: string | undefined; effort: string | undefined }) => Promise<T>
}): Promise<{
  result: T
  requestedLaunch: OrchestrationWorkerLaunchReceipt
  warning?: string
  droppedWarning?: string
}> {
  const fallbackReceipt = args.requestedLaunch ?? createPendingWorkerLaunchReceipt({ agent: null })
  const send = async (overrides: { model: string | undefined; effort: string | undefined }) => {
    try {
      return await args.send(overrides)
    } catch (error) {
      throw args.retryWorktree
        ? translateRemoteRetryWorkspaceError(error, args.retryWorktree)
        : error
    }
  }
  try {
    return {
      result: await send({ model: args.model, effort: args.effort }),
      requestedLaunch: fallbackReceipt,
      warning: args.warning
    }
  } catch (error) {
    if (!args.inherited || (!args.model && !args.effort) || !isRemoteLaunchRefusal(error)) {
      throw error
    }
    const droppedWarning = formatDroppedRetryLaunchWarning(args, error.message)
    const nextLaunch = createPendingWorkerLaunchReceipt({ agent: fallbackReceipt.requested.agent })
    args.onFallback?.({ warning: droppedWarning, requestedLaunch: nextLaunch })
    return {
      result: await send({ model: undefined, effort: undefined }),
      requestedLaunch: nextLaunch,
      warning: droppedWarning,
      droppedWarning
    }
  }
}

export function withRemoteStartWarning<T>(answer: T, warning: string | undefined): T {
  if (!warning || !answer || typeof answer !== 'object') {
    return answer
  }
  const existing =
    'warning' in answer && typeof answer.warning === 'string' ? answer.warning : undefined
  const joined = joinWorkerStartWarnings(warning, existing)
  return joined ? { ...answer, warning: joined } : answer
}

function isRemoteLaunchRefusal(error: unknown): error is OrchestrationError {
  if (!(error instanceof OrchestrationError)) {
    return false
  }
  if (
    typeof error.data === 'object' &&
    error.data !== null &&
    'dispatchId' in error.data &&
    typeof error.data.dispatchId === 'string'
  ) {
    return false
  }
  return (
    error.code === 'capability_unsupported' ||
    (error.code === 'invalid_argument' && REMOTE_LAUNCH_PREFERENCE_MESSAGE.test(error.message))
  )
}
