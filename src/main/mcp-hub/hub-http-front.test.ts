import { request } from 'node:http'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HubEndpoint } from './hub-mcp-server'
import { HubHttpFront } from './hub-http-front'

const TOKEN = 'client-token'
const callTool = vi.fn<HubEndpoint['callTool']>()
const listening = vi.fn()
let lastPort: number | null
let front: HubHttpFront
let url: URL

const makeFront = () =>
  new HubHttpFront({
    endpointOf: (token) =>
      token === TOKEN
        ? {
            listTools: async () => [{ name: 'gmail_search', inputSchema: { type: 'object' } }],
            callTool
          }
        : null,
    version: '1.0.0',
    lastPort: () => lastPort,
    listening
  })

/** `fetch` won't send a chosen Host or Origin. */
function post(headers: Record<string, string>, path = '/mcp', method = 'POST'): Promise<number> {
  return new Promise((resolve, reject) => {
    const sent = request(
      {
        host: '127.0.0.1',
        port: url.port,
        path,
        method,
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          authorization: `Bearer ${TOKEN}`,
          ...headers
        }
      },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      }
    )
    sent.on('error', reject)
    sent.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }))
  })
}

beforeEach(async () => {
  callTool.mockReset()
  listening.mockReset()
  lastPort = null
  front = makeFront()
  url = new URL(await front.start())
})

afterEach(() => front.close())

describe('hub over HTTP', () => {
  it('serves an MCP client that has its token', async () => {
    callTool.mockResolvedValue({
      kind: 'result',
      result: { content: [{ type: 'text', text: 'hi' }] }
    })
    const client = new Client({ name: 'test', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } }
      })
    )
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['gmail_search'])
    expect(await client.callTool({ name: 'gmail_search', arguments: { query: 'x' } })).toEqual({
      content: [{ type: 'text', text: 'hi' }]
    })
    callTool.mockResolvedValue({ kind: 'unknownTool', message: 'Unknown tool: nope' })
    await expect(client.callTool({ name: 'nope' })).rejects.toMatchObject({ code: -32602 })
    await client.close()
  })

  it('refuses a wrong token, another host name and any page', async () => {
    expect(await post({})).toBe(200)
    expect(await post({ authorization: 'Bearer other' })).toBe(401)
    expect(await post({ authorization: '' })).toBe(401)
    expect(await post({ host: 'evil.example' })).toBe(403)
    expect(await post({ host: `evil.example:${url.port}` })).toBe(403)
    expect(await post({ origin: 'https://evil.example' })).toBe(403)
    expect(await post({ origin: 'null' })).toBe(403)
    expect(await post({}, '/other')).toBe(404)
    expect(await post({}, '/mcp', 'DELETE')).toBe(405)
  })

  it('listens on loopback, on its last port when that is free', async () => {
    expect(url.hostname).toBe('127.0.0.1')
    expect(listening).toHaveBeenCalledWith(Number(url.port))
    lastPort = Number(url.port)
    const second = makeFront()
    expect(new URL(await second.start()).port).not.toBe(url.port)
    second.close()
    front.close()
    front = makeFront()
    expect(new URL(await front.start()).port).toBe(url.port)
  })
})
