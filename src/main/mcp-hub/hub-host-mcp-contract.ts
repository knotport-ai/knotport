import type { HubListedTool } from '../../shared/mcp-hub/hub-tool-result'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import type { ExternalClient } from './external-client-store'
import type { HubToolCall } from './hub-tool-call'

/** The host's other MCP servers, offered under one grant. */
export type HubHostMcp = {
  list: (client: ExternalClient, grant: ConnectorGrant | null) => Promise<HubListedTool[]>
  /** Null when no shared server has a tool of this name. */
  call: (
    client: ExternalClient,
    grant: ConnectorGrant | null,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<HubHostMcpCall | null>
}

export type HubHostMcpCall = {
  operation: 'read' | 'write'
  /** Runs the tool upstream now. */
  run: () => Promise<unknown>
  /** What an approval of a write runs. */
  call: HubToolCall
  summary: string
}
