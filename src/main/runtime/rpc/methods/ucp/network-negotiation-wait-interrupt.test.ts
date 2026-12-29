// A wait as the CLI makes one: another process asks over the runtime's own local socket, and the server
// it is waiting on is a real one that takes its time.
import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NegotiationChanges } from '../../../../ucp/network-negotiation-wait'
import type { createNetworkNegotiationService } from '../../../../ucp/network-negotiation-service'

type Terms = ReturnType<typeof createNetworkNegotiationService>
const host = vi.hoisted((): { terms: Terms | null; events: NegotiationChanges | null } => ({
  terms: null,
  events: null
}))
vi.mock('../../../../ucp/ucp-service-slot', () => ({
  resolveUcpService: async () => ({ network: () => ({ terms: host.terms }) })
}))
vi.mock('../../../../mcp-events/mcp-events-runtime', () => ({
  runtimeCloudEvents: () => host.events
}))

import { typedTermsSha256 } from '../../../../../shared/network/network-terms'
import { negotiationFixture } from '../../../../ucp/network-grant.test-support'
import { createNetworkNegotiationService as negotiationService } from '../../../../ucp/network-negotiation-service'
import { KnotportRuntimeService } from '../../../knotport-runtime'
import { readRuntimeMetadata } from '../../server/runtime-metadata'
import { KnotportRuntimeRpcServer } from '../../server/runtime-rpc'
import { NETWORK_NEGOTIATION_METHODS } from './network-negotiation-methods'

/** Asks, and prints what is answered. It handles no signal, so an interrupt simply ends it. */
const CALLER = `
const socket = require('node:net').createConnection(process.argv[1])
socket.write(process.argv[2] + '\\n')
socket.pipe(process.stdout)
`

describe('a wait for a negotiation while its server takes long', () => {
  let folder: string
  let cloud: Server
  let rpc: KnotportRuntimeRpcServer
  let caller: ChildProcess | null
  let signIn: AbortController
  /** The reads that reached the server, in order. */
  let reads: { response: ServerResponse; closed: boolean }[]
  let answers: Record<string, unknown>[]

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'network-wait-'))
    reads = []
    answers = []
    caller = null
    cloud = createServer((_request, response) => {
      const read = { response, closed: false }
      reads.push(read)
      response.once('close', () => (read.closed = true))
    })
    cloud.listen(0, '127.0.0.1')
    await once(cloud, 'listening')
    const address = cloud.address()
    const port = typeof address === 'object' ? address?.port : undefined
    host.terms = negotiationService({
      resolveAuth: async () => ({ baseUrl: `http://127.0.0.1:${port}`, accessToken: 'session' })
    })
    signIn = new AbortController()
    host.events = { signedIn: signIn.signal, following: true, onNetworkChanged: () => () => {} }
    rpc = new KnotportRuntimeRpcServer({
      runtime: new KnotportRuntimeService(),
      userDataPath: folder,
      methods: NETWORK_NEGOTIATION_METHODS
    })
    await rpc.start()
  })

  afterEach(async () => {
    caller?.kill('SIGKILL')
    await rpc.stop()
    cloud.closeAllConnections()
    cloud.close()
    await rm(folder, { recursive: true, force: true })
  })

  function ask(timeoutMs: number): ChildProcess {
    const { authToken, transports } = readRuntimeMetadata(folder)!
    const { endpoint } = transports.find(({ kind }) => kind !== 'websocket')!
    const request = {
      id: 'wait-1',
      authToken,
      method: 'network.negotiations.wait',
      params: { resourceId: 'res-1', negotiationId: 'neg-1', timeoutMs }
    }
    const child = spawn(process.execPath, ['-e', CALLER, endpoint, JSON.stringify(request)], {
      stdio: ['ignore', 'pipe', 'inherit']
    })
    child.stdout.on('data', (chunk: Buffer) => {
      for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
        const answer = JSON.parse(line)
        if (answer._keepalive !== true) {
          answers.push(answer)
        }
      }
    })
    caller = child
    return child
  }

  const eventually = (check: () => void) => vi.waitFor(check, { timeout: 10_000, interval: 10 })

  async function reading(): Promise<(typeof reads)[number]> {
    await eventually(() => expect(reads).toHaveLength(1))
    expect(reads[0]!.closed).toBe(false)
    return reads[0]!
  }

  it('drops the read when the command is interrupted', async () => {
    const child = ask(60_000)
    const read = await reading()
    child.kill('SIGINT')
    const [, signal] = await once(child, 'exit')
    expect(signal).toBe('SIGINT')
    await eventually(() => expect(read.closed).toBe(true))
    expect(reads).toHaveLength(1)
  })

  it('answers when the time is up, and takes no answer after that', async () => {
    ask(1_500)
    const read = await reading()
    await eventually(() => expect(read.closed).toBe(true))
    await eventually(() =>
      expect(answers).toMatchObject([
        {
          id: 'wait-1',
          ok: false,
          error: { message: 'Knotport Network did not answer in the time given.' }
        }
      ])
    )
  })

  it('drops the read when the account signs out', async () => {
    ask(60_000)
    const read = await reading()
    signIn.abort()
    await eventually(() => expect(read.closed).toBe(true))
    await eventually(() => expect(answers).toMatchObject([{ id: 'wait-1', ok: false }]))
  })

  it('answers with what a slow server says within the time', async () => {
    ask(60_000)
    const { response } = await reading()
    const typed_terms = { access_mode: 'pull', price_minor: 0 }
    const negotiation = negotiationFixture({
      state: 'declined',
      typed_terms,
      terms_sha256: await typedTermsSha256(typed_terms)
    })
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(negotiation))
    await eventually(() =>
      expect(answers).toMatchObject([
        { ok: true, result: { negotiation: { state: 'declined' }, outcome: 'settled' } }
      ])
    )
  })
})
