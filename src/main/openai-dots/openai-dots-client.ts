// OpenAI Responses / Agents API HTTP + SSE streaming client for native OpenAI Dot Bots.
import { resolveRemoteMcpEndpoint } from '../../shared/remote-mcp/remote-mcp-endpoint'
import { normalizeOpenAiDotsApiBaseUrl } from './openai-dots-api-key-store'
import {
  asRecord,
  nonEmptyString,
  parseOpenAiSseStream,
  safeJsonParse,
  type OpenAiDotsStreamEvent
} from './openai-dots-sse-parser'

export {
  parseOpenAiSseStream,
  translateOpenAiSsePayload,
  type OpenAiDotsStreamEvent,
  type OpenAiDotsUsage
} from './openai-dots-sse-parser'

export type OpenAiDotsMcpTool = {
  type: 'mcp'
  server_label: 'knotport'
  server_url: string
  require_approval: 'always' | 'never'
  authorization?: string
}

export type OpenAiDotsTargetConfig = {
  remoteAgentId?: string
  model?: string
  instructions?: string
  apiBaseUrl?: string
  attachKnotportMcp?: boolean
}

export type OpenAiDotsMcpAttachmentOptions = {
  attachKnotportMcp?: boolean
  /** Security gate: non-owner confined turns MUST NEVER attach owner Knotport MCP credentials/tools. */
  confined: boolean
  cloudApiBaseUrl?: string | null
  permissionMode?: string
  mcpAccessToken?: string | null
}

export type OpenAiDotsApprovalResponseInput = {
  approvalRequestId: string
  approve: boolean
  reason?: string
}

export type OpenAiDotsTurnRequest = {
  apiKey: string
  target: OpenAiDotsTargetConfig
  inputText?: string
  approvalResponse?: OpenAiDotsApprovalResponseInput
  conversationId?: string | null
  previousResponseId?: string | null
  systemInstructions?: string | null
  mcp: OpenAiDotsMcpAttachmentOptions
}

/** Transport seam so future OAuth / personal Dot protocols swap in without adapter rewrites. */
export type OpenAiDotsTransport = {
  createConversation(input: {
    apiKey: string
    apiBaseUrl?: string
    metadata?: Record<string, string>
    signal?: AbortSignal
  }): Promise<string | null>
  streamTurn(
    request: OpenAiDotsTurnRequest,
    signal?: AbortSignal
  ): AsyncGenerator<OpenAiDotsStreamEvent>
  cancelResponse(input: { apiKey: string; apiBaseUrl?: string; responseId: string }): Promise<void>
}

export class OpenAiDotsHttpError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code?: string
  ) {
    super(message)
    this.name = 'OpenAiDotsHttpError'
  }
}

/** Builds the owner-only Knotport Network Remote MCP tool payload; always returns null when confined. */
export function buildKnotportMcpTool(
  options: OpenAiDotsMcpAttachmentOptions
): OpenAiDotsMcpTool | null {
  if (options.confined || options.attachKnotportMcp !== true) {
    return null
  }
  const endpoint = resolveRemoteMcpEndpoint(options.cloudApiBaseUrl)
  const token = options.mcpAccessToken?.trim()
  return {
    type: 'mcp',
    server_label: 'knotport',
    server_url: endpoint.mcpUrl,
    require_approval: options.permissionMode === 'full-access' ? 'never' : 'always',
    ...(token ? { authorization: token } : {})
  }
}

/** Builds the OpenAI Responses API JSON body supporting both saved Agent/Workflow IDs and direct model fallback. */
export function buildOpenAiDotsResponseRequest(
  request: Omit<OpenAiDotsTurnRequest, 'apiKey'>
): Record<string, unknown> {
  const remoteAgentId = request.target.remoteAgentId?.trim()
  const model = request.target.model?.trim()
  if (!remoteAgentId && !model) {
    throw new Error('OpenAI Dot configuration requires either remoteAgentId or model')
  }

  const combinedInstructions = [
    request.target.instructions?.trim(),
    request.systemInstructions?.trim()
  ]
    .filter((part): part is string => Boolean(part))
    .join('\n\n')

  const input = request.approvalResponse
    ? [
        {
          type: 'mcp_approval_response',
          approve: request.approvalResponse.approve,
          approval_request_id: request.approvalResponse.approvalRequestId,
          ...(request.approvalResponse.reason?.trim()
            ? { reason: request.approvalResponse.reason.trim() }
            : {})
        }
      ]
    : (request.inputText ?? '')

  const mcpTool = buildKnotportMcpTool({
    ...request.mcp,
    attachKnotportMcp: request.mcp.attachKnotportMcp ?? request.target.attachKnotportMcp
  })

  return {
    stream: true,
    input,
    ...(remoteAgentId ? { prompt: { id: remoteAgentId } } : {}),
    ...(model ? { model } : {}),
    ...(combinedInstructions ? { instructions: combinedInstructions } : {}),
    ...(request.conversationId
      ? { conversation: request.conversationId }
      : request.previousResponseId
        ? { previous_response_id: request.previousResponseId }
        : {}),
    ...(mcpTool ? { tools: [mcpTool] } : {})
  }
}

export type OpenAiDotsClientOptions = {
  fetchImpl?: typeof fetch
}

export class OpenAiDotsClient implements OpenAiDotsTransport {
  private readonly fetchImpl: typeof fetch

  constructor(options: OpenAiDotsClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  /** Creates a durable OpenAI Conversation ID; returns null if the endpoint does not expose /conversations. */
  async createConversation(input: {
    apiKey: string
    apiBaseUrl?: string
    metadata?: Record<string, string>
    signal?: AbortSignal
  }): Promise<string | null> {
    const baseUrl = normalizeOpenAiDotsApiBaseUrl(input.apiBaseUrl)
    const response = await this.fetchImpl(`${baseUrl}/conversations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(input.metadata ? { metadata: input.metadata } : {}),
      signal: input.signal
    })
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      return null
    }
    if (!response.ok) {
      throw await this.readHttpError(response)
    }
    const data = asRecord(await response.json().catch(() => null))
    return nonEmptyString(data?.id) ?? null
  }

  async *streamTurn(
    request: OpenAiDotsTurnRequest,
    signal?: AbortSignal
  ): AsyncGenerator<OpenAiDotsStreamEvent> {
    const baseUrl = normalizeOpenAiDotsApiBaseUrl(request.target.apiBaseUrl)
    const body = buildOpenAiDotsResponseRequest(request)
    let activeResponseId: string | null = null

    const response = await this.fetchImpl(`${baseUrl}/responses`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${request.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream'
      },
      body: JSON.stringify(body),
      signal
    })

    if (!response.ok) {
      throw await this.readHttpError(response)
    }
    if (!response.body) {
      throw new OpenAiDotsHttpError('OpenAI Responses API returned an empty stream body', 502)
    }

    try {
      for await (const event of parseOpenAiSseStream(response.body, signal)) {
        if (event.type === 'response.started') {
          activeResponseId = event.responseId
        }
        yield event
      }
    } catch (error) {
      if (signal?.aborted && activeResponseId) {
        void this.cancelResponse({
          apiKey: request.apiKey,
          apiBaseUrl: request.target.apiBaseUrl,
          responseId: activeResponseId
        }).catch(() => {})
      }
      throw error
    }
  }

  async cancelResponse(input: {
    apiKey: string
    apiBaseUrl?: string
    responseId: string
  }): Promise<void> {
    const baseUrl = normalizeOpenAiDotsApiBaseUrl(input.apiBaseUrl)
    const response = await this.fetchImpl(
      `${baseUrl}/responses/${encodeURIComponent(input.responseId)}/cancel`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${input.apiKey}`,
          Accept: 'application/json'
        }
      }
    )
    if (!response.ok && response.status !== 404 && response.status !== 409) {
      throw await this.readHttpError(response)
    }
  }

  private async readHttpError(response: Response): Promise<OpenAiDotsHttpError> {
    const text = await response.text().catch(() => '')
    const parsed = asRecord(safeJsonParse(text))
    const err = asRecord(parsed?.error)
    const code = nonEmptyString(err?.code) ?? nonEmptyString(err?.type)
    const message =
      nonEmptyString(err?.message) ??
      (text.trim().slice(0, 240) || `OpenAI API request failed with HTTP ${response.status}`)
    return new OpenAiDotsHttpError(message, response.status, code)
  }
}
