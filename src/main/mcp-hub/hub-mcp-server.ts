// The hub's MCP protocol, spoken the same over stdio and HTTP. The SDK's Server would bundle its
// JSON Schema validator into the CLI; the hub checks arguments itself.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { ErrorCode, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { HubCallAnswer, HubListedTool } from '../../shared/mcp-hub/hub-tool-result'
import { cancelledRequestId, isRequest } from '../mcp-servers/agent-files/mcp-http-bridge-protocol'
import { initializeResult } from '../mcp-servers/agent-files/mcp-no-tools-server'

export type HubEndpoint = {
  listTools: () => Promise<HubListedTool[]>
  callTool: (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ) => Promise<HubCallAnswer>
}

type Answer = { result: Record<string, unknown> } | { error: { code: number; message: string } }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

async function callAnswer(
  endpoint: HubEndpoint,
  params: Record<string, unknown> | undefined,
  signal: AbortSignal
): Promise<Answer> {
  const args = params?.arguments ?? {}
  if (typeof params?.name !== 'string' || !isRecord(args)) {
    return {
      error: { code: ErrorCode.InvalidParams, message: 'Give a tool name and its arguments.' }
    }
  }
  const answer = await endpoint.callTool(params.name, args, signal)
  return answer.kind === 'result'
    ? { result: answer.result }
    : { error: { code: ErrorCode.InvalidParams, message: answer.message } }
}

/** Answers one agent on `transport` until it closes. */
export function serveHub(transport: Transport, endpoint: HubEndpoint, version: string): void {
  const running = new Map<string | number, AbortController>()
  const answerOf = async (
    message: JSONRPCMessage & { method: string },
    signal: AbortSignal
  ): Promise<Answer> => {
    const params = 'params' in message && isRecord(message.params) ? message.params : undefined
    switch (message.method) {
      case 'initialize':
        return { result: initializeResult(params?.protocolVersion, version, { listChanged: true }) }
      case 'ping':
        return { result: {} }
      case 'tools/list':
        return { result: { tools: await endpoint.listTools() } }
      case 'tools/call':
        return callAnswer(endpoint, params, signal)
      default:
        return { error: { code: ErrorCode.MethodNotFound, message: 'Method not found' } }
    }
  }
  transport.onmessage = (message: JSONRPCMessage) => {
    const cancelled = cancelledRequestId(message)
    if (cancelled !== null) {
      running.get(cancelled)?.abort()
    }
    if (!isRequest(message)) {
      return
    }
    const { id } = message
    const controller = new AbortController()
    running.set(id, controller)
    void answerOf(message, controller.signal)
      // Details stay on the host: an error's own words may name files or accounts.
      .catch(() => ({ error: { code: ErrorCode.InternalError, message: 'Knotport failed here.' } }))
      .then(async (answer) => {
        running.delete(id)
        // The protocol wants no answer to a call the agent cancelled.
        if (!controller.signal.aborted) {
          await transport.send({ jsonrpc: '2.0', id, ...answer })
        }
      })
      .catch(() => undefined)
  }
  transport.onclose = () => {
    for (const controller of running.values()) {
      controller.abort()
    }
    running.clear()
  }
}
