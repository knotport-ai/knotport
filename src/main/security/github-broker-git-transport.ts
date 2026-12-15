import { once } from 'node:events'
import { createServer, IncomingMessage, type ServerResponse } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { Socket } from 'node:net'
import { pipeline } from 'node:stream/promises'
import {
  GITHUB_GIT_TRANSPORT_HOST,
  githubBrokerRepository
} from '../../shared/security/github-broker-contract'
import { auditGithubBrokerUse, githubGitTransportPrincipal } from './github-broker-auth'
import { createGithubLfsHandler } from './github-broker-lfs'
import {
  GITHUB_BROKER_CREDENTIAL_UNAVAILABLE,
  githubBrokerCredential,
  currentGithubReadChunks
} from './github-broker-credentials'

const GIT_SERVICE = '(git-upload-pack|git-receive-pack)'
const REF_ROUTE = new RegExp(`^/([\\w.-]+/[\\w.-]+)/info/refs\\?service=${GIT_SERVICE}$`)
const PACK_ROUTE = new RegExp(`^/([\\w.-]+/[\\w.-]+)/${GIT_SERVICE}$`)

function gitRequest(req: IncomingMessage) {
  const discovery = req.method === 'GET'
  const match = (discovery ? REF_ROUTE : PACK_ROUTE).exec(req.url ?? '')
  if (!match || (!discovery && req.method !== 'POST')) {
    return null
  }
  const repository = githubBrokerRepository(match[1]!.replace(/\.git$/i, ''))
  const service = match[2]!
  if (
    !repository ||
    (!discovery && req.headers['content-type'] !== `application/x-${service}-request`)
  ) {
    return null
  }
  const suffix = discovery ? `/info/refs?service=${service}` : `/${service}`
  return {
    repository,
    writable: service === 'git-receive-pack',
    responseType: `application/x-${service}-${discovery ? 'advertisement' : 'result'}`,
    path: `/${repository}.git${suffix}`
  }
}

function respond(res: ServerResponse, status: number, message: string) {
  if (!res.headersSent && !res.destroyed) {
    res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close' }).end(message)
  } else {
    res.destroy()
  }
}

export function createGithubGitHttpHandler(
  services = {
    loadCredential: githubBrokerCredential,
    upstreamRequest: httpsRequest
  }
) {
  const handleLfs = createGithubLfsHandler(services)
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (await handleLfs(req, res)) {
      return
    }
    const token = /^Bearer ([\w.-]+)$/.exec(req.headers.authorization ?? '')?.[1]
    const principal = githubGitTransportPrincipal(token)
    const action = gitRequest(req)
    let outcome = 'denied'
    try {
      if (
        !principal ||
        !action ||
        principal.github.repository !== action.repository ||
        (action.writable && !principal.github.writable)
      ) {
        respond(res, 403, 'GitHub transport requires an authorized owner repository scope\n')
        return
      }
      const credential = await services.loadCredential(principal, true)
      const isCurrent = async () => {
        const current = !res.destroyed && (await credential.isCurrent())
        if (!githubGitTransportPrincipal(token)) {
          credential.invalidate()
          return false
        }
        return current && !res.destroyed
      }
      if (!(await isCurrent())) {
        respond(res, 403, 'GitHub repository scope expired or was revoked\n')
        return
      }
      const headers: Record<string, string> = {
        Authorization: `Basic ${Buffer.from(`x-access-token:${credential.value}`).toString('base64')}`,
        Accept: action.responseType,
        'User-Agent': 'Knotport Git broker'
      }
      for (const name of ['content-type', 'content-length', 'content-encoding', 'git-protocol']) {
        const value = req.headers[name]
        if (typeof value === 'string') {
          headers[name] = value
        }
      }
      const upstream = services.upstreamRequest({
        hostname: 'github.com',
        method: req.method,
        path: action.path,
        headers,
        signal: AbortSignal.timeout(5 * 60_000)
      })
      res.once('close', () => upstream.destroy())
      const response = once(upstream, 'response').then(([message]: unknown[]) => {
        if (!(message instanceof IncomingMessage)) {
          throw new Error('Unexpected GitHub HTTP response')
        }
        return message
      })
      const uploading = pipeline(req, upstream)
      const [remote] = await Promise.all([response, uploading])
      const status = remote.statusCode ?? 502
      outcome = `http-${status}`
      if (status === 401) {
        credential.invalidate()
      }
      if (status !== 200 || remote.headers['content-type']?.split(';')[0] !== action.responseType) {
        remote.destroy()
        respond(res, 502, `GitHub smart HTTP returned ${status}\n`)
        return
      }
      if (!(await isCurrent())) {
        remote.destroy()
        respond(
          res,
          403,
          'GitHub authorization changed during the exchange. Check a write’s outcome before retrying.\n'
        )
        return
      }
      res.writeHead(200, { 'Content-Type': action.responseType, 'Cache-Control': 'no-store' })
      await pipeline(currentGithubReadChunks(remote, isCurrent), res)
    } catch (error) {
      outcome = 'failed'
      const message =
        error instanceof Error && error.message === GITHUB_BROKER_CREDENTIAL_UNAVAILABLE
          ? GITHUB_BROKER_CREDENTIAL_UNAVAILABLE
          : 'The GitHub smart HTTP exchange failed'
      respond(res, 502, `${message}\n`)
    } finally {
      auditGithubBrokerUse(principal, action?.writable ? 'git-push' : 'git-fetch', outcome)
    }
  }
}

export async function startGithubGitProxy(handle = createGithubGitHttpHandler()) {
  const origin = `http://${GITHUB_GIT_TRANSPORT_HOST}`
  const proxy = createServer({ headersTimeout: 10_000, requestTimeout: 5 * 60_000 }, (req, res) => {
    try {
      const target = new URL(req.url ?? '')
      if (target.origin !== origin || target.username || target.password || target.hash) {
        respond(res, 403, 'The GitHub proxy only accepts its enrolled destination\n')
        return
      }
      req.url = target.pathname + target.search
      void handle(req, res)
    } catch {
      respond(res, 400, 'Invalid GitHub proxy request\n')
    }
  })
  proxy.on('connect', (_request, socket) => socket.destroy())
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  const address = proxy.address()
  if (!address || typeof address === 'string') {
    proxy.close()
    throw new Error('Could not bind the GitHub proxy')
  }
  return {
    port: address.port,
    stop: async () => {
      const close = new Promise<void>((resolve, reject) => {
        proxy.close((error) => (error ? reject(error) : resolve()))
      })
      proxy.closeAllConnections()
      await close
    }
  }
}

async function readBytes(socket: Socket, count: number): Promise<Buffer> {
  for (;;) {
    const bytes: unknown = socket.read(count)
    if (Buffer.isBuffer(bytes)) {
      return bytes
    }
    if (socket.destroyed || socket.readableEnded) {
      throw new Error('Incomplete SOCKS request')
    }
    const abort = new AbortController()
    const stop = () => abort.abort()
    socket.once('close', stop)
    socket.once('end', stop)
    try {
      await once(socket, 'readable', { signal: abort.signal })
    } finally {
      socket.off('close', stop)
      socket.off('end', stop)
    }
  }
}

/** A SOCKS CONNECT endpoint with one synthetic destination. It never dials a client-selected address. */
export function createGithubGitTransport(handle = createGithubGitHttpHandler()) {
  const http = createServer({ headersTimeout: 10_000, requestTimeout: 5 * 60_000 }, (req, res) => {
    void handle(req, res)
  })
  return async (socket: Socket): Promise<void> => {
    try {
      const [version, count] = await readBytes(socket, 2)
      if (version !== 5 || !count || !(await readBytes(socket, count)).includes(0)) {
        socket.end(Buffer.from([5, 255]))
        return
      }
      socket.write(Buffer.from([5, 0]))
      const [requestVersion, command, reserved, addressType, length] = await readBytes(socket, 5)
      if (
        requestVersion !== 5 ||
        command !== 1 ||
        reserved !== 0 ||
        addressType !== 3 ||
        length !== GITHUB_GIT_TRANSPORT_HOST.length
      ) {
        socket.destroy()
        return
      }
      const address = await readBytes(socket, length + 2)
      if (
        address.subarray(0, length).toString('ascii') !== GITHUB_GIT_TRANSPORT_HOST ||
        address.readUInt16BE(length) !== 80
      ) {
        socket.destroy()
        return
      }
      socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]))
      http.emit('connection', socket)
      socket.setTimeout(90_000)
      socket.resume()
    } catch {
      socket.destroy()
    }
  }
}
