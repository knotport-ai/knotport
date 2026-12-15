import { createHash } from 'node:crypto'
import type { RpcContext } from '../../../rpc/core'
import type { RuntimeStore } from '../../../construction/runtime-store-contract'
import type { KnotportRuntimeService } from '../../../knotport-runtime'
import type { OrchestrationDb } from '../../db/orchestration-db'
import type { DispatchContextRow } from '../../db/orchestration-records'
import { z } from 'zod'
import { githubBrokerScopeForRepo } from '../../../../security/github-broker-scope'
import {
  delegatedGithubWorkerAuthority,
  type GithubWorkerAuthority,
  type GithubWorkerRepository
} from '../../../../security/github-worker-grant'
import { botOwnerGithubDelegation } from '../../../../security/github-bot-owner-turn'
import { sessionCapabilityTokens } from '../../../../security/session-capability-token'
import { isSessionTainted } from '../../../../security/taint-policy'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const recordedScope = z.object({
  source: z.enum(['desktop', 'delegated']),
  repoId: z.string().min(1),
  binding: z.string().regex(/^[a-f0-9]{64}$/)
})
type RecordedScope = z.infer<typeof recordedScope>

export type GithubWorkerInitiator =
  | { source: 'desktop' }
  | {
      source: 'delegated'
      scope: { repository: string; account?: string; repoId?: string }
      isCurrent: () => boolean
    }

type RepoStoreSource = { requireStore: () => Pick<RuntimeStore, 'getRepoForHost'> }

const revokedScopes = new WeakMap<OrchestrationDb, Set<string>>()
const liveDelegations = new WeakMap<OrchestrationDb, Map<string, () => boolean>>()

export type GithubWorkerRpcCaller = Pick<
  RpcContext,
  | 'caller'
  | 'callerScope'
  | 'agentPrincipal'
  | 'orchestrationCaller'
  | 'agentBrokerChannel'
  | 'pairedOwnerExecution'
>

export function githubWorkerInitiator(
  ctx: GithubWorkerRpcCaller
): GithubWorkerInitiator | undefined {
  if (ctx.callerScope && ctx.callerScope.kind !== 'owner') {
    return undefined
  }
  if (ctx.orchestrationCaller?.kind === 'peer') {
    return undefined
  }
  if (ctx.caller?.kind === 'desktop' && !ctx.agentPrincipal && !ctx.orchestrationCaller) {
    return { source: 'desktop' }
  }
  const parent = ctx.agentPrincipal
  if (
    !ctx.agentBrokerChannel ||
    ctx.caller?.kind !== 'agent-session' ||
    !parent ||
    parent.actsFor !== 'owner' ||
    parent.tainted ||
    isSessionTainted(parent.sessionId)
  ) {
    return undefined
  }
  const current = (check: () => boolean) => () =>
    !sessionCapabilityTokens.expiredOrRevoked(parent) &&
    !isSessionTainted(parent.sessionId) &&
    check()
  const bot = parent.principalKind === 'bot' ? botOwnerGithubDelegation(parent) : undefined
  if (bot) {
    return { source: 'delegated', scope: bot.scope, isCurrent: current(bot.isCurrent) }
  }
  const worker =
    parent.principalKind === 'worker' ? delegatedGithubWorkerAuthority(parent) : undefined
  if (worker) {
    return { source: 'delegated', scope: worker.repository, isCurrent: current(worker.isCurrent) }
  }
  return undefined
}

function readScope(db: OrchestrationDb, dispatchId: string): RecordedScope | undefined {
  const worker = db.getWorkerDispatch(dispatchId)
  if (!worker) {
    return undefined
  }
  try {
    const options: unknown = JSON.parse(worker.start_options)
    if (options && typeof options === 'object' && 'githubWorkerScope' in options) {
      return recordedScope.safeParse(options.githubWorkerScope).data
    }
  } catch {
    // Older or unreadable rows carry no GitHub authority.
  }
  return undefined
}

function repoScope(runtime: RepoStoreSource, repoId: string) {
  try {
    const repo = runtime.requireStore().getRepoForHost?.(repoId, LOCAL_EXECUTION_HOST_ID)
    const scope = githubBrokerScopeForRepo(repo)
    return scope && { repoId, repository: scope.repository, account: scope.account }
  } catch {
    return undefined
  }
}

function repositoryBinding(repo: GithubWorkerRepository): string {
  return createHash('sha256')
    .update(JSON.stringify([repo.repoId, repo.repository, repo.account]))
    .digest('hex')
}

export async function scopeGithubWorkerStart(
  runtime: RepoStoreSource & Pick<KnotportRuntimeService, 'showRepo'>,
  db: OrchestrationDb,
  initiator: GithubWorkerInitiator | undefined,
  target: { repoId?: string; repoSelector?: string; retryOf?: string }
): Promise<RecordedScope | undefined> {
  if (!initiator) {
    return undefined
  }
  const repoId =
    target.repoId ?? (target.repoSelector && (await runtime.showRepo(target.repoSelector)).id)
  const scope = repoId ? repoScope(runtime, repoId) : undefined
  if (!scope) {
    return undefined
  }
  if (
    initiator.source === 'delegated' &&
    (!initiator.isCurrent() ||
      (initiator.scope.repoId !== undefined && initiator.scope.repoId !== scope.repoId) ||
      initiator.scope.repository !== scope.repository ||
      initiator.scope.account !== scope.account)
  ) {
    return undefined
  }
  const binding = repositoryBinding(scope)
  if (target.retryOf) {
    const prior = readScope(db, target.retryOf)
    if (
      revokedScopes.get(db)?.has(target.retryOf) ||
      prior?.binding !== binding ||
      prior.source !== initiator.source ||
      (prior.source === 'delegated' && !liveDelegations.get(db)?.get(target.retryOf)?.())
    ) {
      return undefined
    }
  }
  return { repoId: scope.repoId, source: initiator.source, binding }
}

export function retainGithubWorkerDelegation(
  db: OrchestrationDb,
  dispatchId: string,
  initiator: GithubWorkerInitiator | undefined
): void {
  if (initiator?.source !== 'delegated') {
    return
  }
  const records = liveDelegations.get(db) ?? new Map<string, () => boolean>()
  records.set(dispatchId, initiator.isCurrent)
  liveDelegations.set(db, records)
}

export function githubWorkerAuthority(
  runtime: RepoStoreSource,
  db: OrchestrationDb,
  dispatch: DispatchContextRow | undefined,
  repoId: string | undefined
): GithubWorkerAuthority | undefined {
  if (!dispatch || !repoId) {
    return undefined
  }
  const id = dispatch.id
  if (revokedScopes.get(db)?.has(id)) {
    return undefined
  }
  const scope = readScope(db, id)
  const delegation = liveDelegations.get(db)?.get(id)
  if (!scope || scope.repoId !== repoId || (scope.source === 'delegated' && !delegation)) {
    return undefined
  }
  let generation: number | undefined
  const isCurrent = (): boolean => {
    const current = db.getDispatchContextById(id)
    const target = repoScope(runtime, repoId)
    if (!target || repositoryBinding(target) !== scope.binding) {
      const revoked = revokedScopes.get(db) ?? new Set<string>()
      revoked.add(id)
      revokedScopes.set(db, revoked)
      return false
    }
    if (
      !current ||
      (current.status !== 'pending' && current.status !== 'dispatched') ||
      current.capability_revoked_at !== null ||
      db.isWorkerStopRequested(id) ||
      revokedScopes.get(db)?.has(id) ||
      (scope.source === 'delegated' && !delegation?.())
    ) {
      return false
    }
    if (current.assignee_handle) {
      const latest = db.getLatestDispatchForTerminal(
        current.assignee_handle,
        current.assignee_pane_key ?? undefined
      )
      if (
        latest?.id !== id ||
        (generation !== undefined && generation !== current.consumer_generation)
      ) {
        return false
      }
      generation = current.consumer_generation
    }
    return true
  }
  if (!isCurrent()) {
    return undefined
  }
  const repository = repoScope(runtime, repoId)
  return repository && { dispatchId: id, repository, isCurrent }
}
