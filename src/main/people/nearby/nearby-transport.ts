import { createServer, get, type Server } from 'node:http'
import WebSocket, { WebSocketServer, type RawData } from 'ws'
import { isNearbySource, type LanInterface, type NearbyObservation } from './nearby-discovery'
import { AttestationId, NEARBY_MAX_MESSAGE } from './nearby-protocol'

const DISCOVERY_TIMEOUT_MS = 2_500
const HANDSHAKE_TIMEOUT_MS = 12_000
const MAX_CONNECTIONS = 24

export class NearbySocket {
  private readonly messages: string[] = []
  private waiter: { resolve: (value: string) => void; reject: (error: Error) => void } | null = null
  private ended = false

  constructor(private readonly socket: WebSocket) {
    socket.on('error', () => this.stop())
    socket.on('close', () => this.finish())
    socket.on('message', (message: RawData, binary: boolean) => {
      if (binary || this.messages.length >= 3) {
        this.stop()
        return
      }
      const value = message.toString()
      const waiter = this.waiter
      this.waiter = null
      if (waiter) {
        waiter.resolve(value)
      } else {
        this.messages.push(value)
      }
    })
  }

  private finish(): void {
    this.ended = true
    this.waiter?.reject(new Error('Nearby connection closed'))
    this.waiter = null
  }

  async read(timeoutMs: number): Promise<string> {
    const ready = this.messages.shift()
    if (ready !== undefined) {
      return ready
    }
    if (this.ended || this.waiter) {
      throw new Error('Nearby connection is unavailable')
    }
    const timer = setTimeout(() => this.stop(), timeoutMs).unref()
    try {
      return await new Promise((resolve, reject) => {
        this.waiter = { resolve, reject }
      })
    } finally {
      clearTimeout(timer)
    }
  }

  send(value: string): Promise<void> {
    if (this.ended || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Nearby connection closed'))
    }
    return new Promise((resolve, reject) => {
      this.socket.send(value, (error) => (error ? reject(error) : resolve()))
    })
  }

  stop(): void {
    this.finish()
    this.socket.terminate()
  }

  close(): void {
    this.finish()
    this.socket.close()
  }
}

export function readNearbyAttestation(
  observation: NearbyObservation,
  signal: AbortSignal
): Promise<string> {
  const { address, localAddress, port, instance } = observation
  return new Promise((resolve, reject) => {
    const request = get(
      {
        hostname: address,
        localAddress,
        port,
        path: `/nearby/${instance}`,
        agent: false,
        signal: AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)])
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy()
          reject(new Error('Nearby peer unavailable'))
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('error', reject)
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 128) {
            response.destroy(new Error('Invalid Nearby discovery response'))
          } else {
            chunks.push(chunk)
          }
        })
        response.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            resolve(AttestationId.parse(data?.attestationId))
          } catch (error) {
            reject(error)
          }
        })
      }
    )
    request.on('error', reject)
  })
}

export function connectNearbyPeer(
  observation: NearbyObservation,
  signal: AbortSignal
): Promise<NearbySocket> {
  const { address, port, instance, localAddress } = observation
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason)
      return
    }
    const socket = new WebSocket(`ws://${address}:${port}/nearby/${instance}/pair`, {
      localAddress,
      handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      maxPayload: NEARBY_MAX_MESSAGE,
      perMessageDeflate: false
    })
    const abort = () => socket.terminate()
    const error = (reason: Error) => {
      signal.removeEventListener('abort', abort)
      reject(reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    socket.once('error', error)
    socket.once('open', () => {
      const connection = new NearbySocket(socket)
      signal.removeEventListener('abort', abort)
      socket.off('error', error)
      resolve(connection)
    })
  })
}

function listen(server: Server, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, address, () => {
      server.off('error', reject)
      const bound = server.address()
      if (bound === null || typeof bound === 'string') {
        reject(new Error('Nearby listener unavailable'))
        return
      }
      resolve(bound.port)
    })
  })
}

export async function openNearbyListener(options: {
  lan: LanInterface
  instance: string
  attestationId: string
  signal: AbortSignal
  onConnect: (socket: NearbySocket) => void
  onError: (error: unknown) => void
  loopback?: boolean
}): Promise<{ port: number; stop: () => void }> {
  const { lan, instance, attestationId, signal, onConnect, onError } = options
  const route = `/nearby/${instance}`
  const trustedSource = (address?: string) =>
    Boolean(address && isNearbySource(address, lan, options.loopback))
  const server = createServer(
    { requestTimeout: 3_000, headersTimeout: 3_000, keepAliveTimeout: 500 },
    (request, response) => {
      const permitted =
        !signal.aborted &&
        trustedSource(request.socket.remoteAddress) &&
        request.method === 'GET' &&
        request.url === route
      response.writeHead(permitted ? 200 : 404, {
        'content-type': 'application/json',
        connection: 'close'
      })
      response.end(permitted ? JSON.stringify({ attestationId }) : '{}')
    }
  )
  server.maxConnections = MAX_CONNECTIONS
  server.maxHeadersCount = 16
  server.setTimeout(3_000, (socket) => socket.destroy())

  const webSockets = new WebSocketServer({ noServer: true, maxPayload: NEARBY_MAX_MESSAGE })
  server.on('upgrade', (request, socket, head) => {
    if (
      signal.aborted ||
      !trustedSource(request.socket.remoteAddress) ||
      request.url !== `${route}/pair` ||
      request.headers.origin !== undefined ||
      webSockets.clients.size >= MAX_CONNECTIONS
    ) {
      socket.destroy()
      return
    }
    webSockets.handleUpgrade(request, socket, head, (ws) => onConnect(new NearbySocket(ws)))
  })

  let closed = false
  const stop = () => {
    if (closed) {
      return
    }
    closed = true
    signal.removeEventListener('abort', stop)
    server.close()
    server.closeAllConnections()
    webSockets.close()
  }
  try {
    signal.throwIfAborted()
    const port = await listen(server, lan.address)
    signal.throwIfAborted()
    signal.addEventListener('abort', stop, { once: true })
    server.on('error', onError)
    return { port, stop }
  } catch (error) {
    stop()
    throw error
  }
}
