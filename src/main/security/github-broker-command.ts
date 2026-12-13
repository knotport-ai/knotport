import { auditGithubBrokerUse, githubBrokerPrincipal } from './github-broker-auth'
import { GITHUB_BROKER_WARMUP_COMMAND } from '../../shared/security/github-broker-contract'
import {
  GITHUB_BROKER_CREDENTIAL_UNAVAILABLE,
  githubBrokerCredential,
  invalidateGithubBrokerCredential
} from './github-broker-credentials'
import {
  isCommand,
  planGithubCommand,
  type GitHubCommandPlan,
  type GitHubWriteBody
} from './github-broker-command-plan'
import { refuse } from './github-broker-error'
import { GITHUB_GRAPHQL_TARGET_QUERY, isGithubGraphqlTarget } from './github-broker-graphql'
import { GITHUB_BROKER_API_ORIGIN, requestGithubBrokerApi } from './github-broker-http2'
import type { GithubMergePlan } from './github-broker-merge-plan'

export { GitHubBrokerCommandError } from './github-broker-error'

const MAX_API_BYTES = 512 * 1024

async function* credentialCheckedChunks(response: Response, token: string): AsyncGenerator<Buffer> {
  const reader = response.body?.getReader()
  const secret = Buffer.from(token)
  let tail = Buffer.alloc(0)
  let bytes = 0
  try {
    while (reader) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      bytes += value.byteLength
      if (bytes > MAX_API_BYTES) {
        refuse('The GitHub response exceeds the workspace RPC limit')
      }
      const content = Buffer.allocUnsafe(tail.length + value.byteLength)
      content.set(tail)
      content.set(value, tail.length)
      if (content.includes(secret)) {
        refuse('GitHub returned a protected credential')
      }
      const end = Math.max(0, content.length - secret.length + 1)
      yield content.subarray(0, end)
      tail = content.subarray(end)
    }
    yield tail
  } finally {
    await reader?.cancel().catch(() => {})
  }
}

async function readResponse(
  response: Response,
  token: string,
  plainText: boolean
): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of credentialCheckedChunks(response, token)) {
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (plainText) {
    return text
  }
  const data: unknown = text ? JSON.parse(text) : null
  return data
}

function property(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined
}

export async function runGithubBrokerCommand(
  token: string | undefined,
  request: unknown,
  signal?: AbortSignal,
  services = { loadCredential: githubBrokerCredential, fetch: requestGithubBrokerApi },
  replyStream?: (chunks: AsyncIterable<Uint8Array>) => Promise<void>
): Promise<{ data: unknown; format?: GitHubCommandPlan['format'] | 'raw'; exitCode?: number }> {
  const principal = githubBrokerPrincipal(token)
  let operation = 'gh'
  let outcome = 'denied'
  try {
    if (!principal || !isCommand(request)) {
      refuse('GitHub requires a valid owner workspace capability')
    }
    if (request.command === GITHUB_BROKER_WARMUP_COMMAND && request.args.length === 0) {
      operation = 'warmup'
      outcome = 'ready'
      return { data: null }
    }
    const action = planGithubCommand(request, principal.github.repository)
    const raw = request.command === 'api' && request.raw === true
    operation = action.operation
    if ((action.body || action.merge || action.graphql?.writable) && !principal.github.writable) {
      refuse('This workspace has read-only GitHub access')
    }
    const credential = await services.loadCredential(principal).catch(() => {
      return refuse(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
    })
    const timeout = AbortSignal.timeout(15_000)
    const send = async (
      path: string,
      body?: GitHubWriteBody,
      accept?: string,
      plainText = false,
      stream = false
    ): Promise<unknown> => {
      if (!githubBrokerPrincipal(token)) {
        refuse('The owner workspace capability expired or was revoked')
      }
      const response = await services.fetch(`${GITHUB_BROKER_API_ORIGIN}${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Authorization: `Bearer ${credential}`,
          Accept: accept ?? 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Knotport'
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
      outcome = `http-${response.status}`
      if (!response.ok) {
        if (response.status === 401) {
          invalidateGithubBrokerCredential(principal)
        }
        await response.body?.cancel().catch(() => {})
        refuse(`GitHub replied with HTTP ${response.status}`)
      }
      if (stream && replyStream) {
        try {
          await replyStream(credentialCheckedChunks(response, credential))
        } catch (error) {
          await response.body?.cancel().catch(() => {})
          outcome = 'stream-failed'
          throw error
        }
        return null
      }
      return await readResponse(response, credential, plainText)
    }
    const approveMerge = async (
      plan: GithubMergePlan,
      number: unknown,
      head: unknown,
      identity: unknown
    ) => {
      const login = property(identity, 'login')
      if (
        principal.github.account &&
        (typeof login !== 'string' ||
          principal.github.account.toLowerCase() !== login.toLowerCase())
      ) {
        refuse('The GitHub credential does not match the enrolled account')
      }
      const current = githubBrokerPrincipal(token)
      if (!token || !current) {
        return refuse('The owner workspace capability expired or was revoked')
      }
      const { requestGithubBrokerMerge } = await import('./github-broker-merge.js')
      outcome = 'approval-required'
      return requestGithubBrokerMerge(current, plan, login, number, head, {
        workspaceToken: token,
        credential
      })
    }
    if (action.merge) {
      const [pull, identity] = await Promise.all([send(action.path), send('/user')])
      return await approveMerge(
        action.merge,
        property(pull, 'number'),
        property(property(pull, 'head'), 'sha'),
        identity
      )
    }
    if (action.graphql) {
      const { query, variables, targets, merge } = action.graphql
      for (const target of targets) {
        const lookup = send('/graphql', {
          query: GITHUB_GRAPHQL_TARGET_QUERY,
          variables: { id: target.id }
        })
        const [result, identity] = merge
          ? await Promise.all([lookup, send('/user')])
          : [await lookup, undefined]
        if (!isGithubGraphqlTarget(result, target, principal.github.repository)) {
          refuse('The GitHub GraphQL mutation target is outside the enrolled repository')
        }
        if (merge) {
          const pull = property(property(result, 'data'), 'node')
          return await approveMerge(
            merge,
            property(pull, 'number'),
            property(pull, 'headRefOid'),
            identity
          )
        }
      }
      return {
        data: await send(
          '/graphql',
          { query, variables },
          undefined,
          raw,
          raw && !action.graphql.writable
        ),
        ...(raw ? { format: 'raw' } : {})
      }
    }
    let body = action.body
    let path = action.path
    if (action.checks) {
      const pull = await send(path)
      const sha = property(property(pull, 'head'), 'sha')
      if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha)) {
        refuse('GitHub did not return the pull request head commit')
      }
      path = `/repos/${principal.github.repository}/commits/${sha}/check-runs`
    }
    if (action.defaultBase && body && 'title' in body) {
      const repo = await send(`/repos/${principal.github.repository}`)
      const base =
        repo && typeof repo === 'object' && 'default_branch' in repo ? repo.default_branch : null
      if (typeof base !== 'string' || !base) {
        refuse('GitHub did not return a default branch for this repository')
      }
      body = { ...body, base }
    }
    let data = await send(path, body, action.accept, raw || action.format === 'text', raw && !body)
    if (action.collection) {
      data = property(data, action.collection)
    }
    if (action.issuesOnly) {
      if (Array.isArray(data)) {
        data = data.filter((item: unknown) => !property(item, 'pull_request'))
      } else if (property(data, 'pull_request')) {
        refuse('This number identifies a pull request. Use gh pr view to open it.')
      }
    }
    const exitCode =
      request.native && request.command === 'pr checks' ? githubChecksExitCode(data) : undefined
    if (request.jsonFields) {
      return { data: selectGithubOutput(data, request.jsonFields), exitCode }
    }
    return { data, format: raw ? 'raw' : action.format, ...(exitCode ? { exitCode } : {}) }
  } finally {
    auditGithubBrokerUse(principal, operation, outcome)
  }
}
import {
  githubChecksExitCode,
  selectGithubOutput
} from '../../shared/security/github-broker-output'
