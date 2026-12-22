// The hub over HTTP on this computer's loopback address, for agents whose config takes a URL. Every
// request carries the client's own token, and no browser page can get a request through.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { header, readBody, RelayRefusal } from '../bots/tool-relay/bot-tool-relay-requests'
import { serveHub, type HubEndpoint } from './hub-mcp-server'

const LOOPBACK = '127.0.0.1'
export const HUB_HTTP_PATH = '/mcp'

export type HubHttpDeps = {
  /** The hub for one client's token; null when the token opens nothing. */
  endpointOf: (clientToken: string) => HubEndpoint | null
  version: string
  /** The port the last run was given, so entries written then keep working; taken only when free. */
  lastPort: () => number | null
  listening: (port: number) => void
}

function listenOn(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => reject(error)
    server.once('error', failed)
    server.listen(port, LOOPBACK, () => {
      server.off('error', failed)
      const address = server.address()
      resolve(address && typeof address === 'object' ? address.port : 0)
    })
  })
}

export class HubHttpFront {
  private server: Server | null = null
  private port = 0
  private starting: Promise<string> | null = null

  constructor(private readonly deps: HubHttpDeps) {}

  /** The address clients use, once something listens there. */
  url(): string | null {
    return this.port ? `http://${LOOPBACK}:${this.port}${HUB_HTTP_PATH}` : null
  }

  start(): Promise<string> {
    this.starting ??= this.listen().catch((error: unknown) => {
      this.starting = null
      throw error
    })
    return this.starting
  }

  close(): void {
    this.server?.closeAllConnections()
    this.server?.close()
    this.server = null
    this.starting = null
    this.port = 0
  }

  private async listen(): Promise<string> {
    const server = createServer((req, res) => {
      void this.handle(req, res)
    })
    // A call may wait minutes for the owner; only slow request headers are cut.
    server.requestTimeout = 0
    server.headersTimeout = 10_000
    const last = this.deps.lastPort()
    this.port = last
      ? await listenOn(server, last).catch(() => listenOn(server, 0))
      : await listenOn(server, 0)
    server.unref()
    this.server = server
    this.deps.listening(this.port)
    return `http://${LOOPBACK}:${this.port}${HUB_HTTP_PATH}`
  }

  /** A page that rebinds its own name to loopback still sends that name, and its Origin. */
  private isLocalClient(req: IncomingMessage): boolean {
    const host = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(header(req, 'host') ?? '')
    return host !== null && Number(host[1]) === this.port && req.headers.origin === undefined
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!this.isLocalClient(req)) {
        throw new RelayRefusal(403, 'Not allowed.')
      }
      if (new URL(req.url ?? '/', `http://${LOOPBACK}`).pathname !== HUB_HTTP_PATH) {
        throw new RelayRefusal(404, 'Not found.')
      }
      const bearer = /^Bearer (\S+)$/i.exec(header(req, 'authorization') ?? '')
      const endpoint = bearer ? this.deps.endpointOf(bearer[1]) : null
      if (!endpoint) {
        throw new RelayRefusal(401, 'This needs a Knotport client token.')
      }
      if (req.method !== 'POST') {
        // Each request stands alone: no session to open a stream for or to end.
        throw new RelayRefusal(405, 'Method not allowed.')
      }
      const body = await readBody(req).then((bytes): unknown => {
        try {
          return JSON.parse(bytes.toString('utf8'))
        } catch {
          throw new RelayRefusal(400, 'The request is not JSON.')
        }
      })
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
      serveHub(transport, endpoint, this.deps.version)
      res.on('close', () => void transport.close())
      await transport.handleRequest(req, res, body)
    } catch (error) {
      const refusal = error instanceof RelayRefusal ? error : new RelayRefusal(500, 'Failed.')
      if (res.headersSent) {
        res.end()
        return
      }
      res.writeHead(refusal.status, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: refusal.message }))
    }
  }
}
