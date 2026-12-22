import { createHash, randomUUID } from 'node:crypto'
import { extractGitHubWriteRepoSlug } from '../../shared/context-adapters/permission-policy'
import type { WriteApprovalReplay, WriteApprovalRequest } from '../../shared/context-adapters/types'
import { withoutCredentialFields } from '../../shared/security/credential-redaction'
import { canonicalizeJson } from '../security/mcp-schema-pin-store'
import { approvedWriteHost } from './approved-write-host'
import type { ConnectorPolicyStore } from './connector-policy-store'

type ApprovalSubject = Pick<
  WriteApprovalRequest,
  'botId' | 'connectorId' | 'accountId' | 'action' | 'payload' | 'replay'
>

/** Who is calling, never what to do: these name a live run, which an approval outlives. */
const CALLER_FIELDS: ReadonlySet<string> = new Set([
  'botToken',
  'callerSessionId',
  'callerTerminalHandle',
  'capabilityToken'
])

/** The plain JSON an approval stores: what a later read of the row gives back, byte for byte. */
function storedFields(value: Record<string, unknown>): Record<string, unknown> {
  const plain: unknown = withoutCredentialFields(JSON.parse(JSON.stringify(value)))
  return plain !== null && typeof plain === 'object'
    ? Object.fromEntries(Object.entries(plain).filter(([key]) => !CALLER_FIELDS.has(key)))
    : {}
}

export function approvalReplay(
  method: string,
  params: Record<string, unknown>
): WriteApprovalReplay {
  return { method, params: storedFields(params) }
}

/** The repository an approved GitHub write acts on. */
export function approvalTargetRepo(
  request: Pick<ApprovalSubject, 'connectorId' | 'action' | 'payload'>
): string | null {
  return request.connectorId === 'github'
    ? extractGitHubWriteRepoSlug({
        connectorId: request.connectorId,
        action: request.action,
        payload: request.payload,
        summary: ''
      })
    : null
}

/** Ids a caller mints per attempt so a provider posts once. They name the try, not the write. */
const ATTEMPT_FIELDS: ReadonlySet<string> = new Set(['writeId', 'postId'])

/** Binds an approval to who asked, which account and repository it acts on, and what it runs. */
export function approvalDigest(request: ApprovalSubject): string {
  const subject = [
    request.botId,
    request.connectorId,
    request.accountId ?? null,
    request.action,
    approvalTargetRepo(request),
    request.replay?.method ?? null,
    // Without a replay the payload is what runs.
    request.replay?.params ?? request.payload
  ]
  const bound: unknown = JSON.parse(
    JSON.stringify(subject, (key, value: unknown) => (ATTEMPT_FIELDS.has(key) ? undefined : value))
  )
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeJson(bound)))
    .digest('hex')
}

/**
 * Asks the owner to approve one write. Asking again for the same bytes while the first request
 * waits returns that one, so a model that retries never stacks cards.
 */
export function enqueueWriteApproval(
  store: ConnectorPolicyStore,
  request: Omit<WriteApprovalRequest, 'id' | 'status' | 'createdAt'>
): WriteApprovalRequest {
  const subject = {
    ...request,
    payload: storedFields(request.payload),
    ...(request.replay
      ? { replay: approvalReplay(request.replay.method, request.replay.params) }
      : {})
  }
  const digest = approvalDigest(subject)
  const waiting = store.indexDb.findPendingApproval(request.botId, digest)
  if (waiting) {
    return waiting
  }
  if (store.approvalQueue) {
    return store.approvalQueue.enqueue({ ...subject, digest })
  }
  const created: WriteApprovalRequest = {
    ...subject,
    digest,
    id: randomUUID(),
    status: 'pending',
    createdAt: Date.now()
  }
  store.indexDb.saveApprovalRequest(created)
  approvedWriteHost()?.asked(created)
  return created
}
