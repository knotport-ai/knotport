// Renderer calls for a resource's unlisted share links. The token is returned once, at creation;
// the list shows each link's limits and use count, never the token.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botHostTarget } from '@/lib/bot-hosts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { UnlistedTokenCreated, UnlistedTokenView } from '../../../../shared/ucp/ucp-wire'

export type ShareLinkCreateInput = {
  label?: string
  canNegotiate?: boolean
  canOrder?: boolean
  expiresInDays?: number
}

const local = () => botHostTarget(LOCAL_EXECUTION_HOST_ID)

export const ucpShareLinkRpc = {
  list: (resourceId: string): Promise<UnlistedTokenView[]> =>
    callRuntimeRpc<UnlistedTokenView[]>(local(), 'ucp.resources.tokens.list', { resourceId }),

  create: (resourceId: string, input: ShareLinkCreateInput = {}): Promise<UnlistedTokenCreated> =>
    callRuntimeRpc<UnlistedTokenCreated>(local(), 'ucp.resources.tokens.create', {
      resourceId,
      ...input
    }),

  revoke: (resourceId: string, tokenId: string): Promise<{ revoked: boolean; tokenId: string }> =>
    callRuntimeRpc<{ revoked: boolean; tokenId: string }>(local(), 'ucp.resources.tokens.revoke', {
      resourceId,
      tokenId
    })
}
