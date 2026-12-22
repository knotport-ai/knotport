// The one hub behind both transports. It authenticates the client, offers what its grants allow,
// judges every call with the same policy as a bot's, and hands back an answer with no credential in it.
import { evaluateLiveConnectorPermission } from '../context-adapters/live-connector-policy-gate'
import { externalClientPolicyInput } from '../context-adapters/live-connector-policy-input'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import type { ConnectorPolicyStore } from '../context-adapters/connector-policy-store'
import type { ContextApprovalQueue } from '../context-adapters/context-approval-queue'
import type { ConnectorGrant } from '../context-adapters/connector-grant-row'
import { approvedWriteResult } from '../context-adapters/approved-write-executor'
import { HUB_APPROVAL_WAIT_MAX_MS, HUB_APPROVAL_WAIT_MS } from '../../shared/mcp-hub/hub-defaults'
import {
  HUB_APPROVAL_STATUS_TOOL,
  HUB_META_TOOLS,
  HUB_WHOAMI_TOOL,
  HubApprovalStatusArgs
} from '../../shared/mcp-hub/hub-meta-tools'
import { HUB_TOOL_CATALOG, hubTool } from '../../shared/mcp-hub/hub-tool-catalog'
import { hubToolGroupName, type HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { hubToolInputSchema } from '../../shared/mcp-hub/hub-tool-input-schema'
import type { HubToolSpec } from '../../shared/mcp-hub/hub-tool-spec'
import type {
  HubCallAnswer,
  HubListedTool,
  HubToolResult
} from '../../shared/mcp-hub/hub-tool-result'
import type { HubYields } from '../../shared/mcp-hub/hub-clients'
import type { ExternalClient } from './external-client-store'
import { hubToolAnswer, hubToolError } from './hub-result-redaction'
import { HubCallRefusal, hubToolCall, type HubCallFacts, type HubToolCall } from './hub-tool-call'
import { hubWhoami } from './hub-whoami'
import {
  approvalAnswer,
  argumentErrors,
  changeIt,
  hubDenial,
  HUB_CONNECTION_REMOVED
} from './hub-refusals'
import type { HubHostMcp } from './hub-host-mcp-contract'

export type McpHubDeps = HubCallFacts & {
  store: ConnectorPolicyStore & { approvalQueue: ContextApprovalQueue }
  /** Runs one of the host's methods as the owner, for this client. */
  run: (call: HubToolCall, client: ExternalClient, signal?: AbortSignal) => Promise<unknown>
  /** The groups the agent already reaches its own way, as of now, where it runs. */
  yieldsOf: (client: ExternalClient, cwd: string | null) => Promise<HubYields>
  hostMcp?: HubHostMcp
}

export type HubCallRequest = {
  clientToken: string
  name: string
  arguments?: Record<string, unknown>
  waitMs?: number
  /** Where the agent runs. */
  cwd?: string
}

const result = (value: HubToolResult): HubCallAnswer => ({ kind: 'result', result: value })

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

const yielded = (yields: HubYields, group: HubToolGroup) => {
  const entry = yields[group]
  return entry && !entry.managed ? entry : undefined
}

export class McpHubService {
  constructor(private readonly deps: McpHubDeps) {}

  private client(token: string): ExternalClient | null {
    const clients = this.deps.store.indexDb.externalClients
    const client = clients.authenticate(token)
    if (client) {
      clients.seen(client)
    }
    return client
  }

  private grant(client: ExternalClient, group: HubToolGroup): ConnectorGrant | null {
    return this.deps.store.indexDb.grants.find(externalClientPrincipalKey(client.id), group)
  }

  async listTools(clientToken: string, cwd: string | null = null): Promise<HubListedTool[]> {
    const client = this.client(clientToken)
    if (!client) {
      return []
    }
    const yields = await this.deps.yieldsOf(client, cwd)
    const offered = HUB_TOOL_CATALOG.filter((tool) => {
      const mode = this.grant(client, tool.group)?.mode ?? 'off'
      return (
        mode !== 'off' &&
        (mode !== 'read' || tool.operation === 'read') &&
        !yielded(yields, tool.group)
      )
    })
    const hostMcp = this.grant(client, 'host_mcp')
    return [
      ...HUB_META_TOOLS,
      ...offered.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: hubToolInputSchema(tool),
        annotations: {
          readOnlyHint: tool.operation === 'read',
          ...(tool.operation === 'write' ? { destructiveHint: tool.alwaysAsk === true } : {})
        }
      })),
      ...(hostMcp && hostMcp.mode !== 'off' && this.deps.hostMcp
        ? await this.deps.hostMcp.list(client, hostMcp)
        : [])
    ]
  }

  async callTool(request: HubCallRequest, signal?: AbortSignal): Promise<HubCallAnswer> {
    const client = this.client(request.clientToken)
    if (!client) {
      return result(hubToolError(HUB_CONNECTION_REMOVED))
    }
    const args = request.arguments ?? {}
    try {
      if (request.name === HUB_WHOAMI_TOOL) {
        const yields = await this.deps.yieldsOf(client, request.cwd ?? null)
        const grants = this.deps.store.indexDb.grants.list(externalClientPrincipalKey(client.id))
        return result(hubToolAnswer(hubWhoami(client, grants, yields)))
      }
      if (request.name === HUB_APPROVAL_STATUS_TOOL) {
        const parsed = HubApprovalStatusArgs.safeParse(args)
        return result(
          parsed.success
            ? await this.approvalOf(client, parsed.data.approvalId, parsed.data.waitMs, signal)
            : hubToolError(argumentErrors(parsed.error))
        )
      }
      const tool = hubTool(request.name)
      return tool
        ? result(await this.callCatalogTool(client, tool, args, request, signal))
        : await this.callHostMcp(client, request.name, args, request.waitMs, signal)
    } catch (error) {
      return result(hubToolError(messageOf(error)))
    }
  }

  async approvalStatus(
    request: { clientToken: string; approvalId: string; waitMs?: number },
    signal?: AbortSignal
  ): Promise<HubToolResult> {
    const client = this.client(request.clientToken)
    return client
      ? this.approvalOf(client, request.approvalId, request.waitMs, signal)
      : hubToolError(HUB_CONNECTION_REMOVED)
  }

  private async callCatalogTool(
    client: ExternalClient,
    tool: HubToolSpec,
    args: Record<string, unknown>,
    { waitMs, cwd }: HubCallRequest,
    signal: AbortSignal | undefined
  ): Promise<HubToolResult> {
    const own = yielded(await this.deps.yieldsOf(client, cwd ?? null), tool.group)
    if (own) {
      return hubToolError(
        `${hubToolGroupName(tool.group)} is left to this agent's own "${own.to.name}". Use that. ${changeIt(client)}`
      )
    }
    const grant = this.grant(client, tool.group)
    if (!grant || grant.mode === 'off') {
      // Judged before the arguments are looked at, so an off group says nothing about this computer.
      return this.judged(
        client,
        { group: tool.group, operation: tool.operation, summary: tool.title },
        { method: tool.method, params: {} },
        async () => null,
        waitMs,
        signal
      )
    }
    const parsed = tool.params().strict().safeParse(args)
    if (!parsed.success) {
      return hubToolError(argumentErrors(parsed.error))
    }
    const call = await hubToolCall(
      tool,
      parsed.data,
      client,
      grant.scope.accounts,
      this.deps
    ).catch((error: unknown) => {
      if (error instanceof HubCallRefusal) {
        return error
      }
      throw error
    })
    if (call instanceof HubCallRefusal) {
      return hubToolError(call.message)
    }
    return this.judged(
      client,
      {
        group: tool.group,
        operation: tool.operation,
        summary: tool.summarize({
          ...parsed.data,
          ...(call.targetRepo ? { repo: call.targetRepo } : {})
        }),
        alwaysAsk: tool.alwaysAsk === true
      },
      call,
      () => this.deps.run(call, client, signal),
      waitMs,
      signal
    )
  }

  private async callHostMcp(
    client: ExternalClient,
    name: string,
    args: Record<string, unknown>,
    waitMs: number | undefined,
    signal: AbortSignal | undefined
  ): Promise<HubCallAnswer> {
    const grant = this.grant(client, 'host_mcp')
    const upstream =
      grant && grant.mode !== 'off'
        ? await this.deps.hostMcp?.call(client, grant, name, args, signal)
        : null
    return upstream
      ? result(
          await this.judged(
            client,
            { group: 'host_mcp', operation: upstream.operation, summary: upstream.summary },
            upstream.call,
            upstream.run,
            waitMs,
            signal
          )
        )
      : { kind: 'unknownTool', message: `Unknown tool: ${name}` }
  }

  /** Every call, whatever it reaches, passes the policy here and nowhere else. */
  private async judged(
    client: ExternalClient,
    about: {
      group: HubToolGroup
      operation: 'read' | 'write'
      summary: string
      alwaysAsk?: boolean
    },
    call: HubToolCall,
    run: () => Promise<unknown>,
    waitMs: number | undefined,
    signal: AbortSignal | undefined
  ): Promise<HubToolResult> {
    const policy = evaluateLiveConnectorPermission(
      externalClientPolicyInput(client, {
        connector: about.group,
        operation: about.operation,
        actionKind: call.method,
        ...(call.accountId ? { accountId: call.accountId } : {}),
        targetRepo: call.targetRepo ?? null,
        payload: call.params,
        summary: about.summary,
        alwaysAsk: about.alwaysAsk === true,
        contextRuntime: this.deps.store,
        ...(about.operation === 'write'
          ? { replay: { method: call.method, params: call.params } }
          : {})
      })
    )
    if (policy.allowed) {
      const answer = await run()
      return hubToolAnswer(about.operation === 'write' ? approvedWriteResult(answer).data : answer)
    }
    if (policy.decision === 'requires_approval') {
      return this.approvalOf(client, policy.approvalRequest.id, waitMs, signal)
    }
    return hubToolError(
      `${hubDenial(client, about.group, policy.reason, call)} ${changeIt(client)}`
    )
  }

  private async approvalOf(
    client: ExternalClient,
    approvalId: string,
    waitMs = HUB_APPROVAL_WAIT_MS,
    signal?: AbortSignal
  ): Promise<HubToolResult> {
    const { approvalQueue } = this.deps.store
    const principalKey = externalClientPrincipalKey(client.id)
    if (approvalQueue.getRequest(approvalId)?.botId !== principalKey) {
      return hubToolError('This connection asked for no approval with that id.')
    }
    const request = await approvalQueue.waitForSettlement(
      approvalId,
      Math.min(waitMs, HUB_APPROVAL_WAIT_MAX_MS),
      signal
    )
    return request ? approvalAnswer(request) : hubToolError('That approval is gone. Ask again.')
  }
}
