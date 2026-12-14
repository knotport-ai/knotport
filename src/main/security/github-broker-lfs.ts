import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { IncomingMessage, type ServerResponse } from 'node:http'
import type { request as httpsRequest, RequestOptions } from 'node:https'
import { pipeline } from 'node:stream/promises'
import type { z } from 'zod'
import {
  GITHUB_GIT_TRANSPORT_HOST,
  githubBrokerRepository
} from '../../shared/security/github-broker-contract'
import { auditGithubBrokerUse, githubGitTransportPrincipal } from './github-broker-auth'
import {
  type githubBrokerCredential,
  type GitHubBrokerCredential,
  currentGithubReadChunks
} from './github-broker-credentials'
import {
  gitLfsBatchInput,
  gitLfsBatchOutput,
  gitLfsObject,
  isGithubLfsStorage,
  readGitLfsJson
} from './github-broker-lfs-protocol'

const LFS_JSON = 'application/vnd.git-lfs+json'
const LFS_PATH = /^\/([\w.-]+\/[\w.-]+)\.git\/info\/lfs\/(objects\/batch|transfer\/([\da-f-]{36}))$/
const MAX_TRANSFERS = 1024
const MAX_TRANSFER_TTL = 5 * 60_000
type Transfer = {
  tokenId: string
  credential: GitHubBrokerCredential
  url: URL
  headers: Record<string, string>
  expiresAt: number
  method: 'GET' | 'PUT' | 'POST'
  object: z.infer<typeof gitLfsObject>
}

function sendError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.destroy()
  } else if (!res.destroyed) {
    res.writeHead(status, { 'Content-Type': LFS_JSON }).end(JSON.stringify({ message }))
  }
}

type LfsServices = {
  upstreamRequest: typeof httpsRequest
  loadCredential: typeof githubBrokerCredential
}

export function createGithubLfsHandler(services: LfsServices) {
  const transfers = new Map<string, Transfer>()
  const requestUpstream = (res: ServerResponse, options: RequestOptions) => {
    const request = services.upstreamRequest(options)
    res.once('close', () => request.destroy())
    const response = once(request, 'response').then(([message]: unknown[]) => {
      if (!(message instanceof IncomingMessage)) {
        throw new Error('Git LFS upstream returned an invalid response')
      }
      return message
    })
    return { request, response }
  }

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const match = LFS_PATH.exec(req.url ?? '')
    if (!match) {
      return false
    }
    const supplied = req.headers['x-knotport-github-capability'] ?? req.headers.authorization
    const token =
      typeof supplied === 'string' ? /^Bearer ([\w.-]+)$/.exec(supplied)?.[1] : undefined
    const principal = githubGitTransportPrincipal(token)
    const repository = githubBrokerRepository(match[1])
    let outcome = 'denied'
    let operation = 'git-lfs-batch'
    try {
      if (!principal || !repository || principal.github.repository !== repository) {
        sendError(res, 403, 'Git LFS requires an authorized owner repository')
        return true
      }
      const isCurrent = async (credential: GitHubBrokerCredential) => {
        const current = !res.destroyed && (await credential.isCurrent())
        if (!githubGitTransportPrincipal(token)) {
          credential.invalidate()
          return false
        }
        return current && !res.destroyed
      }

      if (match[3]) {
        const transfer = transfers.get(match[3])
        operation = 'git-lfs-object'
        if (
          !transfer ||
          transfer.tokenId !== principal.tokenId ||
          transfer.expiresAt <= Date.now() ||
          transfer.method !== req.method ||
          (transfer.method !== 'GET' && !principal.github.writable)
        ) {
          sendError(res, 403, 'The Git LFS transfer is not authorized')
          return true
        }
        const headers = { ...transfer.headers }
        let verifyBody: string | undefined
        if (transfer.method === 'PUT') {
          if (req.headers['content-length'] !== String(transfer.object.size)) {
            sendError(res, 400, 'The Git LFS object size differs from the authorized batch')
            return true
          }
          headers['content-length'] = String(transfer.object.size)
        } else if (transfer.method === 'POST') {
          const body = gitLfsObject.parse(await readGitLfsJson(req))
          if (body.oid !== transfer.object.oid || body.size !== transfer.object.size) {
            sendError(res, 400, 'The Git LFS verification differs from the authorized batch')
            return true
          }
          verifyBody = JSON.stringify(body)
          headers['content-type'] ??= LFS_JSON
          headers['content-length'] = String(Buffer.byteLength(verifyBody))
        }
        if (!(await isCurrent(transfer.credential))) {
          transfers.delete(match[3])
          sendError(res, 403, 'The Git LFS scope was revoked')
          return true
        }
        const { url, method } = transfer
        const { request, response } = requestUpstream(res, {
          hostname: url.hostname,
          path: url.pathname + url.search,
          method,
          headers,
          signal: AbortSignal.timeout(MAX_TRANSFER_TTL)
        })
        if (method === 'PUT') {
          const uploading = pipeline(req, request)
          const [remote] = await Promise.all([response, uploading])
          outcome = `http-${remote.statusCode}`
          remote.resume()
          if (!(await isCurrent(transfer.credential))) {
            sendError(
              res,
              403,
              'GitHub authorization changed during the upload. Check its outcome before retrying.'
            )
          } else if (remote.statusCode && remote.statusCode >= 200 && remote.statusCode < 300) {
            res.writeHead(204).end()
          } else {
            sendError(res, 502, 'Git LFS object upload failed')
          }
          return true
        }
        request.end(verifyBody)
        const remote = await response
        outcome = `http-${remote.statusCode}`
        if (!(await isCurrent(transfer.credential))) {
          remote.destroy()
          sendError(res, 403, 'GitHub authorization changed during the transfer')
        } else if (!remote.statusCode || remote.statusCode < 200 || remote.statusCode >= 300) {
          remote.resume()
          sendError(res, 502, 'Git LFS object transfer failed')
        } else if (method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(transfer.object.size),
            'Cache-Control': 'no-store'
          })
          await pipeline(
            currentGithubReadChunks(remote, () => isCurrent(transfer.credential)),
            res
          )
        } else {
          remote.resume()
          res.writeHead(204).end()
        }
        return true
      }

      if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0] !== LFS_JSON) {
        sendError(res, 405, 'Git LFS requires a batch POST')
        return true
      }
      const batch = gitLfsBatchInput.parse(await readGitLfsJson(req))
      operation = `git-lfs-${batch.operation}`
      if (batch.operation === 'upload' && !principal.github.writable) {
        sendError(res, 403, 'This workspace has read-only GitHub access')
        return true
      }
      const credential = await services.loadCredential(principal, true)
      if (!(await isCurrent(credential))) {
        sendError(res, 403, 'The Git LFS scope was revoked')
        return true
      }
      const body = JSON.stringify({ ...batch, transfers: ['basic'], hash_algo: 'sha256' })
      const { request, response } = requestUpstream(res, {
        hostname: 'github.com',
        path: `/${repository}.git/info/lfs/objects/batch`,
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`x-access-token:${credential.value}`).toString('base64')}`,
          Accept: LFS_JSON,
          'Content-Type': LFS_JSON,
          'Content-Length': String(Buffer.byteLength(body))
        },
        signal: AbortSignal.timeout(15_000)
      })
      request.end(body)
      const remote = await response
      outcome = `http-${remote.statusCode}`
      if (remote.statusCode !== 200) {
        if (remote.statusCode === 401) {
          credential.invalidate()
        }
        remote.resume()
        sendError(res, 502, 'GitHub refused the Git LFS batch')
        return true
      }
      const upstream = gitLfsBatchOutput.parse(await readGitLfsJson(remote))
      if (!(await isCurrent(credential))) {
        sendError(res, 403, 'GitHub authorization changed during the transfer')
        return true
      }
      const allowed = new Map(batch.objects.map((entry) => [entry.oid, entry.size]))
      const now = Date.now()
      const objects = upstream.objects.map(({ oid, size, actions, error }) => {
        if (allowed.get(oid) !== size) {
          throw new Error('GitHub returned an unexpected Git LFS object')
        }
        if (error) {
          return { oid, size, error: { code: error.code, message: 'GitHub refused this object' } }
        }
        const output: Record<string, { href: string; header: Record<string, string> }> = {}
        for (const [name, method] of [
          ['download', 'GET'],
          ['upload', 'PUT'],
          ['verify', 'POST']
        ] as const) {
          const action = actions?.[name]
          if (!action || (batch.operation === 'download') !== (name === 'download')) {
            continue
          }
          const url = new URL(action.href)
          if (!isGithubLfsStorage(url)) {
            throw new Error('GitHub returned an unsupported Git LFS storage host')
          }
          for (const [id, entry] of transfers) {
            if (entry.expiresAt <= now || transfers.size >= MAX_TRANSFERS) {
              transfers.delete(id)
            }
          }
          const id = randomUUID()
          const headers = Object.fromEntries(
            Object.entries(action.header ?? {}).filter(([key]) =>
              /^(authorization|content-type|x-amz-[\w-]+|x-github-[\w-]+)$/i.test(key)
            )
          )
          const expiry = action.expires_at
            ? Date.parse(action.expires_at)
            : Number.POSITIVE_INFINITY
          transfers.set(id, {
            tokenId: principal.tokenId,
            credential,
            url,
            headers,
            expiresAt: Math.min(
              principal.expiresAt,
              now + MAX_TRANSFER_TTL,
              now + (action.expires_in ?? MAX_TRANSFER_TTL / 1000) * 1000,
              Number.isFinite(expiry) ? expiry : now + MAX_TRANSFER_TTL
            ),
            method,
            object: { oid, size }
          })
          output[name] = {
            href: `http://${GITHUB_GIT_TRANSPORT_HOST}/${repository}.git/info/lfs/transfer/${id}`,
            header: { 'X-Knotport-GitHub-Capability': `Bearer ${token}` }
          }
        }
        return { oid, size, actions: output }
      })
      res.writeHead(200, { 'Content-Type': LFS_JSON, 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ transfer: 'basic', objects }))
      return true
    } catch {
      outcome = 'failed'
      sendError(res, 502, 'The Git LFS exchange failed')
      return true
    } finally {
      auditGithubBrokerUse(principal, operation, outcome)
    }
  }
}
