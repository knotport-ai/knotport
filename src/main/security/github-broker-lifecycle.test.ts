import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, request as requestHttp, type Server } from 'node:http'
import type { request as requestHttps, RequestOptions } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { Project } from '../../shared/project/project-types'
import type { Repo } from '../../shared/repository/repo-types'
import { githubBrokerPrincipal } from './github-broker-auth'
import { runGithubBrokerCommand } from './github-broker-command'
import type { GitHubCommandRequest } from './github-broker-command-options'
import {
  githubBrokerCredential,
  readCachedGithubBrokerCredential
} from './github-broker-credentials'
import { createGithubGitHttpHandler } from './github-broker-git-transport'
import { botHomeGithubGrantIsCurrent } from './github-broker-scope'
import { issueSessionCapabilityToken, revokeSessionToken } from './session-capability-token'

const cli = vi.hoisted(() => ({ read: vi.fn<(account?: string) => Promise<string>>() }))

vi.mock('../git/command-runner/hosted-cli/gh-exec-file', () => ({
  ghExecFileAsync: async (args: string[]) => {
    const user = args.indexOf('--user')
    return { stdout: await cli.read(user === -1 ? undefined : args[user + 1]), stderr: '' }
  }
}))

vi.mock('../github/accounts/gh-account-token', () => ({
  resolveGhAccountToken: ({ user }: { user: string }) => cli.read(user),
  stripAmbientGhTokenEnv: () => ({})
}))

const repo = 'fixture/repo'
const read: GitHubCommandRequest = { command: 'repo view', args: [] }
const write: GitHubCommandRequest = {
  command: 'issue create',
  args: ['--title=Fixture', '--body=Fixture']
}
let config: string
let active: string
let accounts: Map<string, string>
let observed: Set<string>
let audit: ReturnType<typeof vi.spyOn>

function grant(account?: string, bot?: { id: string; projectId: string; grantId: string }) {
  const sessionId = randomUUID()
  const identity = {
    botId: bot?.id ?? sessionId,
    sessionId,
    principalKind: bot ? ('bot' as const) : ('worker' as const),
    actsFor: 'owner' as const
  }
  const parent = issueSessionCapabilityToken(identity)
  const { token } = issueSessionCapabilityToken({
    ...identity,
    github: {
      repository: repo,
      ...(account ? { account } : {}),
      ...(bot ? { botProjectId: bot.projectId, botGrantId: bot.grantId } : {}),
      parentTokenId: parent.payload.tokenId,
      writable: true
    }
  })
  observed.add(parent.token)
  observed.add(token)
  return { token, revoke: () => revokeSessionToken(parent.payload.tokenId) }
}

async function setActive(account: string) {
  // Model the CLI replacing hosts.yml without putting fixture credentials on disk.
  const replacement = join(config, 'hosts.next')
  await writeFile(replacement, account || 'signed out')
  await rename(replacement, join(config, 'hosts.yml'))
  active = account
}

function upstreamAccount(headers?: HeadersInit) {
  const supplied = new Headers(headers).get('authorization')
  return [...accounts].find(([, value]) => supplied === `Bearer ${value}`)?.[0]
}

function broker(
  fetch = vi.fn(async (_url: string | URL, init: RequestInit) =>
    Response.json({ identity: upstreamAccount(init.headers) })
  )
) {
  return {
    fetch,
    run: (
      token: string,
      command: GitHubCommandRequest = read,
      stream?: (chunks: AsyncIterable<Uint8Array>) => Promise<void>
    ) =>
      runGithubBrokerCommand(
        token,
        command,
        undefined,
        { loadCredential: githubBrokerCredential, fetch },
        stream
      )
  }
}

beforeEach(async () => {
  config = await mkdtemp(join(tmpdir(), 'knotport-fixture-gh-'))
  vi.stubEnv('GH_CONFIG_DIR', config)
  const a = randomUUID()
  const b = randomUUID()
  accounts = new Map([
    ['fixture-a', a],
    ['fixture-b', b]
  ])
  observed = new Set([a, b])
  await setActive('fixture-a')
  cli.read.mockReset().mockImplementation(async (account) => {
    const value = accounts.get(account ?? active)
    if (!value) {
      throw new Error('Fixture signed out')
    }
    return value
  })
  audit = vi.spyOn(console, 'info').mockImplementation(() => {})
})

afterEach(async () => {
  const auditText = JSON.stringify(audit.mock.calls)
  expect([...observed].some((value) => auditText.includes(value))).toBe(false)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await rm(config, { recursive: true, force: true })
})

it('reuses unchanged CLI authorization, then follows an unpinned switch and sign-out', async () => {
  const owner = grant()
  const pinned = grant('fixture-a')
  const { fetch, run } = broker()
  for (let n = 0; n < 3; n++) {
    await expect(run(owner.token)).resolves.toMatchObject({ data: { identity: 'fixture-a' } })
  }
  expect(cli.read).toHaveBeenCalledTimes(1)
  await expect(run(pinned.token)).resolves.toMatchObject({ data: { identity: 'fixture-a' } })
  await setActive('fixture-b')
  await expect(run(owner.token)).resolves.toMatchObject({ data: { identity: 'fixture-b' } })
  await expect(run(pinned.token)).resolves.toMatchObject({ data: { identity: 'fixture-a' } })
  accounts.delete('fixture-a')
  await setActive('')
  await expect(run(owner.token)).rejects.toThrow('host GitHub account is unavailable')
  await expect(run(pinned.token)).rejects.toThrow('host GitHub account is unavailable')
  expect(fetch).toHaveBeenCalledTimes(6)
  await setActive('fixture-b')
  await expect(run(owner.token)).resolves.toMatchObject({ data: { identity: 'fixture-b' } })
  await expect(run(pinned.token)).rejects.toThrow('host GitHub account is unavailable')
})

it.each(['revoked', 'signed out', 'switched', 'switched back'] as const)(
  'withholds an in-flight read when the authority is %s',
  async (change) => {
    const owner = grant()
    const waiting = Promise.withResolvers<Response>()
    const arrived = Promise.withResolvers<void>()
    const { run } = broker(
      vi.fn(async () => {
        arrived.resolve()
        return waiting.promise
      })
    )
    const result = run(owner.token).then(
      () => 'delivered',
      () => 'refused'
    )
    await arrived.promise
    if (change === 'revoked') {
      owner.revoke()
    } else {
      await setActive(change === 'signed out' ? '' : 'fixture-b')
      if (change === 'switched back') {
        await setActive('fixture-a')
      }
    }
    waiting.resolve(Response.json({ name: 'original fixture result' }))
    expect(await result).toBe('refused')
  }
)

it('keeps delayed API bytes out of the stream if the session is revoked before the body finishes', async () => {
  const owner = grant()
  const bodyRead = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const stream = vi.fn(async (chunks: AsyncIterable<Uint8Array>) => {
    for await (const _chunk of chunks) {
      // Wait for the complete reply the way a command client would.
    }
  })
  const { run } = broker(
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              bodyRead.resolve()
              await release.promise
              controller.enqueue(Buffer.from('fixture reply'))
              controller.close()
            }
          })
        )
    )
  )
  const result = run(owner.token, { command: 'api', args: ['user'], raw: true }, stream).then(
    () => 'delivered',
    () => 'refused'
  )
  await bodyRead.promise
  owner.revoke()
  release.resolve()
  expect(await result).toBe('refused')
  expect(stream).not.toHaveBeenCalled()
})

it('refuses a delayed bot read after the same repository is reselected under a new grant', async () => {
  const project: Project = {
    id: 'fixture-project',
    displayName: 'Fixture',
    badgeColor: '',
    sourceRepoIds: ['repo'],
    createdAt: 0,
    updatedAt: 0
  }
  const repository: Repo = {
    id: 'repo',
    path: '/fixture',
    displayName: 'Fixture',
    badgeColor: '',
    addedAt: 0,
    gitRemoteIdentity: {
      canonicalKey: `github.com/${repo}`,
      remoteName: 'origin',
      remoteUrl: `https://github.com/${repo}`
    }
  }
  const store = { getProjects: () => [project], getRepoForHost: () => repository }
  const selected = {
    projectId: project.id,
    repoId: repository.id,
    repository: repo,
    grantId: randomUUID()
  }
  const bot: Pick<Bot, 'id' | 'projectId' | 'projectGitHubIssueRepo' | 'paused'> = {
    id: 'fixture-bot',
    projectId: project.id,
    projectGitHubIssueRepo: selected,
    paused: false
  }
  const first = grant(undefined, { id: bot.id, projectId: project.id, grantId: selected.grantId })
  const arrived = Promise.withResolvers<void>()
  const waiting = Promise.withResolvers<Response>()
  const fetch = vi.fn(async () => {
    arrived.resolve()
    return waiting.promise
  })
  const run = (token: string) =>
    runGithubBrokerCommand(
      token,
      read,
      undefined,
      { loadCredential: githubBrokerCredential, fetch },
      undefined,
      (principal) => botHomeGithubGrantIsCurrent(principal, bot, store)
    )
  const result = run(first.token).then(
    () => 'delivered',
    () => 'refused'
  )
  await arrived.promise
  bot.projectGitHubIssueRepo = undefined
  const next = randomUUID()
  bot.projectGitHubIssueRepo = { ...selected, grantId: next }
  waiting.resolve(Response.json({ name: 'fixture' }))
  expect(await result).toBe('refused')
  await expect(run(first.token)).rejects.toThrow('issue access for this bot changed')
  fetch.mockResolvedValueOnce(Response.json({ name: 'fixture' }))
  await expect(
    run(grant(undefined, { id: bot.id, projectId: project.id, grantId: next }).token)
  ).resolves.toMatchObject({ data: { name: 'fixture' } })
})

it('discards a delayed credential lookup without replacing the newer cached authorization', async () => {
  const first = accounts.get('fixture-a')!
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<string>()
  cli.read.mockImplementationOnce(() => {
    started.resolve()
    return finish.promise
  })
  const owner = grant()
  const { fetch, run } = broker()
  const old = run(owner.token).then(
    () => 'delivered',
    () => 'refused'
  )
  await started.promise
  await setActive('fixture-b')
  const current = run(owner.token)
  finish.resolve(first)
  await expect(current).resolves.toMatchObject({ data: { identity: 'fixture-b' } })
  expect(await old).toBe('refused')
  await expect(run(owner.token)).resolves.toMatchObject({ data: { identity: 'fixture-b' } })
  expect(cli.read).toHaveBeenCalledTimes(2)
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('discards an unfinished credential lookup when its owner capability is revoked', async () => {
  const owner = grant()
  const principal = githubBrokerPrincipal(owner.token)
  if (!principal) {
    throw new Error('The owner fixture has no repository capability')
  }
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<string>()
  cli.read.mockImplementationOnce(() => {
    started.resolve()
    return finish.promise
  })
  const { fetch, run } = broker()
  const delayed = run(owner.token).then(
    () => 'delivered',
    () => 'refused'
  )
  await started.promise
  owner.revoke()
  finish.resolve(accounts.get('fixture-a')!)
  expect(await delayed).toBe('refused')
  expect(fetch).not.toHaveBeenCalled()
  expect((await readCachedGithubBrokerCredential(principal)) === undefined).toBe(true)
})

it('does not replay a rejected write or let its delayed 401 evict a renewed identity', async () => {
  const oldReply = Promise.withResolvers<Response>()
  const sent = Promise.withResolvers<void>()
  const writes: string[] = []
  const { run } = broker(
    vi.fn(async (_url, init) => {
      const identity = upstreamAccount(init.headers)
      if (init.method === 'POST') {
        writes.push(identity ?? 'unknown')
        if (identity === 'fixture-a') {
          sent.resolve()
          return oldReply.promise
        }
        return Response.json({ html_url: 'https://github.com/fixture/repo/issues/1' })
      }
      return Response.json({ identity })
    })
  )
  const owner = grant()
  const failed = run(owner.token, write).then(
    () => 'delivered',
    () => 'refused'
  )
  await sent.promise
  await setActive('fixture-b')
  const current = await run(owner.token)
  oldReply.resolve(new Response(null, { status: 401 }))
  expect(await failed).toBe('refused')
  expect(current).toMatchObject({ data: { identity: 'fixture-b' } })
  await expect(run(owner.token)).resolves.toMatchObject({ data: { identity: 'fixture-b' } })
  expect(cli.read).toHaveBeenCalledTimes(2)
  expect(writes).toEqual(['fixture-a'])
  await expect(run(owner.token, write)).resolves.toMatchObject({ format: 'url' })
  expect(writes).toEqual(['fixture-a', 'fixture-b'])
})

async function listen(server: Server): Promise<number> {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('Fixture listener unavailable')
  }
  return address.port
}

async function close(server: Server): Promise<void> {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
}

it.each(['git', 'lfs'] as const)('withholds a delayed %s read after revocation', async (kind) => {
  const owner = grant()
  const arrived = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const upstream = createServer((req, res) => {
    req.resume()
    arrived.resolve()
    void release.promise.then(() => {
      const type =
        kind === 'git'
          ? 'application/x-git-upload-pack-advertisement'
          : 'application/vnd.git-lfs+json'
      res.writeHead(200, { 'Content-Type': type })
      res.end(kind === 'git' ? 'fixture result' : JSON.stringify({ objects: [] }))
    })
  })
  const port = await listen(upstream)
  const brokerHandler = createGithubGitHttpHandler({
    loadCredential: githubBrokerCredential,
    upstreamRequest: ((options: RequestOptions) =>
      requestHttp({ ...options, hostname: '127.0.0.1', port })) as typeof requestHttps
  })
  const local = createServer((req, res) => {
    void brokerHandler(req, res)
  })
  const localPort = await listen(local)
  try {
    const path = kind === 'git' ? '/info/refs?service=git-upload-pack' : '/info/lfs/objects/batch'
    const headers = { Authorization: `Bearer ${owner.token}` }
    const pending = fetch(
      `http://127.0.0.1:${localPort}/${repo}.git${path}`,
      kind === 'git'
        ? { headers }
        : {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'application/vnd.git-lfs+json' },
            body: JSON.stringify({ operation: 'download', objects: [] })
          }
    )
    await arrived.promise
    owner.revoke()
    release.resolve()
    const response = await pending
    expect(response.status).toBe(403)
    expect(await response.text()).toContain('authorization changed')
  } finally {
    release.resolve()
    await close(local)
    await close(upstream)
  }
})
