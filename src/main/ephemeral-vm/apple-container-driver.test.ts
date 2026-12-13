import { describe, expect, it, vi } from 'vitest'
import { EnvironmentProviderError } from '../environment-providers/environment-provider-driver'
import {
  APPLE_CONTAINER_DRIVER_ID,
  AppleContainerDriver,
  buildAppleContainerLaunchCommand,
  buildAppleContainerName,
  detectAppleContainerCli,
  sanitizeAppleContainerEnv,
  validateAppleContainerWorktreePath,
  type AppleContainerCommandRunner
} from './apple-container-driver'
import {
  detectAvailableEphemeralVmDrivers,
  getEphemeralVmDriverRegistration,
  listRegisteredEphemeralVmDrivers
} from './driver-registry'

const FAKE_HOME = '/Users/alice'
const VALID_WORKTREE = '/Users/alice/projects/untrusted-repo'

describe('detectAppleContainerCli', () => {
  it('returns available with parsed version on macOS when container CLI responds', async () => {
    const runner = vi.fn<AppleContainerCommandRunner>().mockResolvedValue({
      stdout: 'container CLI version 0.4.1 (apple/container)\n',
      stderr: '',
      exitCode: 0
    })

    const result = await detectAppleContainerCli({ platform: 'darwin', runner })

    expect(result).toEqual({
      available: true,
      platform: 'darwin',
      cliPath: 'container',
      version: '0.4.1'
    })
    expect(runner).toHaveBeenCalledWith('container', ['--version'], expect.any(Object))
  })

  it('reports graceful unavailability on non-macOS platforms without spawning the CLI', async () => {
    const runner = vi.fn<AppleContainerCommandRunner>()

    const linuxResult = await detectAppleContainerCli({ platform: 'linux', runner })
    const winResult = await detectAppleContainerCli({ platform: 'win32', runner })

    expect(linuxResult.available).toBe(false)
    expect(winResult.available).toBe(false)
    expect(runner).not.toHaveBeenCalled()
  })

  it('reports graceful unavailability on macOS when container CLI is missing or fails', async () => {
    const missingRunner = vi
      .fn<AppleContainerCommandRunner>()
      .mockRejectedValue(
        new EnvironmentProviderError(
          'unavailable',
          'Apple Container CLI ("container") is not installed or not on PATH.',
          'cli_not_found'
        )
      )

    const missing = await detectAppleContainerCli({ platform: 'darwin', runner: missingRunner })
    expect(missing.available).toBe(false)
    if (!missing.available) {
      expect(missing.reason).toContain('not installed')
    }

    const failedRunner = vi.fn<AppleContainerCommandRunner>().mockResolvedValue({
      stdout: '',
      stderr: 'Virtualization service is not running',
      exitCode: 1
    })
    const failed = await detectAppleContainerCli({ platform: 'darwin', runner: failedRunner })
    expect(failed.available).toBe(false)
    if (!failed.available) {
      expect(failed.reason).toContain('Virtualization service is not running')
    }
  })
})

describe('buildAppleContainerLaunchCommand', () => {
  it('builds a deterministic, network-isolated microVM command mounting only the target worktree', () => {
    const first = buildAppleContainerLaunchCommand({
      workspaceId: 'ws_Untrusted/Repo 42',
      worktreePath: VALID_WORKTREE,
      homeDir: FAKE_HOME,
      env: {
        Z_SAFE: '1',
        A_SAFE: '2',
        AWS_SECRET_ACCESS_KEY: 'super-secret',
        OPENAI_API_KEY: 'sk-secret',
        GITHUB_TOKEN: 'ghp_secret',
        SSH_AUTH_SOCK: '/tmp/ssh.sock',
        NPM_TOKEN: 'npm_secret',
        KNOTPORT_SECRET_KEY: 'kp_secret'
      }
    })
    const second = buildAppleContainerLaunchCommand({
      workspaceId: 'ws_Untrusted/Repo 42',
      worktreePath: VALID_WORKTREE,
      homeDir: FAKE_HOME,
      env: {
        A_SAFE: '2',
        Z_SAFE: '1'
      }
    })

    expect(first).toEqual(second)
    expect(first.containerName).toBe(buildAppleContainerName('ws_Untrusted/Repo 42'))
    expect(first.args).toEqual([
      'run',
      '--detach',
      '--name',
      first.containerName,
      '--cpus',
      '2',
      '--memory',
      '2048M',
      '--network',
      'none',
      '--workdir',
      '/workspace',
      '--volume',
      `${VALID_WORKTREE}:/workspace`,
      '--env',
      'A_SAFE=2',
      '--env',
      'Z_SAFE=1',
      'debian:bookworm-slim',
      'sleep',
      'infinity'
    ])

    // Exactly one --volume mount and zero host secret paths or env vars.
    expect(first.args.filter((arg) => arg === '--volume')).toHaveLength(1)
    const serialized = first.args.join(' ')
    expect(serialized).not.toContain('.ssh')
    expect(serialized).not.toContain('.aws')
    expect(serialized).not.toContain('ContextVault')
    expect(serialized).not.toContain('AWS_SECRET_ACCESS_KEY')
    expect(serialized).not.toContain('OPENAI_API_KEY')
    expect(serialized).not.toContain('GITHUB_TOKEN')
  })

  it('supports read-only worktree mount, read-only rootfs, and egress proxy networking', () => {
    const cmd = buildAppleContainerLaunchCommand({
      workspaceId: 'ws-readonly',
      worktreePath: VALID_WORKTREE,
      homeDir: FAKE_HOME,
      readOnlyWorktree: true,
      readOnlyRootFs: true,
      networkMode: 'egress-proxy',
      egressProxyUrl: 'http://127.0.0.1:41900'
    })

    expect(cmd.args).toContain('--read-only')
    expect(cmd.args).toContain(`${VALID_WORKTREE}:/workspace:ro`)
    expect(cmd.args).toContain('--network')
    expect(cmd.args[cmd.args.indexOf('--network') + 1]).toBe('default')
    expect(cmd.args).toContain('HTTP_PROXY=http://127.0.0.1:41900')
    expect(cmd.args).toContain('HTTPS_PROXY=http://127.0.0.1:41900')
    expect(cmd.args).toContain('NO_PROXY=localhost,127.0.0.1')
  })

  it('refuses to mount host secret directories, user home root, or relative paths', () => {
    const forbiddenPaths = [
      '/Users/alice/.ssh',
      '/Users/alice/.aws/credentials',
      '/Users/alice/.gnupg',
      '/Users/alice/.kube',
      '/Users/alice/.config/gh',
      '/Users/alice/.knotport/context-vault',
      '/Users/alice/Library/Application Support/ContextVault/data',
      '/Users/alice',
      '/',
      'relative/worktree',
      '/Users/alice/repo:ro'
    ]

    for (const candidate of forbiddenPaths) {
      expect(() => validateAppleContainerWorktreePath(candidate, FAKE_HOME)).toThrow(
        EnvironmentProviderError
      )
    }
  })

  it('strips all sensitive secret environment prefixes deterministically', () => {
    const clean = sanitizeAppleContainerEnv({
      NODE_ENV: 'test',
      ANTHROPIC_API_KEY: 'secret',
      GOOGLE_API_KEY: 'secret',
      GEMINI_API_KEY: 'secret',
      GH_TOKEN: 'secret',
      KUBECONFIG: '/Users/alice/.kube/config',
      PGPASSWORD: 'secret',
      CI: 'true'
    })
    expect(clean).toEqual([
      ['CI', 'true'],
      ['NODE_ENV', 'test']
    ])
  })
})

describe('AppleContainerDriver lifecycle and registration', () => {
  it('runs create, status, suspend, resume, and idempotent destroy cleanly on macOS', async () => {
    const calls: { program: string; args: readonly string[] }[] = []
    const runner: AppleContainerCommandRunner = async (program, args) => {
      calls.push({ program, args })
      if (args[0] === '--version') {
        return { stdout: 'container CLI version 0.5.0', stderr: '', exitCode: 0 }
      }
      if (args[0] === 'inspect') {
        return { stdout: JSON.stringify([{ status: 'running' }]), stderr: '', exitCode: 0 }
      }
      return { stdout: '', stderr: '', exitCode: 0 }
    }

    const driver = new AppleContainerDriver({
      worktreePath: VALID_WORKTREE,
      homeDir: FAKE_HOME,
      platform: 'darwin',
      runner
    })

    const ready = await driver.create({ workspaceId: 'ws-microvm-1' })
    expect(ready.handle.driverId).toBe(APPLE_CONTAINER_DRIVER_ID)
    expect(ready.handle.environmentId).toBe(buildAppleContainerName('ws-microvm-1'))

    const runningStatus = await driver.status(ready.handle)
    expect(runningStatus.status).toBe('running')

    const suspended = await driver.suspend(ready.handle)
    expect(suspended.status).toBe('suspended')

    const resumed = await driver.resume(ready.handle)
    expect(resumed.handle.environmentId).toBe(ready.handle.environmentId)

    await driver.destroy(ready.handle)
    await driver.destroy(ready.handle)

    const verbs = calls.map((entry) => entry.args[0])
    expect(verbs).toEqual(['--version', 'run', 'inspect', 'stop', 'start', 'stop', 'delete'])
  })

  it('fails create cleanly on non-macOS hosts with unavailable error code', async () => {
    const driver = new AppleContainerDriver({
      worktreePath: VALID_WORKTREE,
      homeDir: FAKE_HOME,
      platform: 'linux',
      runner: vi.fn()
    })

    await expect(driver.create({ workspaceId: 'ws-linux' })).rejects.toMatchObject({
      name: 'EnvironmentProviderError',
      code: 'unavailable'
    })
  })

  it('registers apple-container in the ephemeral VM driver registry', async () => {
    const ids = listRegisteredEphemeralVmDrivers().map((entry) => entry.id)
    expect(ids).toContain(APPLE_CONTAINER_DRIVER_ID)
    expect(getEphemeralVmDriverRegistration(APPLE_CONTAINER_DRIVER_ID)?.supportedPlatforms).toEqual(
      ['darwin']
    )

    const available = await detectAvailableEphemeralVmDrivers({
      platform: 'darwin',
      runner: async () => ({ stdout: 'container CLI version 0.5.2', stderr: '', exitCode: 0 })
    })
    const apple = available.find((entry) => entry.id === APPLE_CONTAINER_DRIVER_ID)
    expect(apple?.available).toBe(true)
    expect(apple?.version).toBe('0.5.2')
  })
})
