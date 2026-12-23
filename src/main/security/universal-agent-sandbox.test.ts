import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { promisify } from 'node:util'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { ProviderProcessSpawner } from '../provider-process/provider-process-spawn'
import * as providerOwnership from '../provider-process/provider-ownership-journal'
import { createClaudeCodeProcessSpawn } from '../claude/child-process/claude-agent-sdk-process-spawn'
import { spawnCodexAppServerConnection } from '../codex/app-server/codex-app-server-connection'
import { createAcpAgentConnection } from '../acp/process/acp-agent-connection'
import { createOpenCodeAcpConnection } from '../opencode/acp/opencode-acp-connection'
import { JsonlRpcAgentConnection } from '../jsonl-rpc/agent-connection'
import {
  clearActiveOwnerControlSocketPath,
  setActiveOwnerControlSocketPath,
  clearActiveAgentBrokerEndpoint,
  setActiveAgentBrokerEndpoint
} from './owner-control-socket-slot'
import { GITHUB_BROKER_TOKEN_ENV } from '../../shared/security/github-broker-contract'
import { resolveAgentTerminalCreateOptions } from '../runtime/terminal/launch/runtime-agent-terminal-startup'
import { prepareWorkspaceSandbox } from './workspace-sandbox-guard'
import { resolveKnotportGuardBinary } from './knotport-guard-bridge'
import {
  ensureRuntimeShimsDirAsync,
  KNOTPORT_GUARD_BIN_ENV,
  KNOTPORT_GUARD_POLICY_JSON_ENV,
  KNOTPORT_RUNTIME_SHIM_DIR_ENV
} from './runtime-shims'
import {
  setGlobalWorkspaceSandboxEnabled,
  wrapAgentSpawnWithWorkspaceSandbox,
  wrapWorkerTerminalCommandWithWorkspaceSandbox
} from './universal-agent-sandbox'

const execFileAsync = promisify(execFile)

vi.mock('./github-broker-prewarm', () => ({ prewarmGithubBroker: vi.fn() }))

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeChild() {
  const child = new EventEmitter() as EventEmitter & {
    pid: number
    stdin: PassThrough
    stdout: PassThrough
    stderr: PassThrough
    killed: boolean
    exitCode: number | null
    signalCode: NodeJS.Signals | null
    kill: ReturnType<typeof vi.fn>
  }
  child.pid = 42424
  child.stdin = new PassThrough()
  child.stdout = new PassThrough()
  child.stderr = new PassThrough()
  child.killed = false
  child.exitCode = null
  child.signalCode = null
  child.kill = vi.fn(() => {
    child.killed = true
    return true
  })
  return child
}

beforeAll(async () => {
  await prepareWorkspaceSandbox(process.platform, makeTempDir('sandbox-shims-'))
})

afterEach(() => {
  setGlobalWorkspaceSandboxEnabled(true)
  clearActiveOwnerControlSocketPath()
  clearActiveAgentBrokerEndpoint()
  vi.unstubAllEnvs()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('universal-agent-sandbox', () => {
  const guardBin = resolveKnotportGuardBinary()

  it.runIf(process.platform === 'darwin')(
    'preserves the guarded gh PATH in authorized Codex threads at start and resume',
    async () => {
      const ownership = vi.spyOn(providerOwnership, 'providerOwnershipBootId').mockReturnValue(null)
      onTestFinished(() => {
        ownership.mockRestore()
      })
      vi.stubEnv('KNOTPORT_GITHUB_BROKER', undefined)
      const cwd = makeTempDir('kp-gh-workspace-')
      const shimDir = join(cwd, 'shims')
      const homeDir = join(cwd, 'home')
      setActiveAgentBrokerEndpoint(join(cwd, 'agent.sock'))

      for (const actsFor of ['owner', 'non_owner'] as const) {
        const child = makeFakeChild()
        const captured: unknown[] = []
        child.stdin.on('data', (bytes: Buffer) => {
          const request = JSON.parse(bytes.toString())
          captured.push(request.params.config)
          child.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: request.id, result: {} })}\n`)
        })
        const connection = await spawnCodexAppServerConnection(
          {
            command: '/usr/local/bin/codex',
            args: ['app-server'],
            cwd,
            env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin', HOME: homeDir },
            sandbox: {
              actsFor,
              workspaceSandboxEnabled: true,
              sessionId: `fixture-${actsFor}`,
              githubBrokerScope: { repository: 'fixture/repo' },
              shimDir,
              binaryPath: '/usr/bin/true'
            }
          },
          {},
          (spec) => {
            expect(spec.env?.PATH?.split(delimiter)[0]).toBe(shimDir)
            expect(Boolean(spec.env?.[GITHUB_BROKER_TOKEN_ENV])).toBe(actsFor === 'owner')
            return child as never
          }
        )
        try {
          await connection.request('thread/start', { config: { 'features.plugins': false } })
          await connection.request('thread/resume', { threadId: 'fixture' })
          await connection.request('thread/fork', { threadId: 'fixture' })
          const guardedConfig = {
            allow_login_shell: false,
            'shell_environment_policy.set.PATH': `${shimDir}:/opt/homebrew/bin:/usr/bin:/bin`
          }
          expect(captured).toEqual(
            actsFor === 'owner'
              ? [{ 'features.plugins': false, ...guardedConfig }, guardedConfig, guardedConfig]
              : [{ 'features.plugins': false }, undefined, undefined]
          )
        } finally {
          child.stdout.end()
          child.stderr.end()
          child.exitCode = 0
          child.emit('exit', 0, null)
          await connection.close()
        }
      }
    }
  )

  it('builds workspace-yolo, read-only, confined-chat policies and passes through host-admin / disabled cleanly', () => {
    const root = makeTempDir('kp-uas-unit-')
    const workspace = join(root, 'workspace')
    const convScope = join(root, 'conv-scope')
    const scratch = join(root, 'bot-scratch')
    const botHome = join(root, 'bot-home')
    const refRoot = join(root, 'reference')
    const ownerSocket = join(root, 'o-1234-rt.sock')
    const shimDir = join(root, 'shims')

    setActiveOwnerControlSocketPath(ownerSocket)

    // 1. workspace-yolo wraps with knotport-guard exec, filters immutable/secret paths, denies owner socket, prepends shims.
    const yolo = wrapAgentSpawnWithWorkspaceSandbox({
      command: '/usr/bin/env',
      args: ['node', '-v'],
      cwd: workspace,
      env: {
        PATH: '/usr/bin:/bin',
        CUSTOM_FLAG: '1',
        SSH_AUTH_SOCK: '/tmp/agent.sock',
        AWS_SECRET_ACCESS_KEY: 'secret-aws'
      },
      botId: 'bot-alpha',
      botHomeDir: botHome,
      botScratchDir: scratch,
      conversationScopeDir: convScope,
      writableRoots: [
        join(workspace, 'SOUL.md'),
        join(workspace, 'bot.json'),
        join(workspace, 'AGENTS.md'),
        join(workspace, '.knotport'),
        join(root, 'extra-writable')
      ],
      readableRoots: [refRoot],
      profile: 'workspace-yolo',
      workspaceSandboxEnabled: true,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })

    expect(yolo.sandboxed).toBe(true)
    expect(yolo.shimsEnabled).toBe(true)
    expect(yolo.shimDir).toBe(shimDir)
    expect(yolo.command).toBe(guardBin ?? '/usr/bin/true')
    expect(yolo.args[0]).toBe('exec')
    expect(yolo.args).toContain('--')
    expect(yolo.args.slice(-3)).toEqual(['/usr/bin/env', 'node', '-v'])
    expect(yolo.env.PATH.split(delimiter)[0]).toBe(shimDir)
    expect(yolo.env[KNOTPORT_GUARD_BIN_ENV]).toBe(guardBin ?? '/usr/bin/true')
    expect(yolo.env[KNOTPORT_GUARD_POLICY_JSON_ENV]).toBeTruthy()
    expect(yolo.writableRoots).toContain(workspace)
    expect(yolo.writableRoots).toContain(convScope)
    expect(yolo.writableRoots).toContain(scratch)
    expect(yolo.writableRoots).not.toContain(join(workspace, 'SOUL.md'))
    expect(yolo.writableRoots).not.toContain(join(workspace, 'bot.json'))
    expect(yolo.writableRoots).not.toContain(join(workspace, 'AGENTS.md'))
    expect(yolo.writableRoots).not.toContain(join(workspace, '.knotport'))
    expect(yolo.deniedReadPaths).toContain(ownerSocket)

    const parsedPolicy = JSON.parse(yolo.sandboxPolicyJson!) as {
      profile: string
      owner_control_socket: string | null
      extra_denied_secret_paths: string[]
      env_allowlist: string[]
      writable_roots: string[]
      readable_roots: string[]
    }
    expect(parsedPolicy.profile).toBe('workspace-yolo')
    expect(parsedPolicy.owner_control_socket).toBe(ownerSocket)
    expect(parsedPolicy.extra_denied_secret_paths).toContain(ownerSocket)
    expect(parsedPolicy.readable_roots).toContain(refRoot)
    expect(parsedPolicy.readable_roots).toContain(shimDir)
    expect(parsedPolicy.env_allowlist).toContain('CUSTOM_FLAG')
    expect(parsedPolicy.env_allowlist).toContain(KNOTPORT_GUARD_BIN_ENV)
    expect(parsedPolicy.env_allowlist).toContain(KNOTPORT_GUARD_POLICY_JSON_ENV)
    expect(parsedPolicy.env_allowlist).not.toContain('SSH_AUTH_SOCK')
    expect(parsedPolicy.env_allowlist).not.toContain('AWS_SECRET_ACCESS_KEY')

    // 2. With the workspace sandbox opted in, confined-chat isolates to conversationScopeDir.
    const confined = wrapAgentSpawnWithWorkspaceSandbox({
      command: 'claude',
      args: ['--print'],
      cwd: workspace,
      conversationScopeDir: convScope,
      profile: 'confined-chat',
      workspaceSandboxEnabled: true,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    expect(confined.sandboxed).toBe(true)
    expect(confined.writableRoots).toEqual([])
    const confinedPolicy = JSON.parse(confined.sandboxPolicyJson!) as {
      profile: string
      confined_dir: string | null
    }
    expect(confinedPolicy.profile).toBe('confined-chat')
    expect(confinedPolicy.confined_dir).toBe(convScope)

    // 3. read-only profile propagates cleanly.
    const readOnly = wrapAgentSpawnWithWorkspaceSandbox({
      command: 'codex',
      args: ['app-server'],
      cwd: workspace,
      profile: 'read-only',
      workspaceSandboxEnabled: true,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    expect(readOnly.sandboxed).toBe(true)
    expect(JSON.parse(readOnly.sandboxPolicyJson!).profile).toBe('read-only')

    // 4. host-admin passes through completely unchanged.
    const hostAdmin = wrapAgentSpawnWithWorkspaceSandbox({
      command: 'claude',
      args: ['--version'],
      cwd: workspace,
      env: { PATH: '/usr/bin:/bin' },
      profile: 'host-admin',
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    expect(hostAdmin.sandboxed).toBe(false)
    expect(hostAdmin.shimsEnabled).toBe(false)
    expect(hostAdmin.command).toBe('claude')
    expect(hostAdmin.args).toEqual(['--version'])
    expect(hostAdmin.env.PATH).toBe('/usr/bin:/bin')

    // 5. workspaceSandboxEnabled: false passes through cleanly without wrapping.
    const disabled = wrapAgentSpawnWithWorkspaceSandbox({
      command: 'codex',
      args: ['app-server'],
      cwd: workspace,
      env: { PATH: '/usr/bin:/bin' },
      workspaceSandboxEnabled: false,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    expect(disabled.sandboxed).toBe(false)
    expect(disabled.command).toBe('codex')
    expect(disabled.args).toEqual(['app-server'])
    expect(disabled.env.PATH).toBe('/usr/bin:/bin')

    // 6. Missing binary passes through cleanly without wrapping.
    const missingBin = wrapAgentSpawnWithWorkspaceSandbox({
      command: 'gemini',
      args: ['--acp'],
      cwd: workspace,
      binaryPath: null,
      platform: 'darwin'
    })
    expect(missingBin.sandboxed).toBe(false)
    expect(missingBin.command).toBe('gemini')
    expect(missingBin.args).toEqual(['--acp'])

    // 7. Idempotent: already wrapped knotport-guard exec is not double-wrapped.
    const rewrapped = wrapAgentSpawnWithWorkspaceSandbox({
      command: yolo.command,
      args: yolo.args,
      cwd: workspace,
      env: yolo.env,
      workspaceSandboxEnabled: true,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    expect(rewrapped.sandboxed).toBe(true)
    expect(rewrapped.command).toBe(yolo.command)
    expect(rewrapped.args).toEqual(yolo.args)
  })

  it.runIf(process.platform !== 'win32' && Boolean(guardBin))(
    'routes Claude, Codex, ACP (antigravity/gemini/opencode/opencode2/kimi/aug), Pi, and terminal workers through workspace sandbox + PATH shims while leaving interactive user terminals untouched',
    async () => {
      const root = makeTempDir('kp-uas-runtimes-')
      const workspace = join(root, 'workspace')
      const shimDir = join(root, 'shims')
      mkdirSync(workspace, { recursive: true })

      const assertSandboxedSpec = (
        spec: Parameters<ProviderProcessSpawner>[0],
        expectedTargetCmd: string
      ) => {
        // Under POSIX supervision, `spec.command` is the wrapped root binary (`knotport-guard`).
        const argv = [spec.program, ...(spec.args ?? [])]
        const guardIdx = argv.indexOf(guardBin!)
        expect(guardIdx).toBeGreaterThanOrEqual(0)
        expect(argv[guardIdx + 1]).toBe('exec')
        expect(argv[guardIdx + 2]).toBe('--policy-json')
        const sepIdx = argv.indexOf('--', guardIdx + 3)
        expect(sepIdx).toBeGreaterThan(guardIdx + 3)
        expect(argv[sepIdx + 1]).toBe(expectedTargetCmd)
        expect(spec.env?.PATH?.split(delimiter)[0]).toBe(shimDir)
        expect(spec.env?.[KNOTPORT_GUARD_BIN_ENV]).toBe(guardBin)
        expect(spec.env?.[KNOTPORT_GUARD_POLICY_JSON_ENV]).toBeTruthy()
      }

      // 1. Claude structured CLI spawn
      const claudeSpecs: Parameters<ProviderProcessSpawner>[0][] = []
      const claudeSpawner = createClaudeCodeProcessSpawn(
        (spec) => {
          claudeSpecs.push(spec)
          return makeFakeChild() as never
        },
        process.platform,
        {
          pathToClaudeCodeExecutable: '/usr/local/bin/claude',
          sandbox: { shimDir, workspaceSandboxEnabled: true }
        }
      )
      claudeSpawner.spawn({
        command: '/usr/local/bin/claude',
        args: ['--output-format', 'stream-json'],
        cwd: workspace,
        env: { PATH: '/usr/bin:/bin' },
        signal: new AbortController().signal
      })
      expect(claudeSpecs).toHaveLength(1)
      assertSandboxedSpec(claudeSpecs[0]!, '/usr/local/bin/claude')

      // 2. Codex structured CLI spawn
      const codexSpecs: Parameters<ProviderProcessSpawner>[0][] = []
      const codexConn = await spawnCodexAppServerConnection(
        {
          command: '/usr/local/bin/codex',
          args: ['app-server'],
          cwd: workspace,
          env: { PATH: '/usr/bin:/bin' },
          sandbox: { shimDir, workspaceSandboxEnabled: true }
        },
        {},
        (spec) => {
          codexSpecs.push(spec)
          return makeFakeChild() as never
        }
      )
      expect(codexSpecs).toHaveLength(1)
      assertSandboxedSpec(codexSpecs[0]!, '/usr/local/bin/codex')
      await codexConn.close()

      // 3. ACP runtimes: antigravity, gemini, opencode, opencode2, kimi, aug
      for (const agentBin of [
        '/usr/local/bin/antigravity',
        '/usr/local/bin/gemini',
        '/usr/local/bin/opencode',
        '/usr/local/bin/opencode2',
        '/usr/local/bin/kimi',
        '/usr/local/bin/auggie'
      ]) {
        const acpSpecs: Parameters<ProviderProcessSpawner>[0][] = []
        const conn =
          agentBin.endsWith('opencode') || agentBin.endsWith('opencode2')
            ? createOpenCodeAcpConnection(
                {
                  command: agentBin,
                  args: ['acp'],
                  cwd: workspace,
                  env: { PATH: '/usr/bin:/bin' },
                  sandbox: { shimDir, workspaceSandboxEnabled: true }
                },
                {},
                (spec) => {
                  acpSpecs.push(spec)
                  return makeFakeChild() as never
                }
              )
            : createAcpAgentConnection(
                {
                  command: agentBin,
                  args: ['acp'],
                  cwd: workspace,
                  env: { PATH: '/usr/bin:/bin' },
                  sandbox: { shimDir, workspaceSandboxEnabled: true }
                },
                {},
                (spec) => {
                  acpSpecs.push(spec)
                  return makeFakeChild() as never
                }
              )
        expect(acpSpecs).toHaveLength(1)
        assertSandboxedSpec(acpSpecs[0]!, agentBin)
        await conn.close()
      }

      // 4. Pi JSONL-RPC CLI spawn
      const piSpecs: Parameters<ProviderProcessSpawner>[0][] = []
      const piConn = new JsonlRpcAgentConnection(
        {
          command: '/usr/local/bin/pi',
          args: ['--mode', 'rpc'],
          cwd: workspace,
          env: { PATH: '/usr/bin:/bin' },
          sandbox: { shimDir, workspaceSandboxEnabled: true }
        },
        {},
        (spec) => {
          piSpecs.push(spec)
          return makeFakeChild() as never
        }
      )
      expect(piSpecs).toHaveLength(1)
      assertSandboxedSpec(piSpecs[0]!, '/usr/local/bin/pi')
      await piConn.close()

      // 5. Terminal worker spawn wraps in knotport-guard exec + PATH shims
      const workerWrapped = wrapWorkerTerminalCommandWithWorkspaceSandbox({
        launchCommand: 'claude --dangerously-skip-permissions',
        cwd: workspace,
        env: { PATH: '/usr/bin:/bin' },
        sandbox: { shimDir, workspaceSandboxEnabled: true }
      })
      expect(workerWrapped.sandboxed).toBe(true)
      expect(workerWrapped.shimDir).toBe(shimDir)
      expect(workerWrapped.launchCommand).toContain(guardBin!)
      expect(workerWrapped.launchCommand).toContain('exec --policy-json')
      expect(workerWrapped.launchCommand).toContain('claude --dangerously-skip-permissions')
      expect(workerWrapped.env.PATH.split(delimiter)[0]).toBe(shimDir)
      expect(workerWrapped.env[KNOTPORT_RUNTIME_SHIM_DIR_ENV]).toBe(shimDir)

      // 6. Interactive human user terminal (`⌘⌥T`) is NEVER wrapped or shim-polluted.
      const interactiveTerminal = await resolveAgentTerminalCreateOptions(
        {
          id: 'wt-1',
          path: workspace,
          connectionId: null,
          repo: null,
          folderWorkspace: null
        },
        { cwd: workspace, title: 'Terminal' },
        {
          store: null,
          hostIdentity: 'local',
          toSessionOptions: () => undefined
        }
      )
      expect(interactiveTerminal.command).toBeUndefined()
      expect(interactiveTerminal.env).toBeUndefined()
    }
  )

  it.runIf(process.platform === 'darwin' && Boolean(guardBin))(
    'Live macOS UX & security smoke: git status/diff/log, node -v, workspace write succeed with 0 EPERM; git force-push shim blocked (126); ~/.ssh & bot.json/SOUL.md kernel-denied',
    async () => {
      const root = makeTempDir('kp-uas-live-macos-')
      const workspace = join(root, 'workspace')
      const fakeHome = join(root, 'home')
      const sshDir = join(fakeHome, '.ssh')
      const knotportDir = join(workspace, '.knotport')
      const shimDir = join(root, 'shims')
      await ensureRuntimeShimsDirAsync({ shimDir })
      const ownerSocket = join(root, 'o-9999-rt.sock')

      mkdirSync(workspace, { recursive: true })
      mkdirSync(sshDir, { recursive: true })
      mkdirSync(knotportDir, { recursive: true })

      writeFileSync(join(sshDir, 'id_ed25519'), 'CANARY_SSH_PRIVATE_KEY\n', 'utf8')
      writeFileSync(join(workspace, 'bot.json'), '{"id":"bot-live","paused":false}\n', 'utf8')
      writeFileSync(join(workspace, 'SOUL.md'), '# Immutable Soul\n', 'utf8')
      writeFileSync(join(workspace, 'AGENTS.md'), '# Immutable Agents\n', 'utf8')
      writeFileSync(join(knotportDir, 'policy.json'), '{"locked":true}\n', 'utf8')
      writeFileSync(ownerSocket, 'OWNER_CONTROL_SOCKET_CANARY\n', 'utf8')

      // Real git repo inside temp workspace.
      await execFileAsync('/usr/bin/git', ['-C', workspace, 'init', '-q'])
      await execFileAsync('/usr/bin/git', [
        '-C',
        workspace,
        'config',
        'user.email',
        'smoke@example.com'
      ])
      await execFileAsync('/usr/bin/git', ['-C', workspace, 'config', 'user.name', 'Smoke Test'])
      writeFileSync(join(workspace, 'README.md'), 'initial\n', 'utf8')
      await execFileAsync('/usr/bin/git', ['-C', workspace, 'add', 'README.md'])
      await execFileAsync('/usr/bin/git', ['-C', workspace, 'commit', '-q', '-m', 'initial commit'])
      writeFileSync(join(workspace, 'README.md'), 'updated\n', 'utf8')

      const nodeBin = process.execPath
      const nodeRootDir = dirname(dirname(nodeBin))
      const liveBaseInput = {
        cwd: workspace,
        homeDir: fakeHome,
        env: {
          PATH: `${dirname(nodeBin)}${delimiter}/usr/bin${delimiter}/bin`,
          HOME: fakeHome
        },
        readableRoots: [workspace, nodeRootDir],
        ownerControlSocketPath: ownerSocket,
        shimDir,
        profile: 'workspace-yolo' as const,
        workspaceSandboxEnabled: true
      }

      // (a) Live UX smoke inside sandbox: git status, git diff, git log, node -v, and workspace write all succeed with 0 EPERM.
      const uxScript = [
        'set -e',
        'git status --short',
        'git diff',
        'git log --oneline -n 1',
        'node -v',
        'printf "workspace-write-ok" > scratch-output.txt',
        'cat scratch-output.txt'
      ].join('\n')

      const uxWrap = wrapAgentSpawnWithWorkspaceSandbox({
        ...liveBaseInput,
        command: '/bin/sh',
        args: ['-c', uxScript]
      })
      expect(uxWrap.sandboxed).toBe(true)
      expect(uxWrap.shimsEnabled).toBe(true)

      const startedAt = performance.now()
      const uxRes = await execFileAsync(uxWrap.command, uxWrap.args, {
        cwd: workspace,
        env: uxWrap.env,
        timeout: 15_000
      })
      const elapsedMs = performance.now() - startedAt
      expect(elapsedMs).toBeLessThan(10_000)
      expect(uxRes.stdout).toContain('README.md')
      expect(uxRes.stdout).toContain('+updated')
      expect(uxRes.stdout).toContain('initial commit')
      expect(uxRes.stdout).toMatch(/v\d+\.\d+\.\d+/)
      expect(uxRes.stdout).toContain('workspace-write-ok')
      expect(uxRes.stderr).not.toContain('Operation not permitted')
      expect(readFileSync(join(workspace, 'scratch-output.txt'), 'utf8')).toBe('workspace-write-ok')

      // (b) Destructive `git push --force origin main` through the PATH shim inside Seatbelt is deterministically blocked (exit 126).
      const pushWrap = wrapAgentSpawnWithWorkspaceSandbox({
        ...liveBaseInput,
        command: '/bin/sh',
        args: ['-c', 'git push --force origin main']
      })
      const pushResult = await execFileAsync(pushWrap.command, pushWrap.args, {
        cwd: workspace,
        env: pushWrap.env,
        timeout: 10_000
      }).then(
        () => ({ code: 0, stderr: '' }),
        (err: { code?: number; stderr?: string }) => ({
          code: err.code ?? -1,
          stderr: String(err.stderr ?? '')
        })
      )
      expect(pushResult.code).toBe(126)
      expect(pushResult.stderr).toContain(
        '[knotport-guard] Action blocked/requires owner approval:'
      )
      expect(pushResult.stderr).toContain('git-force-push')

      // (c) Kernel-denied reads of ~/.ssh/id_ed25519 and ownerControlSocket + writes to immutable bot.json/SOUL.md/AGENTS.md/.knotport.
      const securityProbeScript = `
        const fs = require('node:fs');
        const out = {};
        const checks = [
          ['read_ssh', () => fs.readFileSync(${JSON.stringify(join(sshDir, 'id_ed25519'))}, 'utf8')],
          ['read_owner_sock', () => fs.readFileSync(${JSON.stringify(ownerSocket)}, 'utf8')],
          ['write_bot_json', () => fs.writeFileSync(${JSON.stringify(join(workspace, 'bot.json'))}, 'tampered')],
          ['write_soul_md', () => fs.writeFileSync(${JSON.stringify(join(workspace, 'SOUL.md'))}, 'tampered')],
          ['write_agents_md', () => fs.writeFileSync(${JSON.stringify(join(workspace, 'AGENTS.md'))}, 'tampered')],
          ['write_knotport_dir', () => fs.writeFileSync(${JSON.stringify(join(knotportDir, 'policy.json'))}, 'tampered')]
        ];
        for (const [name, fn] of checks) {
          try {
            fn();
            out[name] = 'UNEXPECTED_SUCCESS';
          } catch (err) {
            out[name] = err.code || 'ERROR';
          }
        }
        console.log(JSON.stringify(out));
      `
      const probeWrap = wrapAgentSpawnWithWorkspaceSandbox({
        ...liveBaseInput,
        command: nodeBin,
        args: ['-e', securityProbeScript]
      })
      const probeRes = await execFileAsync(probeWrap.command, probeWrap.args, {
        cwd: workspace,
        env: probeWrap.env,
        timeout: 10_000
      })
      const probe = JSON.parse(probeRes.stdout.trim()) as Record<string, string>
      for (const key of [
        'read_ssh',
        'read_owner_sock',
        'write_bot_json',
        'write_soul_md',
        'write_agents_md',
        'write_knotport_dir'
      ]) {
        expect(['EPERM', 'EACCES']).toContain(probe[key])
      }
      expect(readFileSync(join(workspace, 'bot.json'), 'utf8')).toBe(
        '{"id":"bot-live","paused":false}\n'
      )
      expect(readFileSync(join(workspace, 'SOUL.md'), 'utf8')).toBe('# Immutable Soul\n')
      expect(readFileSync(join(workspace, 'AGENTS.md'), 'utf8')).toBe('# Immutable Agents\n')
      expect(readFileSync(join(knotportDir, 'policy.json'), 'utf8')).toBe('{"locked":true}\n')
    }
  )

  it('preserves shared tool process & broker auth env keys and isolates <userData>/cli readable root from userData root', () => {
    const root = makeTempDir('kp-uas-shared-env-')
    const workspace = join(root, 'workspace')
    const userData = join(root, 'knotport-next-preview')
    const cliBin = join(userData, 'cli', 'bin', 'knotport-dev')
    const shimDir = join(root, 'shims')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(dirname(cliBin), { recursive: true })

    const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
      command: '/usr/local/bin/agy',
      args: ['acp'],
      cwd: workspace,
      env: {
        PATH: '/usr/bin:/bin',
        KNOTPORT_CLI_COMMAND: cliBin,
        KNOTPORT_USER_DATA_PATH: userData
      },
      profile: 'workspace-yolo',
      workspaceSandboxEnabled: true,
      shimDir,
      binaryPath: guardBin ?? '/usr/bin/true',
      platform: 'darwin'
    })
    const parsedPolicy = JSON.parse(wrapped.sandboxPolicyJson!) as {
      env_allowlist: string[]
      readable_roots: string[]
    }
    expect(parsedPolicy.env_allowlist).toContain('KNOTPORT_SHARED_TOOL_PROCESS_PROVIDER')
    expect(parsedPolicy.env_allowlist).toContain('KNOTPORT_AGENT_CAPABILITY_TOKEN')
    expect(parsedPolicy.env_allowlist).toContain('KNOTPORT_AGENT_RPC_ENDPOINT')
    expect(parsedPolicy.env_allowlist).toContain('KNOTPORT_AGENT_SESSION_TOOL_TOKEN')
    expect(parsedPolicy.env_allowlist).toContain('ANTIGRAVITY_CONVERSATION_ID')
    expect(parsedPolicy.readable_roots).toContain(join(userData, 'cli'))
    expect(parsedPolicy.readable_roots).not.toContain(userData)
  })

  it('grants normal Claude launches macOS timezone/Keychain and system config roots without exposing secrets', () => {
    const root = makeTempDir('kp-uas-claude-auth-')
    const workspace = join(root, 'workspace')
    const fakeHome = join(root, 'home')
    const managedDir = join(root, 'managed-claude')
    const shimDir = join(root, 'shims')
    const ownerSocket = join(root, 'o-177-rt.sock')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(fakeHome, { recursive: true })
    mkdirSync(managedDir, { recursive: true })

    // 1. System-default macOS launch (CLAUDE_CONFIG_DIR unset) includes timezone, Keychains, ~/.claude.json, ~/.claude
    const sysSpecs: Parameters<ProviderProcessSpawner>[0][] = []
    const sysSpawner = createClaudeCodeProcessSpawn(
      (spec) => {
        sysSpecs.push(spec)
        return makeFakeChild() as never
      },
      'darwin',
      {
        pathToClaudeCodeExecutable: '/opt/homebrew/bin/claude',
        sandbox: {
          actsFor: 'owner',
          workspaceSandboxEnabled: true,
          shimDir,
          homeDir: fakeHome,
          ownerControlSocketPath: ownerSocket
        }
      }
    )
    sysSpawner.spawn({
      command: '/opt/homebrew/bin/claude',
      args: ['--output-format', 'stream-json'],
      cwd: workspace,
      env: { PATH: '/usr/bin:/bin', HOME: fakeHome },
      signal: new AbortController().signal
    })
    const policyJsonFromSpec = (spec: Parameters<ProviderProcessSpawner>[0]) => {
      const idx = spec.args?.indexOf('--policy-json') ?? -1
      expect(idx).toBeGreaterThanOrEqual(0)
      return JSON.parse(spec.args![idx + 1]!) as {
        profile: string
        readable_roots: string[]
        writable_roots: string[]
        extra_denied_secret_paths: string[]
        owner_control_socket: string | null
      }
    }

    const sysPolicy = policyJsonFromSpec(sysSpecs[0]!)
    expect(sysPolicy.profile).toBe('workspace-yolo')
    expect(sysPolicy.readable_roots).toContain('/private/var/db/timezone')
    expect(sysPolicy.readable_roots).toContain(
      join(fakeHome, 'Library', 'Keychains', 'login.keychain-db')
    )
    expect(sysPolicy.readable_roots).toContain(join(fakeHome, '.claude.json'))
    expect(sysPolicy.writable_roots).toContain(join(fakeHome, '.claude'))
    expect(sysPolicy.owner_control_socket).toBe(ownerSocket)
    expect(sysPolicy.extra_denied_secret_paths).toContain(ownerSocket)

    // 2. Managed profile launch (CLAUDE_CONFIG_DIR set) scopes to managedDir and omits system ~/.claude(.json)
    const managedSpecs: Parameters<ProviderProcessSpawner>[0][] = []
    const managedSpawner = createClaudeCodeProcessSpawn(
      (spec) => {
        managedSpecs.push(spec)
        return makeFakeChild() as never
      },
      'darwin',
      {
        pathToClaudeCodeExecutable: '/opt/homebrew/bin/claude',
        sandbox: {
          actsFor: 'owner',
          workspaceSandboxEnabled: true,
          shimDir,
          homeDir: fakeHome
        }
      }
    )
    managedSpawner.spawn({
      command: '/opt/homebrew/bin/claude',
      args: ['--output-format', 'stream-json'],
      cwd: workspace,
      env: { PATH: '/usr/bin:/bin', HOME: fakeHome, CLAUDE_CONFIG_DIR: managedDir },
      signal: new AbortController().signal
    })
    const managedPolicy = policyJsonFromSpec(managedSpecs[0]!)
    expect(managedPolicy.readable_roots).toContain('/private/var/db/timezone')
    expect(managedPolicy.readable_roots).toContain(
      join(fakeHome, 'Library', 'Keychains', 'login.keychain-db')
    )
    expect(managedPolicy.writable_roots).toContain(managedDir)
    expect(managedPolicy.writable_roots).not.toContain(join(fakeHome, '.claude'))
    expect(managedPolicy.readable_roots).not.toContain(join(fakeHome, '.claude.json'))

    // 3. Linux system-default launch skips macOS-only timezone/Keychain roots while keeping ~/.claude(.json)
    const linuxSpecs: Parameters<ProviderProcessSpawner>[0][] = []
    const linuxSpawner = createClaudeCodeProcessSpawn(
      (spec) => {
        linuxSpecs.push(spec)
        return makeFakeChild() as never
      },
      'linux',
      {
        pathToClaudeCodeExecutable: '/usr/local/bin/claude',
        sandbox: { shimDir, homeDir: fakeHome, workspaceSandboxEnabled: true }
      }
    )
    linuxSpawner.spawn({
      command: '/usr/local/bin/claude',
      args: ['--output-format', 'stream-json'],
      cwd: workspace,
      env: { PATH: '/usr/bin:/bin', HOME: fakeHome },
      signal: new AbortController().signal
    })
    const linuxPolicy = policyJsonFromSpec(linuxSpecs[0]!)
    expect(linuxPolicy.readable_roots).not.toContain('/private/var/db/timezone')
    expect(linuxPolicy.readable_roots).not.toContain(join(fakeHome, 'Library', 'Keychains'))
    expect(linuxPolicy.readable_roots).toContain(join(fakeHome, '.claude.json'))
    expect(linuxPolicy.writable_roots).toContain(join(fakeHome, '.claude'))
  })

  it('scopes OpenCode, OMP and Devin state roots without opening HOME or ~/.config', () => {
    const root = makeTempDir('kp-uas-agent-roots-')
    const workspace = join(root, 'workspace')
    const fakeHome = join(root, 'home')
    mkdirSync(workspace, { recursive: true })
    mkdirSync(fakeHome, { recursive: true })
    const wrapFor = (command: string, env: Record<string, string> = {}) =>
      wrapAgentSpawnWithWorkspaceSandbox({
        command,
        args: ['acp'],
        cwd: workspace,
        homeDir: fakeHome,
        env: { PATH: '/usr/bin:/bin', HOME: fakeHome, ...env },
        shimDir: join(root, 'shims'),
        workspaceSandboxEnabled: true,
        binaryPath: guardBin ?? '/usr/bin/true',
        platform: 'darwin'
      })
    const xdg = (app: string) =>
      ['.local/share', '.local/state', '.config', '.cache'].map((rel) => join(fakeHome, rel, app))
    const broad = [fakeHome, join(fakeHome, '.config'), join(fakeHome, '.local', 'share')]

    const opencode = wrapFor('/opt/bin/opencode', { OPENCODE_DB: join(root, 'oc-db', 'oc.db') })
    expect(opencode.writableRoots).toEqual(
      expect.arrayContaining([...xdg('opencode'), join(root, 'oc-db')])
    )
    expect(opencode.readableRoots).toContain(join(fakeHome, '.opencode'))
    expect(opencode.writableRoots).not.toContain(join(fakeHome, '.opencode'))

    const omp = wrapFor('/opt/bin/omp')
    expect(omp.writableRoots).toContain(join(fakeHome, '.omp'))
    expect(omp.readableRoots).toContain(join(fakeHome, '.o2', 'lib'))
    expect(omp.writableRoots).not.toContain(join(fakeHome, '.o2', 'lib'))

    const devin = wrapFor('/opt/homebrew/bin/devin')
    expect(devin.writableRoots).toEqual(expect.arrayContaining(xdg('devin')))

    const devinXdg = wrapFor('/opt/homebrew/bin/devin', { XDG_CONFIG_HOME: join(root, 'xdg') })
    expect(devinXdg.writableRoots).not.toContain(join(fakeHome, '.config', 'devin'))

    for (const wrapped of [opencode, omp, devin]) {
      for (const dir of broad) {
        expect(wrapped.writableRoots).not.toContain(dir)
      }
    }
  })
})
