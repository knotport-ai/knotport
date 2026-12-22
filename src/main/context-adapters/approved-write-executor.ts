// Runs a write the owner approved: exactly the stored method and arguments, once, and only if the
// asker could still ask for it.
import { evaluateBotConnectorAccess } from '../../shared/context-adapters/permission-policy'
import type {
  ContextAccessReason,
  ContextWriteAction,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { GITHUB_BROKER_MERGE_ACTION } from '../../shared/security/github-broker-contract'
import { redactCredentials } from '../../shared/security/credential-redaction'
import type { ApprovedWriteCaller } from '../runtime/rpc/callers/rpc-caller-identity'
import type { ApprovedWriteHost } from './approved-write-host'
import type { ContextWriteResult } from './context-adapter'
import type { ContextAdapterRegistry } from './context-adapter-registry'
import { externalClientIdOf } from './connector-grant-store'
import type { ContextIndexDb } from './context-index-db'
import { approvalDigest } from './write-approval-enqueue'

export const CONNECTOR_ACT_REPLAY_METHOD = 'connector.act'

export type ApprovedWriteRequest = WriteApprovalRequest & { status: 'approved' }

export type ApprovedWriteReplayer = (
  request: ApprovedWriteRequest,
  proof: ApprovedWriteCaller
) => Promise<ContextWriteResult>

export type ApprovedWriteExecutorDeps = {
  indexDb: ContextIndexDb
  registry: ContextAdapterRegistry
  host: ApprovedWriteHost | null
  /** By replay method, for writes that can't run as a plain owner call. */
  replayers?: Readonly<Record<string, ApprovedWriteReplayer>>
}

/** The approved write didn't run, said in words the owner reads on the card. */
export class ApprovedWriteRefusal extends Error {
  constructor(
    readonly reason: Exclude<ContextAccessReason, 'allowed' | 'requires_write_approval'>,
    message: string
  ) {
    super(message)
    this.name = 'ApprovedWriteRefusal'
  }
}

const OLDER_REQUEST = 'This request was made by an older Knotport and cannot be run. Ask again.'

/** Actions only the live gates name (`google.gmail.send`); a connector adapter's own have no dot. */
function isLiveGateAction(action: string): boolean {
  return action.includes('.')
}

function refusalSentence(
  request: WriteApprovalRequest,
  reason: ApprovedWriteRefusal['reason']
): string {
  const asker = request.requesterLabel ?? 'The agent that asked'
  const connector = String(request.connectorId)
  switch (reason) {
    case 'connector_off':
      return `${asker} no longer has access to ${connector}. Nothing was done.`
    case 'write_forbidden':
      return `${asker} may only read ${connector} now. Nothing was done.`
    case 'repo_not_allowed':
      return `The repository is no longer on ${asker}'s allowlist. Nothing was done.`
    case 'account_not_allowed':
      return `${asker} may no longer use this ${connector} account. Nothing was done.`
    case 'client_revoked':
      return `${asker} was disconnected from Knotport. Nothing was done.`
    case 'approval_mismatch':
      return 'The request changed after it was asked for. Nothing was done. Ask again.'
    case 'non_owner_denied':
      return `${asker} was not acting for you. Nothing was done.`
  }
}

function refuse(request: WriteApprovalRequest, reason: ApprovedWriteRefusal['reason']): never {
  throw new ApprovedWriteRefusal(reason, refusalSentence(request, reason))
}

/** The owner may have revoked something between the ask and the approval: revoking wins. */
async function assertStillAllowed(
  request: ApprovedWriteRequest,
  { indexDb, registry, host }: ApprovedWriteExecutorDeps
): Promise<void> {
  if (request.digest !== undefined && approvalDigest(request) !== request.digest) {
    refuse(request, 'approval_mismatch')
  }
  const clientId = externalClientIdOf(request.botId)
  if (clientId !== null) {
    const client = indexDb.externalClients.get(clientId)
    if (!client || client.revokedAt !== null) {
      refuse(request, 'client_revoked')
    }
  } else if (host && !host.hasBot(request.botId)) {
    throw new ApprovedWriteRefusal(
      'connector_off',
      'The bot that asked was deleted. Nothing was done.'
    )
  }
  const grant = indexDb.grants.find(request.botId, request.connectorId)
  // Requests from before replays named principals this table may never have held.
  if (grant || request.replay) {
    const decision = evaluateBotConnectorAccess({
      botId: request.botId,
      connectorId: request.connectorId,
      mode: grant?.mode,
      allowedRepos: grant?.allowedRepos,
      allRepos: grant?.scope.allRepos,
      accounts: grant?.scope.accounts,
      accountId: request.accountId,
      operation: 'write',
      caller: { isOwner: true },
      writeAction: writeActionOf(request)
    })
    if (decision.decision === 'deny') {
      refuse(request, decision.reason)
    }
  }
  if (
    request.replay &&
    request.accountId !== undefined &&
    !(await registry.isAccountConnected(request.connectorId, request.accountId))
  ) {
    throw new ApprovedWriteRefusal(
      'account_not_allowed',
      `${request.accountId} is no longer connected on this computer. Nothing was done.`
    )
  }
}

function writeActionOf(request: WriteApprovalRequest): ContextWriteAction {
  return {
    connectorId: request.connectorId,
    accountId: request.accountId,
    action: request.action,
    payload: request.payload,
    summary: request.summary,
    idempotencyKey: request.idempotencyKey ?? request.id
  }
}

/** Some methods answer a provider's refusal instead of throwing it; the owner must not read that as done. */
function refusedAnswer(answer: unknown): string | null {
  if (answer === null || typeof answer !== 'object') {
    return null
  }
  const refused =
    ('ok' in answer && answer.ok === false) || ('success' in answer && answer.success === false)
  if (!refused) {
    return null
  }
  for (const key of ['error', 'message', 'refusal', 'reason'] as const) {
    const said: unknown = Reflect.get(answer, key)
    if (typeof said === 'string' && said) {
      return said
    }
    if (said !== null && typeof said === 'object' && 'message' in said) {
      return String(said.message)
    }
  }
  return 'The service refused it.'
}

export function approvedWriteResult(answer: unknown): ContextWriteResult {
  const refused = refusedAnswer(answer)
  if (refused !== null) {
    throw new Error(refused)
  }
  const shown = redactCredentials(answer)
  return {
    ok: true,
    data:
      shown !== null && typeof shown === 'object' && !Array.isArray(shown)
        ? Object.fromEntries(Object.entries(shown))
        : { result: shown ?? null }
  }
}

export async function executeApprovedWrite(
  request: ApprovedWriteRequest,
  deps: ApprovedWriteExecutorDeps
): Promise<ContextWriteResult> {
  await assertStillAllowed(request, deps)
  if (request.connectorId === 'github' && request.action === GITHUB_BROKER_MERGE_ACTION) {
    const { executeApprovedGithubBrokerMerge } = await import('../security/github-broker-merge.js')
    return executeApprovedGithubBrokerMerge(request)
  }
  const { replay } = request
  if (!replay) {
    const adapter = deps.registry.get(request.connectorId)
    if (isLiveGateAction(request.action)) {
      throw new Error(OLDER_REQUEST)
    }
    if (!adapter) {
      throw new Error(`Context adapter not registered: ${String(request.connectorId)}`)
    }
    return adapter.executeWrite(request.accountId ?? 'default', writeActionOf(request))
  }
  if (request.digest === undefined) {
    refuse(request, 'approval_mismatch')
  }
  const proof: ApprovedWriteCaller = {
    kind: 'approved-write',
    requestId: request.id,
    digest: request.digest,
    principalKey: request.botId
  }
  const replayer = deps.replayers?.[replay.method]
  if (replayer) {
    return replayer(request, proof)
  }
  if (!deps.host) {
    throw new Error('Knotport is still starting. Try again in a moment.')
  }
  return approvedWriteResult(
    replay.method === CONNECTOR_ACT_REPLAY_METHOD
      ? await deps.host.actAsAskingBot(replay.params, proof)
      : await deps.host.callAsOwner(replay.method, replay.params, proof)
  )
}
