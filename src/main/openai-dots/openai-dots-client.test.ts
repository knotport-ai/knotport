import { describe, expect, it, vi } from 'vitest'
import {
  buildKnotportMcpTool,
  buildOpenAiDotsResponseRequest,
  OpenAiDotsClient,
  type OpenAiDotsHttpError,
  parseOpenAiSseStream,
  type OpenAiDotsStreamEvent
} from './openai-dots-client'

function sseStreamFromChunks(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk))
      }
      controller.close()
    }
  })
}

async function collectEvents(
  stream: AsyncIterable<OpenAiDotsStreamEvent>
): Promise<OpenAiDotsStreamEvent[]> {
  const out: OpenAiDotsStreamEvent[] = []
  for await (const event of stream) {
    out.push(event)
  }
  return out
}

describe('buildKnotportMcpTool (security confinement gate)', () => {
  it('attaches Knotport Remote MCP tool on owner-authorized turns with permission-mapped approval', () => {
    expect(
      buildKnotportMcpTool({
        attachKnotportMcp: true,
        confined: false,
        cloudApiBaseUrl: 'https://api.knotport.com',
        permissionMode: 'ask',
        mcpAccessToken: 'tok_owner_123'
      })
    ).toEqual({
      type: 'mcp',
      server_label: 'knotport',
      server_url: 'https://api.knotport.com/mcp',
      require_approval: 'always',
      authorization: 'tok_owner_123'
    })

    expect(
      buildKnotportMcpTool({
        attachKnotportMcp: true,
        confined: false,
        cloudApiBaseUrl: 'http://127.0.0.1:27081',
        permissionMode: 'full-access'
      })
    ).toEqual({
      type: 'mcp',
      server_label: 'knotport',
      server_url: 'http://127.0.0.1:27081/mcp',
      require_approval: 'never'
    })
  })

  it('never attaches owner Knotport MCP when confined is true', () => {
    expect(
      buildKnotportMcpTool({
        attachKnotportMcp: true,
        confined: true,
        cloudApiBaseUrl: 'https://api.knotport.com',
        permissionMode: 'full-access',
        mcpAccessToken: 'tok_owner_secret'
      })
    ).toBeNull()
  })

  it('omits MCP tool when attachKnotportMcp is disabled or unset', () => {
    expect(buildKnotportMcpTool({ attachKnotportMcp: false, confined: false })).toBeNull()
    expect(buildKnotportMcpTool({ confined: false })).toBeNull()
  })
})

describe('buildOpenAiDotsResponseRequest', () => {
  it('supports a saved OpenAI Agent/Workflow ID with owner MCP attachment', () => {
    const body = buildOpenAiDotsResponseRequest({
      target: {
        remoteAgentId: 'pmpt_dot_123',
        attachKnotportMcp: true
      },
      inputText: 'Check my published resources',
      conversationId: 'conv_abc',
      mcp: {
        confined: false,
        cloudApiBaseUrl: 'https://api.knotport.com',
        permissionMode: 'ask'
      }
    })

    expect(body).toEqual({
      stream: true,
      input: 'Check my published resources',
      prompt: { id: 'pmpt_dot_123' },
      conversation: 'conv_abc',
      tools: [
        {
          type: 'mcp',
          server_label: 'knotport',
          server_url: 'https://api.knotport.com/mcp',
          require_approval: 'always'
        }
      ]
    })
  })

  it('supports direct model + instructions fallback and strips MCP when confined', () => {
    const body = buildOpenAiDotsResponseRequest({
      target: {
        model: 'gpt-4.1',
        instructions: 'You are a concise helper.',
        attachKnotportMcp: true
      },
      inputText: 'Hello from a group peer',
      previousResponseId: 'resp_prev_1',
      systemInstructions: 'Reply briefly.',
      mcp: {
        confined: true,
        cloudApiBaseUrl: 'https://api.knotport.com',
        mcpAccessToken: 'tok_must_not_leak'
      }
    })

    expect(body).toEqual({
      stream: true,
      input: 'Hello from a group peer',
      model: 'gpt-4.1',
      instructions: 'You are a concise helper.\n\nReply briefly.',
      previous_response_id: 'resp_prev_1'
    })
    expect(body.tools).toBeUndefined()
  })

  it('builds an mcp_approval_response input payload when resuming an approval interrupt', () => {
    const body = buildOpenAiDotsResponseRequest({
      target: { model: 'gpt-5' },
      previousResponseId: 'resp_wait_approval',
      approvalResponse: {
        approvalRequestId: 'mcpr_42',
        approve: false,
        reason: 'Owner denied publish'
      },
      mcp: { confined: false }
    })

    expect(body).toEqual({
      stream: true,
      model: 'gpt-5',
      previous_response_id: 'resp_wait_approval',
      input: [
        {
          type: 'mcp_approval_response',
          approve: false,
          approval_request_id: 'mcpr_42',
          reason: 'Owner denied publish'
        }
      ]
    })
  })

  it('throws when neither remoteAgentId nor model is configured', () => {
    expect(() =>
      buildOpenAiDotsResponseRequest({
        target: {},
        inputText: 'hi',
        mcp: { confined: false }
      })
    ).toThrow(/remoteAgentId or model/)
  })
})

describe('parseOpenAiSseStream', () => {
  it('parses chunked SSE frames for tool calls, text deltas, and completion', async () => {
    const stream = sseStreamFromChunks([
      'event: response.created\ndata: {"type":"response.created","response":{"id":"resp_1","conversation":"conv_1"}}\n\n',
      'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"id":"call_1","type":"mcp_call","server_label":"knotport","name":"knotport_search_network","arguments":"{\\"q\\":\\"design\\"}"}}\n\n',
      'event: response.output_item.done\ndata: {"type":"response.output_item.done","item":{"id":"call_1","type":"mcp_call","server_label":"knotport","name":"knotport_search_network","arguments":"{\\"q\\":\\"design\\"}","output":"[{\\"id\\":\\"r1\\"}]","status":"completed"}}\n\n',
      // Split across chunk boundary mid-JSON frame
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta",',
      '"item_id":"msg_1","delta":"Found "}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","item_id":"msg_1","delta":"1 result."}\n\n',
      'event: response.output_text.done\ndata: {"type":"response.output_text.done","item_id":"msg_1","text":"Found 1 result."}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{"id":"resp_1","conversation":"conv_1","output_text":"Found 1 result.","usage":{"input_tokens":12,"output_tokens":5,"total_tokens":17}}}\n\n',
      'data: [DONE]\n\n'
    ])

    const events = await collectEvents(parseOpenAiSseStream(stream))

    expect(events).toEqual([
      { type: 'response.started', responseId: 'resp_1', conversationId: 'conv_1' },
      {
        type: 'tool.started',
        callId: 'call_1',
        toolName: 'mcp__knotport__knotport_search_network',
        input: { q: 'design' },
        serverLabel: 'knotport'
      },
      {
        type: 'tool.completed',
        callId: 'call_1',
        toolName: 'mcp__knotport__knotport_search_network',
        input: { q: 'design' },
        output: '[{"id":"r1"}]',
        isError: false,
        serverLabel: 'knotport'
      },
      { type: 'text.delta', itemId: 'msg_1', delta: 'Found ' },
      { type: 'text.delta', itemId: 'msg_1', delta: '1 result.' },
      { type: 'text.done', itemId: 'msg_1', text: 'Found 1 result.' },
      {
        type: 'response.completed',
        responseId: 'resp_1',
        conversationId: 'conv_1',
        outputText: 'Found 1 result.',
        usage: { inputTokens: 12, outputTokens: 5, totalTokens: 17 }
      }
    ])
  })

  it('parses MCP approval interrupts and failure/error SSE events', async () => {
    const stream = sseStreamFromChunks([
      'data: {"type":"response.output_item.done","item":{"id":"mcpr_99","type":"mcp_approval_request","server_label":"knotport","name":"knotport_publish_resource","arguments":"{\\"title\\":\\"Spec\\"}"}}\n\n',
      'data: {"type":"response.failed","response":{"id":"resp_fail","error":{"code":"rate_limit_exceeded","message":"Rate limit reached"}}}\n\n',
      'data: {"type":"error","error":{"code":"server_error","message":"Upstream overloaded"}}\n\n'
    ])

    const events = await collectEvents(parseOpenAiSseStream(stream))

    expect(events).toEqual([
      {
        type: 'approval.requested',
        approvalRequestId: 'mcpr_99',
        toolName: 'mcp__knotport__knotport_publish_resource',
        serverLabel: 'knotport',
        argumentsText: '{"title":"Spec"}',
        detail: '{"title":"Spec"}'
      },
      {
        type: 'response.failed',
        responseId: 'resp_fail',
        code: 'rate_limit_exceeded',
        message: 'Rate limit reached'
      },
      {
        type: 'error',
        code: 'server_error',
        message: 'Upstream overloaded'
      }
    ])
  })
})

describe('OpenAiDotsClient', () => {
  it('cancels the active OpenAI response when AbortSignal fires mid-stream', async () => {
    const encoder = new TextEncoder()
    const abortController = new AbortController()

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                encoder.encode(
                  'data: {"type":"response.created","response":{"id":"resp_cancel_me"}}\n\n'
                )
              )
            }
          }),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      )
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))

    const client = new OpenAiDotsClient({ fetchImpl: fetchMock })
    const seen: OpenAiDotsStreamEvent[] = []

    await expect(async () => {
      for await (const event of client.streamTurn(
        {
          apiKey: 'sk-test-1234567890',
          target: { model: 'gpt-4.1' },
          inputText: 'Long task',
          mcp: { confined: false }
        },
        abortController.signal
      )) {
        seen.push(event)
        abortController.abort(new Error('User clicked Stop'))
      }
    }).rejects.toThrow(/User clicked Stop/)

    expect(seen).toEqual([{ type: 'response.started', responseId: 'resp_cancel_me' }])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://api.openai.com/v1/responses/resp_cancel_me/cancel'
    )
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ method: 'POST' })
  })

  it('throws OpenAiDotsHttpError with status and code on non-2xx responses', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: 'invalid_api_key', message: 'Incorrect API key provided' }
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const client = new OpenAiDotsClient({ fetchImpl: fetchMock })
    await expect(
      collectEvents(
        client.streamTurn({
          apiKey: 'sk-bad-key-1234',
          target: { model: 'gpt-4.1' },
          inputText: 'Hi',
          mcp: { confined: false }
        })
      )
    ).rejects.toMatchObject<Partial<OpenAiDotsHttpError>>({
      name: 'OpenAiDotsHttpError',
      statusCode: 401,
      code: 'invalid_api_key',
      message: 'Incorrect API key provided'
    })
  })
})
