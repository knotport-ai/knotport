import {
  CollaborationShareWire,
  collaborationRoute,
  type CollaborationResult
} from '../../shared/conversations/collaboration-wire'
import {
  ScopedWorkspaceRequest,
  scopeForShareAction
} from '../../shared/conversations/collaboration-workspace-wire'
import type { AccountId } from '../../shared/conversations/people'
import { formatAccountP2pEndpointId } from '../p2p/p2p-runtime'
import { collaborationFailure, type collaborationCloudClient } from './collaboration-cloud-client'
import type { CollaborationWorkspaceTransport } from './collaboration-workspace-transport'
import type { WithSyncAuth } from './people-account-ops'

/** Asks the issuer's computer to act on a share, once the service confirms the share still allows it. */
export async function runScopedWorkspaceRequest(
  input: { shareId: unknown; request: unknown },
  {
    accountId,
    call,
    isCurrent,
    transport,
    withAuth
  }: {
    accountId: AccountId
    call: ReturnType<typeof collaborationCloudClient>
    isCurrent: () => boolean
    transport: CollaborationWorkspaceTransport
    withAuth: WithSyncAuth
  }
): Promise<CollaborationResult<unknown>> {
  const { shareId } = input
  const request = ScopedWorkspaceRequest.parse(input.request)
  const read = collaborationRoute('shares.get')
  if (!read) {
    return collaborationFailure('COLLABORATION_UNAVAILABLE', 501)
  }
  const reply = await withAuth((auth) => call(auth, read, { shareId }))
  const share =
    reply.status === 'ok' && reply.value.ok
      ? CollaborationShareWire.safeParse(reply.value.value).data
      : null
  const expectedKind =
    request.action === 'run' ? 'bot' : request.action === 'publish' ? null : 'workspace'
  if (
    !share ||
    !isCurrent() ||
    share.recipientAccountId !== accountId ||
    share.state !== 'accepted' ||
    share.targetKind === 'artifact' ||
    (expectedKind !== null && share.targetKind !== expectedKind) ||
    !share.effectiveScopes.includes(scopeForShareAction(request.action))
  ) {
    return collaborationFailure('FORBIDDEN', 403)
  }
  const result = await transport.call(
    formatAccountP2pEndpointId(share.issuer.id),
    share.shareId,
    share.targetId,
    share.targetKind,
    request
  )
  return isCurrent() ? { ok: true, value: result } : collaborationFailure('ACCOUNT_CHANGED', 409)
}
