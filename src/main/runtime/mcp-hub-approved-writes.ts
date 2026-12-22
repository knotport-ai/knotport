// The approved writes of attached agents that don't run as one of the host's own methods. The asking
// agent's connection and grant are looked up again here: the owner may have removed either since.
import { APPLE_PERFORM_METHOD } from '../../shared/mcp-hub/hub-apple-tools'
import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import { appleRoute } from '../apple-events/apple-route'
import type { ApprovedWriteHost } from '../context-adapters/approved-write-host'
import type { ContextIndexDb } from '../context-adapters/context-index-db'
import { getContextAdapterRuntime } from '../context-adapters/context-adapter-runtime'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import { runHubApple } from '../mcp-hub/hub-apple'
import { HUB_PROXY_CALL_METHOD } from '../mcp-hub/hub-host-mcp-proxy'
import type { ExternalClient } from '../mcp-hub/external-client-store'
import type { KnotportRuntimeService } from './knotport-runtime'
import { hubHostMcpOf } from './mcp-hub-host-mcp-runtime'

function askingClient(db: ContextIndexDb, request: WriteApprovalRequest): ExternalClient {
  const client = db.externalClients
    .list()
    .find(({ id }) => externalClientPrincipalKey(id) === request.botId)
  if (request.principalType !== 'external_client' || !client) {
    throw new Error('The agent that asked is no longer attached to Knotport.')
  }
  return client
}

type Replayers = NonNullable<ApprovedWriteHost['replayers']>
type Assert = (request: WriteApprovalRequest) => void

/** `assertApproved` holds each to the stored, approved call. */
export function hubApprovedWrites(
  runtime: KnotportRuntimeService,
  assertApproved: Assert
): Replayers {
  const replayer =
    (
      run: (
        client: ExternalClient,
        params: Record<string, unknown>,
        request: WriteApprovalRequest,
        db: ContextIndexDb
      ) => Promise<unknown>
    ) =>
    async (request: WriteApprovalRequest): Promise<unknown> => {
      assertApproved(request)
      const { indexDb } = getContextAdapterRuntime()
      const params = Object.fromEntries(Object.entries(request.replay?.params ?? {}))
      return run(askingClient(indexDb, request), params, request, indexDb)
    }
  return {
    [APPLE_PERFORM_METHOD]: replayer((client, params, request, db) =>
      runHubApple(appleRoute(runtime), db, client, params, request.id)
    ),
    [HUB_PROXY_CALL_METHOD]: replayer((client, params, request, db) =>
      hubHostMcpOf(runtime).replay(client, db.grants.find(request.botId, 'host_mcp'), params)
    )
  }
}
