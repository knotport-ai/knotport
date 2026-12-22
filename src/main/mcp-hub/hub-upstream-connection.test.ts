import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openHubUpstream } from './hub-upstream-connection'

// A server in plain JSON-RPC, so it needs nothing installed beside it.
const SERVER = `
const answer = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') answer(id, { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stub', version: '1' } })
  else if (method === 'tools/list') answer(id, params?.cursor
    ? { tools: [{ name: 'add', inputSchema: { type: 'object' } }] }
    : { tools: [{ name: 'find', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }], nextCursor: 'two' })
  else if (method === 'tools/call') answer(id, { content: [{ type: 'text', text: params.name + ':' + params.arguments.q + ':' + process.env.STUB }] })
})
`

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'hub-upstream-'))
  writeFileSync(join(folder, 'server.cjs'), SERVER)
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

it('starts a command server, reads every page of its tools, calls one and stops it', async () => {
  const upstream = await openHubUpstream(
    'stub',
    {
      on: true,
      command: process.execPath,
      args: [join(folder, 'server.cjs')],
      env: { STUB: 'here' }
    },
    '1.0.0'
  )
  try {
    expect((await upstream.tools()).map(({ name }) => name)).toEqual(['find', 'add'])
    expect(await upstream.call('find', { q: 'a' })).toMatchObject({
      content: [{ type: 'text', text: 'find:a:here' }]
    })
  } finally {
    upstream.close()
  }
  await vi.waitFor(() => expect(upstream.closed()).toBe(true))
})

it('says a command is missing', async () => {
  await expect(
    openHubUpstream('stub', { on: true, command: 'no-such-server-x', args: [], env: {} }, '1.0.0')
  ).rejects.toThrow('wasn’t found')
})
