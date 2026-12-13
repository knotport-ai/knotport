import { mkdtempSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { prepareSandboxHostWrites } from './owner-host-writable-roots'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'
import type { AgentSandboxLaunchOptions } from './universal-agent-sandbox-policy'

it('adds only canonical existing tool and config paths to private owner launch policies', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'knotport-owner-writes-')))
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  const brew = join(root, 'brew')
  const brewAlias = join(root, 'brew-alias')
  const config = join(home, '.config')
  const secrets = join(config, 'gh')
  const dotfile = join(home, '.zshrc')
  try {
    vi.stubEnv('KNOTPORT_GITHUB_BROKER', undefined)
    for (const dir of [brew, workspace, secrets]) {
      mkdirSync(dir, { recursive: true })
    }
    symlinkSync(brew, brewAlias)
    symlinkSync(secrets, join(home, '.bun'))
    writeFileSync(dotfile, '# fixture\n')
    writeFileSync(join(home, '.npmrc'), `prefix=${brewAlias}\n`)

    const policyFor = async (
      options: AgentSandboxLaunchOptions,
      npmPrefix: string | null = home
    ) => {
      const env = {
        HOME: home,
        PATH: '',
        HOMEBREW_PREFIX: brewAlias,
        NPM_CONFIG_PREFIX: npmPrefix ?? undefined,
        XDG_CONFIG_HOME: config
      }
      const hostWrites = await prepareSandboxHostWrites(options, env, 'darwin')
      return wrapAgentSpawnWithWorkspaceSandbox({
        command: process.execPath,
        args: [],
        cwd: workspace,
        homeDir: home,
        env,
        hostWrites,
        platform: 'darwin',
        binaryPath: process.execPath,
        enableRuntimeShims: false,
        ownerControlSocketPath: null,
        ...options
      })
    }
    const owner = await policyFor({ actsFor: 'owner' })
    expect(owner.writableRoots).toEqual([workspace, brew, config, dotfile])
    expect(JSON.parse(owner.sandboxPolicyJson!)).toMatchObject({
      owner_writable_roots: [brew, config, dotfile],
      owner_gh_config: false
    })
    expect((await policyFor({ actsFor: 'owner' }, null)).env.npm_config_prefix).toBe(brew)
    for (const options of [
      {},
      { actsFor: 'non_owner' },
      { actsFor: 'owner', tainted: true },
      { actsFor: 'owner', blockOwnerHostWrites: true },
      { actsFor: 'owner', sessionId: 'bot-group-member-test' },
      { actsFor: 'owner', profile: 'confined-chat' },
      { actsFor: 'owner', profile: 'read-only' }
    ] satisfies AgentSandboxLaunchOptions[]) {
      const policy = await policyFor(options)
      expect(policy.writableRoots).not.toContain(brew)
      expect(policy.writableRoots).not.toContain(config)
      expect(JSON.parse(policy.sandboxPolicyJson!)).not.toHaveProperty('owner_writable_roots')
    }
    vi.stubEnv('KNOTPORT_GITHUB_BROKER', '0')
    const nativeOwner = await policyFor({ actsFor: 'owner' })
    expect(JSON.parse(nativeOwner.sandboxPolicyJson!)).toHaveProperty('owner_gh_config', true)
  } finally {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})
