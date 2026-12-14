import { randomUUID } from 'node:crypto'
import { recordBotOwnerGithubSend, reserveBotOwnerGithubTurn } from './github-bot-owner-turn'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { delimiter, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, expect, it, vi } from 'vitest'
import { openCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import type { CodexAppServerConnection } from '../codex/app-server/codex-app-server-connection-types'
import type { RpcRequest } from '../runtime/rpc/core'
import { handleGithubBrokerRpc } from '../runtime/rpc/server/runtime-rpc-github-broker'
import type { Bot } from '../../shared/bot-types'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
import { AGENT_RPC_ENDPOINT_ENV } from '../../shared/security/agent-capability-env'
import {
  GITHUB_BROKER_STATUS_ENV,
  GITHUB_BROKER_TOKEN_ENV
} from '../../shared/security/github-broker-contract'
import {
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV
} from './runtime-shims'
import {
  botHomeGithubGrantIsCurrent,
  githubBrokerScopeForBotHome,
  githubBrokerScopeForHome,
  githubBrokerScopeForRepo,
  workerRepositoryScope
} from './github-broker-scope'
import { runGithubBrokerCommand } from './github-broker-command'
import { GitHubBrokerCredentialError } from './github-broker-cli-credential'
import type { GitHubBrokerCredential } from './github-broker-credentials'
import { resolveKnotportGuardBinary } from './knotport-guard-binary'
import { wrapProviderProcessLaunchWithWorkspaceSandbox } from './provider-process-sandbox-launch'
import { wrapWorkerTerminalCommandWithWorkspaceSandbox } from './worker-terminal-sandbox'
import {
  clearActiveAgentBrokerEndpoint,
  setActiveAgentBrokerEndpoint
} from './owner-control-socket-slot'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

const { loadFixtureCredential, fetchFixtureGithub } = vi.hoisted(() => ({
  loadFixtureCredential: vi.fn<
    (principal: GitHubBrokerPrincipal) => Promise<{
      value: string
      isCurrent: () => Promise<boolean>
      invalidate: () => void
    }>
  >(async () => {
    throw new Error('Unexpected credential lookup')
  }),
  fetchFixtureGithub: vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
}))
vi.mock('./github-broker-prewarm', () => ({ prewarmGithubBroker: vi.fn() }))
vi.mock('./github-broker-credentials', async (original) => ({
  ...(await original<object>()),
  githubBrokerCredential: loadFixtureCredential
}))
vi.mock('./github-broker-http2', async (original) => ({
  ...(await original<object>()),
  requestGithubBrokerApi: fetchFixtureGithub
}))

const exec = promisify(execFile)
const guard = resolveKnotportGuardBinary()
const repo = 'fixture/repo'
const issueUrl = `https://github.com/${repo}/issues/42`
const gh = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((entry) => entry.startsWith('/'))
  .map((entry) => join(entry, 'gh'))
  .find(existsSync)

function deferredRead() {
  let arrived = () => {}
  let unblock = () => {}
  const reached = new Promise<void>((resolve) => (arrived = resolve))
  const release = new Promise<void>((resolve) => (unblock = resolve))
  return { arrived, reached, unblock, release }
}

afterEach(() => {
  clearActiveAgentBrokerEndpoint()
  vi.unstubAllEnvs()
})

it.runIf(process.platform === 'darwin' && Boolean(guard))(
  'runs ordinary gh through the real guard after startup in owner chats and workers',
  async () => {
    vi.stubEnv('KNOTPORT_GITHUB_BROKER', undefined)
    const root = await mkdtemp('/private/tmp/kp-gh-')
    const calls: { path: string; method: string | undefined; body: unknown }[] = []
    let checkHostBroker = false
    let signedIn = true
    let writeStatus = 201
    let applyLabels = true
    const providers: CodexAppServerConnection[] = []
    let bot: Pick<Bot, 'id' | 'paused' | 'projectId' | 'projectGitHubIssueRepo'> | undefined
    const repos = ['repo', 'other'].map((name) => ({
      id: name,
      path: join(root, 'workspace'),
      displayName: name,
      badgeColor: '',
      addedAt: 0,
      gitRemoteIdentity: {
        canonicalKey: `github.com/fixture/${name}`,
        remoteName: 'origin',
        remoteUrl: `https://github.com/fixture/${name}`
      }
    }))
    const project = {
      id: 'fixture-project',
      displayName: 'Fixture project',
      badgeColor: '',
      sourceRepoIds: repos.map(({ id }) => id),
      createdAt: 0,
      updatedAt: 0
    }
    const store = {
      getProjects: () => [project],
      getRepoForHost: (id: string) => repos.find((entry) => entry.id === id)
    }
    const endpoint = join(root, 'rpc.sock')
    const server = createServer((client) => {
      let frame = ''
      client.setEncoding('utf8')
      client.on('data', (chunk) => {
        frame += String(chunk)
        if (!frame.endsWith('\n')) {
          return
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- The fixture receives native broker request frames.
        const request = JSON.parse(frame) as RpcRequest
        if (checkHostBroker) {
          void handleGithubBrokerRpc(request, { getRuntimeId: () => 'fixture-host' }).then(
            (result) => client.end(`${JSON.stringify(result)}\n`)
          )
          return
        }
        void runGithubBrokerCommand(
          request.agentCapabilityToken,
          request.params,
          undefined,
          {
            loadCredential: async () => {
              if (!signedIn) {
                throw new GitHubBrokerCredentialError('sign-in-required')
              }
              return {
                value: 'synthetic-fixture-credential',
                isCurrent: async () => signedIn,
                invalidate: () => {}
              }
            },
            fetch: async (url, init) => {
              const { pathname } = new URL(url)
              const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
              calls.push({ path: pathname, method: init.method, body })
              if (init.method === 'POST') {
                if (writeStatus === 0) {
                  throw new Error('Fixture lost its response')
                }
                return Response.json(
                  {
                    html_url: issueUrl,
                    labels: applyLabels ? body.labels?.map((name: string) => ({ name })) : []
                  },
                  { status: writeStatus }
                )
              }
              if (pathname === `/repos/${repo}/pulls/7`) {
                return Response.json({
                  number: 7,
                  title: 'Fixture pull',
                  head: { sha: 'a'.repeat(40) }
                })
              }
              if (pathname === `/repos/${repo}/commits/${'a'.repeat(40)}/check-runs`) {
                return Response.json({
                  check_runs: [
                    { name: 'Fixture check', status: 'completed', conclusion: 'success' }
                  ]
                })
              }
              const data = pathname === '/user' ? { login: 'fixture-owner' } : { name: 'repo' }
              return Response.json(pathname.endsWith('/issues') ? [{ number: 1 }] : data)
            }
          },
          undefined,
          (principal) => botHomeGithubGrantIsCurrent(principal, bot, store)
        ).then(
          (result) => client.end(`${JSON.stringify({ ok: true, result })}\n`),
          (error: Error) =>
            client.end(`${JSON.stringify({ ok: false, error: { message: error.message } })}\n`)
        )
      })
    })
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(endpoint, resolve)
      })
      await chmod(endpoint, 0o600)
      setActiveAgentBrokerEndpoint(endpoint)

      const home = join(root, 'home')
      const cwd = join(root, 'workspace')
      const customBin = join(root, 'custom-bin')
      const shimDir = join(root, 'shims')
      const config = join(home, '.config', 'gh')
      await Promise.all([mkdir(cwd), mkdir(customBin), mkdir(config, { recursive: true })])
      await Promise.all([
        writeFile(join(customBin, 'gh'), '#!/bin/sh\nprintf "unguarded fixture gh\\n"\n', {
          mode: 0o755
        }),
        writeFile(join(home, '.zprofile'), `export PATH="${customBin}:$PATH"\n`),
        writeFile(join(config, 'hosts.yml'), 'synthetic credential file')
      ])
      const env = { HOME: home, ZDOTDIR: home, PATH: `${customBin}:/usr/bin:/bin` }
      const settings: AgentSandboxLaunchOptions = {
        actsFor: 'owner',
        sessionId: `owner-${root.split('/').at(-1)}`,
        shimDir,
        binaryPath: guard
      }
      const scoped = { repository: repo }
      const homeScope = githubBrokerScopeForHome(repos.slice(0, 1))
      const homeChat = (
        script: string,
        options: Partial<AgentSandboxLaunchOptions> = {},
        launchEnv = env
      ) => {
        const launch = wrapProviderProcessLaunchWithWorkspaceSandbox({
          command: '/bin/zsh',
          args: ['-c', script],
          cwd,
          env: launchEnv,
          sandbox: { ...settings, githubBrokerScope: homeScope, ...options }
        })
        expect(launch.sandboxed).toBe(true)
        return exec(launch.command, launch.args, { cwd, env: launch.env })
      }
      const worker = (
        script: string,
        options: Partial<AgentSandboxLaunchOptions> = {},
        launchEnv = env
      ) => {
        const launch = wrapWorkerTerminalCommandWithWorkspaceSandbox({
          launchCommand: script,
          cwd,
          env: launchEnv,
          sandbox: { ...settings, githubBrokerScope: scoped, ...options }
        })
        expect(launch.sandboxed).toBe(true)
        return exec('/bin/zsh', ['-lc', launch.launchCommand], { cwd, env: launch.env })
      }
      const create = `printf 'fixture body\\n' | gh issue create -R ${repo} --title 'Fixture issue' --body-file - --label bug --label 'high priority,triage'`

      if (gh) {
        const nativePath = { ...env, PATH: `${dirname(gh)}:/usr/bin:/bin` }
        expect((await homeChat('gh --version', {}, nativePath)).stdout).toContain('gh version')
        expect((await homeChat('gh repo view --help', {}, nativePath)).stdout).toContain(
          'gh repo view'
        )
        expect(calls).toHaveLength(0)
        expect(await readFile(join(config, 'hosts.yml'), 'utf8')).toBe('synthetic credential file')
      }

      expect((await homeChat(`gh repo view ${repo}`)).stdout).toContain('"name": "repo"')
      expect(
        (await homeChat(`gh auth status; /bin/sh -c 'gh issue list -R ${repo}'`)).stdout
      ).toContain('Logged in to github.com account fixture-owner')
      expect((await worker('gh repo view && /bin/sh -c "gh issue list"')).stdout).toContain(
        '"number": 1'
      )
      const beforePullReads = calls.length
      const { stdout: pullReads } = await homeChat(
        `gh pr view 7 -R ${repo} && gh pr checks 7 -R ${repo}`
      )
      expect(pullReads).toContain('Fixture pull')
      expect(pullReads).toContain('Fixture check')
      expect(calls.slice(beforePullReads).map(({ path, method }) => [method, path])).toEqual([
        ['GET', `/repos/${repo}/pulls/7`],
        ['GET', `/repos/${repo}/pulls/7`],
        ['GET', `/repos/${repo}/commits/${'a'.repeat(40)}/check-runs`]
      ])
      expect((await homeChat(create)).stdout.trim()).toBe(issueUrl)
      expect(calls.filter(({ method }) => method === 'POST')).toEqual([
        {
          path: `/repos/${repo}/issues`,
          method: 'POST',
          body: {
            title: 'Fixture issue',
            body: 'fixture body\n',
            labels: ['bug', 'high priority', 'triage']
          }
        }
      ])

      await expect(homeChat('gh issue list')).rejects.toThrow('choose a repository')
      await expect(homeChat(`gh repo view ${repo} --repo ${repo}`)).rejects.toThrow(
        'one GitHub repository'
      )
      await expect(homeChat('gh repo view -R fixture/other')).rejects.toThrow(
        'outside the Home Chat scope'
      )
      await expect(
        homeChat(create, {
          githubBrokerScope: { repositories: [scoped, { ...scoped, account: 'another-owner' }] }
        })
      ).rejects.toThrow('multiple account bindings')
      expect((await worker('gh repo view', { profile: 'read-only' })).stdout).toContain(
        '"name": "repo"'
      )
      await expect(worker(create, { profile: 'read-only' })).rejects.toThrow(
        'read-only GitHub access'
      )
      expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(1)

      signedIn = false
      await expect(homeChat(`gh issue list -R ${repo}`)).rejects.toThrow(
        'gh auth login --hostname github.com'
      )
      signedIn = true
      writeStatus = 403
      await expect(homeChat(create)).rejects.toThrow('Check that the signed-in account can access')
      writeStatus = 0
      await expect(homeChat(create)).rejects.toThrow(
        'Check the repository’s issue list before retrying'
      )
      expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(3)
      writeStatus = 201
      applyLabels = false
      expect((await homeChat(create)).stdout).toContain(`${issueUrl}\nGitHub created the issue`)
      expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(4)

      await expect(homeChat('cat "$HOME/.config/gh/hosts.yml" >/dev/null')).rejects.toThrow(
        'Operation not permitted'
      )
      await expect(homeChat('gh auth token')).rejects.toThrow()
      const before = calls.length
      await worker('gh repo view', { actsFor: 'non_owner' }).catch(() => {})
      await homeChat(`gh repo view ${repo}`, { actsFor: 'non_owner' }).catch(() => {})
      await expect(
        homeChat(`gh repo view ${repo}`, { botId: 'fixture-bot', principalKind: 'bot' })
      ).rejects.toThrow('GitHub broker is disconnected')
      expect(calls).toHaveLength(before)

      clearActiveAgentBrokerEndpoint()
      await expect(homeChat(`gh repo view ${repo}`)).rejects.toThrow(
        'GitHub broker is disconnected'
      )
      if (gh) {
        const nativePath = { ...env, PATH: `${dirname(gh)}:/usr/bin:/bin` }
        expect((await homeChat('gh --version', {}, nativePath)).stdout).toContain('gh version')
      }
      expect(calls).toHaveLength(before)

      // A fresh provider receives its own capability. Running providers keep the capability they
      // were launched with, even when the owner clears or selects a repository again.
      setActiveAgentBrokerEndpoint(endpoint)
      const mockProvider = join(cwd, 'mock-provider.mjs')
      await writeFile(
        mockProvider,
        await readFile(new URL('./__fixtures__/github-owner-provider.mjs', import.meta.url))
      )
      bot = { id: 'fixture-bot', paused: false, projectId: project.id }
      const choose = (repoId: string, grantId: string) => {
        if (!bot) {
          throw new Error('The fixture bot is missing')
        }
        bot.projectGitHubIssueRepo = {
          projectId: project.id,
          repoId,
          repository: `fixture/${repoId}`,
          grantId
        }
      }
      const start = async (method = 'thread/start', botTurnSpawnToken?: string) => {
        const scope = githubBrokerScopeForBotHome(bot, store)

        const fixtureKeys = new Set([
          ...Object.keys(env),
          'USER',
          AGENT_RPC_ENDPOINT_ENV,
          GITHUB_BROKER_STATUS_ENV,
          GITHUB_BROKER_TOKEN_ENV,
          KNOTPORT_GUARD_BIN_ENV,
          KNOTPORT_GUARD_POLICY_JSON_ENV,
          KNOTPORT_RUNTIME_SHIM_DIR_ENV
        ])
        const provider = await openCodexAppServerConnection({
          command: process.execPath,
          args: [mockProvider],
          cwd,
          env,
          envToDelete: Object.keys(process.env).filter((key) => !fixtureKeys.has(key)),
          sandbox: {
            ...settings,
            principalKind: 'bot',
            botId: bot?.id,
            githubBrokerScope:
              checkHostBroker && !botTurnSpawnToken
                ? undefined
                : scope && { ...scope, botTurnSpawnToken }
          }
        })
        providers.push(provider)
        await provider.request(method, { threadId: 'fixture-thread', cwd })
        return provider
      }
      const run = (provider: CodexAppServerConnection, script: string) =>
        provider.request('fixture/exec', { script })

      const withoutGrant = await start()
      await expect(run(withoutGrant, 'gh issue list')).resolves.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('Open the repository in Knotport')
      })
      choose('repo', '1750ade6-f6d1-4f0f-8aab-44982b5a0512')
      await expect(run(withoutGrant, 'gh issue list')).resolves.toMatchObject({ code: 1 })
      await withoutGrant.close()
      const granted = await start('thread/resume')
      await expect(run(granted, 'gh issue list')).resolves.toMatchObject({
        code: 0,
        stdout: expect.stringContaining('"number": 1')
      })
      expect(calls.at(-1)?.path).toBe(`/repos/${repo}/issues`)

      bot.projectGitHubIssueRepo = undefined
      const callsAtClear = calls.length
      await expect(run(granted, 'gh issue list')).resolves.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('GitHub issue access for this bot changed')
      })
      const cleared = await start('thread/resume')
      await expect(run(cleared, 'gh issue list')).resolves.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('Open the repository in Knotport')
      })
      await cleared.close()
      choose('repo', '232044ff-e99d-43d4-a694-635d409ae67a')
      await expect(run(granted, 'gh issue list')).resolves.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('GitHub issue access for this bot changed')
      })
      expect(calls).toHaveLength(callsAtClear)
      await granted.close()
      const restarted = await start('thread/resume')
      applyLabels = true
      await expect(run(restarted, create)).resolves.toMatchObject({
        code: 0,
        stdout: `${issueUrl}\n`
      })
      expect(calls.filter(({ method }) => method === 'POST')).toHaveLength(5)
      // A selected scope from an earlier provider is also barred by the production host broker.
      checkHostBroker = true
      const callsBeforeRefusals = calls.length
      for (const script of ['gh issue list', create, create]) {
        await expect(run(restarted, script)).resolves.toMatchObject({
          code: 1,
          stderr: expect.stringContaining('Open the repository in Knotport')
        })
      }
      expect(calls).toHaveLength(callsBeforeRefusals)
      checkHostBroker = false
      choose('other', '9be27ad3-5e6d-4051-a10f-44d8524ccffe')
      await expect(run(restarted, 'gh issue list')).resolves.toMatchObject({ code: 1 })
      const switched = await start('thread/resume')
      await expect(run(switched, `gh issue list -R ${repo}`)).resolves.toMatchObject({ code: 1 })
      await expect(run(switched, 'gh issue list')).resolves.toMatchObject({ code: 0 })
      expect(calls.at(-1)?.path).toBe('/repos/fixture/other/issues')

      checkHostBroker = true
      choose('repo', randomUUID())
      loadFixtureCredential.mockImplementation(async () => ({
        value: 'synthetic-owner-turn-credential',
        isCurrent: async () => true,
        invalidate: () => {}
      }))
      const upstream = deferredRead()
      let holdRead = false
      fetchFixtureGithub.mockImplementation(async (url, init) => {
        const path = new URL(url).pathname
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined
        calls.push({ path, method: init.method, body })
        if (init.method === 'POST') {
          return Response.json({
            html_url: issueUrl,
            labels: body.labels.map((name: string) => ({ name }))
          })
        }
        if (holdRead) {
          upstream.arrived()
          await upstream.release
        }
        return Response.json(path.endsWith('/issues') ? [{ number: 81 }] : { name: 'repo' })
      })
      let fence = 0
      const directOwner = async (messageId: string) => {
        const scope = githubBrokerScopeForBotHome(bot, store)
        if (!scope || !bot || !settings.sessionId) {
          throw new Error('Missing owner-turn fixture scope')
        }
        const spawnToken = randomUUID()
        recordBotOwnerGithubSend(settings.sessionId, messageId, {
          botId: bot.id,
          scope,
          currentScope: () => githubBrokerScopeForBotHome(bot, store)
        })
        expect(
          reserveBotOwnerGithubTurn(settings.sessionId, messageId, spawnToken, ++fence, true)
        ).toBeTruthy()
        const provider = await start('thread/resume', spawnToken)
        return {
          provider,
          begin: () =>
            provider.request('turn/start', {
              threadId: 'fixture-thread',
              clientUserMessageId: messageId,
              sandboxPolicy: { type: 'dangerFullAccess' }
            }),
          finish: () => provider.request('fixture/end-turn', { threadId: 'fixture-thread' })
        }
      }
      const ownerTurn = await directOwner('direct-owner')
      const beforeOwnerTurn = calls.length
      await expect(run(ownerTurn.provider, 'gh issue list')).resolves.toMatchObject({ code: 1 })
      expect(calls).toHaveLength(beforeOwnerTurn)
      await ownerTurn.begin()
      loadFixtureCredential.mockRejectedValueOnce(
        new GitHubBrokerCredentialError('sign-in-required')
      )
      await expect(run(ownerTurn.provider, 'gh issue list')).resolves.toMatchObject({
        code: 1,
        stderr: expect.stringContaining('gh auth login --hostname github.com in your own terminal')
      })
      expect(calls).toHaveLength(beforeOwnerTurn)
      await expect(run(ownerTurn.provider, 'gh issue list')).resolves.toMatchObject({
        code: 0,
        stdout: expect.stringContaining('"number": 81')
      })
      await expect(run(ownerTurn.provider, 'gh repo view')).resolves.toMatchObject({
        code: 0,
        stdout: expect.stringContaining('repo')
      })
      await expect(run(ownerTurn.provider, create)).resolves.toMatchObject({
        code: 0,
        stdout: `${issueUrl}\n`
      })
      expect(calls.slice(beforeOwnerTurn).filter(({ method }) => method === 'POST')).toEqual([
        {
          path: '/repos/fixture/repo/issues',
          method: 'POST',
          body: {
            title: 'Fixture issue',
            body: 'fixture body\n',
            labels: ['bug', 'high priority', 'triage']
          }
        }
      ])

      holdRead = true
      const late = run(ownerTurn.provider, 'gh issue list')
      await upstream.reached
      await ownerTurn.finish()
      upstream.unblock()
      holdRead = false
      await expect(late).resolves.toMatchObject({ code: 1 })
      const afterFinish = calls.length
      for (const source of ['teammate', 'scheduled']) {
        await expect(
          ownerTurn.provider.request('turn/start', {
            threadId: 'fixture-thread',
            clientUserMessageId: source
          })
        ).rejects.toThrow('reserved for one direct Bot Home turn')
        await expect(run(ownerTurn.provider, create)).resolves.toMatchObject({ code: 1 })
      }
      expect(calls).toHaveLength(afterFinish)
      await ownerTurn.provider.close()
      const anotherOwner = await directOwner('next-direct-owner')
      await anotherOwner.begin()
      await expect(run(anotherOwner.provider, 'gh issue list')).resolves.toMatchObject({ code: 0 })
      choose('other', randomUUID())
      await expect(run(anotherOwner.provider, create)).resolves.toMatchObject({ code: 1 })
      expect(calls).toHaveLength(afterFinish + 1)

      // Worker scopes are separate from the Bot Home token, including terminal sessions.
      vi.stubEnv('KNOTPORT_GITHUB_BROKER', '0')
      const beforeDeniedWorkers = calls.length
      const inherited = { ...env, GH_TOKEN: 'synthetic-inherited-credential' }
      for (const dispatch of ['ctx_scheduled', 'ctx_teammate']) {
        const notAuthorized = { sessionId: dispatch, githubWorkerDispatch: true as const }
        for (const command of ['gh issue list', create]) {
          await expect(
            worker(`test -z "\${GH_TOKEN:-}" || exit 91; ${command}`, notAuthorized, inherited)
          ).rejects.toMatchObject({ code: 1 })
          await expect(
            homeChat(
              command,
              {
                ...notAuthorized,
                githubBrokerScope: undefined
              },
              inherited
            )
          ).rejects.toMatchObject({ code: 1 })
        }
      }
      expect(calls).toHaveLength(beforeDeniedWorkers)
      let workerAuthorized = true
      const githubWorkerAuthority = {
        dispatchId: 'ctx_direct_worker',
        repository: { repoId: repos[0]!.id, repository: repo },
        isCurrent: () => workerAuthorized
      }
      const ownerWorker = {
        sessionId: githubWorkerAuthority.dispatchId,
        githubWorkerDispatch: true as const,
        githubWorkerAuthority,
        githubBrokerScope: workerRepositoryScope(repos[0], { githubWorkerAuthority })
      }
      const retainedWorker = wrapWorkerTerminalCommandWithWorkspaceSandbox({
        launchCommand: 'gh issue list',
        cwd,
        env,
        sandbox: { ...settings, ...ownerWorker }
      })
      expect(
        (
          await exec('/bin/zsh', ['-lc', retainedWorker.launchCommand], {
            cwd,
            env: retainedWorker.env
          })
        ).stdout
      ).toContain('"number": 81')
      workerAuthorized = false
      await expect(
        exec('/bin/zsh', ['-lc', retainedWorker.launchCommand], {
          cwd,
          env: retainedWorker.env
        })
      ).rejects.toMatchObject({ code: 1 })
      expect(calls).toHaveLength(beforeDeniedWorkers + 1)

      // Guarded commands below use the real host credential loader and an isolated host PATH.
      const hostBin = join(root, 'host-bin')
      const hostHome = join(root, 'host-home')
      const hostGh = join(hostBin, 'gh')
      await Promise.all([mkdir(hostBin), mkdir(hostHome)])
      vi.stubEnv('PATH', hostBin)
      vi.stubEnv('HOME', hostHome)
      vi.stubEnv('GH_CONFIG_DIR', hostHome)
      vi.stubEnv('KNOTPORT_GITHUB_BROKER', undefined)
      const { githubBrokerCredential } = await vi.importActual<{
        githubBrokerCredential: (
          principal: GitHubBrokerPrincipal
        ) => Promise<GitHubBrokerCredential>
      }>('./github-broker-credentials')
      loadFixtureCredential.mockImplementation(githubBrokerCredential)
      workerAuthorized = true
      const projectScope = githubBrokerScopeForRepo(repos[0])
      expect(projectScope?.repository).toBe(repo)
      const firstUse = [
        (script: string) => homeChat(script, { githubBrokerScope: projectScope }),
        (script: string) => worker(script, ownerWorker)
      ]
      const assertRefusal = async (message: string) => {
        const before = calls.length
        for (const shell of firstUse) {
          const refusal = await shell('gh issue list').catch((error: unknown) => error)
          expect(refusal).toMatchObject({ code: 1, stderr: expect.stringContaining(message) })
          for (const sensitive of [
            hostHome,
            hostGh,
            '/fixture/private',
            'synthetic-host-credential'
          ]) {
            expect(refusal).toMatchObject({ stderr: expect.not.stringContaining(sensitive) })
          }
        }
        expect(calls).toHaveLength(before)
      }

      const signIn =
        'The host GitHub account is unavailable. Run gh auth login --hostname github.com in your own terminal on the Knotport host, then retry. For a repository with a saved account, sign in to that account.'
      const unknown =
        'The host GitHub account is unavailable. Check that gh works in your own terminal on the Knotport host, then retry.'
      await assertRefusal(
        'The GitHub CLI (gh) is missing on the Knotport host. Install it there, then run gh auth login --hostname github.com in your own terminal.'
      )
      await writeFile(
        hostGh,
        "#!/bin/sh\nprintf '%s\\n' 'no oauth token found for github.com' >&2\nexit 1\n",
        {
          mode: 0o755
        }
      )
      await assertRefusal(signIn)
      await writeFile(
        hostGh,
        "#!/bin/sh\nprintf '%s\\n' 'keyring unavailable: /fixture/private synthetic-host-credential' >&2\nexit 1\n"
      )
      await assertRefusal(unknown)
      await writeFile(hostGh, '#!/fixture/private/nonexistent-shell\n')
      await assertRefusal(unknown)

      await writeFile(hostGh, "#!/bin/sh\nprintf '%s\\n' 'synthetic-host-credential'\n")
      const beforeSignedIn = calls.length
      for (const shell of firstUse) {
        const read = await shell('gh issue list')
        expect(read.stdout).toContain('"number": 81')
        expect(read.stdout).not.toContain('synthetic-host-credential')
      }
      expect(calls.slice(beforeSignedIn)).toEqual([
        { path: '/repos/fixture/repo/issues', method: 'GET', body: undefined },
        { path: '/repos/fixture/repo/issues', method: 'GET', body: undefined }
      ])
      const beforeNoOwner = calls.length
      const beforeNoOwnerCredentials = loadFixtureCredential.mock.calls.length
      await expect(
        worker('gh issue list', { ...ownerWorker, actsFor: 'non_owner' })
      ).rejects.toMatchObject({ code: 1 })
      expect(calls).toHaveLength(beforeNoOwner)
      expect(loadFixtureCredential.mock.calls).toHaveLength(beforeNoOwnerCredentials)
    } finally {
      await Promise.allSettled(providers.map((provider) => provider.close()))
      await new Promise<void>((resolve) => server.close(() => resolve()))
      await rm(root, { recursive: true, force: true })
    }
  }
)
