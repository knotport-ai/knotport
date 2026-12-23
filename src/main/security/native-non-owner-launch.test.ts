import { expect, it } from 'vitest'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { GITHUB_BROKER_TOKEN_ENV } from '../../shared/security/github-broker-contract'
import { hardenForThisTest } from './nightly-hardening.test-fixture'
import {
  isNativeRestrictedExecution,
  isVerifiedLocalOwnerExecution
} from './ordinary-owner-execution'
import { recordedSessionReadScope } from './session-read-scope'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'

const input = {
  command: 'claude',
  args: ['--print'],
  cwd: '/tmp/conversation',
  homeDir: '/tmp/home',
  sessionId: 'bot-group-member-1-confined-native',
  profile: 'confined-chat' as const,
  actsFor: 'non_owner' as const,
  platform: 'darwin' as const,
  binaryPath: '/usr/bin/true',
  env: {
    PATH: '/usr/bin:/bin',
    HOME: '/tmp/home',
    CLAUDE_CONFIG_DIR: '/tmp/home/.claude',
    CODEX_HOME: '/tmp/home/.codex',
    KNOTPORT_GUARD_BIN: '/fixture/guard',
    [GITHUB_BROKER_TOKEN_ENV]: 'broker',
    [AGENT_CAPABILITY_TOKEN_ENV]: 'owner-capability',
    [AGENT_RPC_ENDPOINT_ENV]: '/tmp/owner.sock'
  }
}

it('runs another person’s turn natively on the CLI’s own login, without the owner’s authority', () => {
  expect(isNativeRestrictedExecution(input)).toBe(true)
  expect(isVerifiedLocalOwnerExecution(input)).toBe(false)
  const wrapped = wrapAgentSpawnWithWorkspaceSandbox(input)
  expect(wrapped).toMatchObject({
    command: 'claude',
    args: ['--print'],
    sandboxed: false,
    shimsEnabled: false
  })
  expect(wrapped.nativeOwnerExecution).toBeUndefined()
  expect(wrapped.env).toEqual({
    PATH: '/usr/bin:/bin',
    HOME: '/tmp/home',
    CLAUDE_CONFIG_DIR: '/tmp/home/.claude',
    CODEX_HOME: '/tmp/home/.codex'
  })
  expect(wrapped.envToDelete).toEqual(
    expect.arrayContaining([
      GITHUB_BROKER_TOKEN_ENV,
      AGENT_CAPABILITY_TOKEN_ENV,
      AGENT_RPC_ENDPOINT_ENV
    ])
  )
  for (const login of ['HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME']) {
    expect(wrapped.envToDelete).not.toContain(login)
  }
  // The host still attaches files for this chat from its own folder only.
  expect(recordedSessionReadScope(input.sessionId)?.kind).toBe('roots')
})

it('still sandboxes under an explicit workspace sandbox', () => {
  const wrapped = wrapAgentSpawnWithWorkspaceSandbox({ ...input, workspaceSandboxEnabled: true })
  expect(wrapped.sandboxed).toBe(true)
  expect(wrapped.command).not.toBe('claude')
})

it('still sandboxes under Nightly hardening', () => {
  hardenForThisTest()
  expect(isNativeRestrictedExecution(input)).toBe(false)
  expect(wrapAgentSpawnWithWorkspaceSandbox(input).sandboxed).toBe(true)
})

it('runs read-only chats, workers and unattended project chats natively too, still without authority', () => {
  for (const kind of [
    { profile: 'read-only' as const },
    { githubWorkerDispatch: true as const },
    { githubProjectUnattended: true as const }
  ]) {
    expect(isNativeRestrictedExecution({ ...input, ...kind })).toBe(true)
    const wrapped = wrapAgentSpawnWithWorkspaceSandbox({ ...input, ...kind })
    expect(wrapped).toMatchObject({ command: 'claude', sandboxed: false })
    expect(wrapped.nativeOwnerExecution).toBeUndefined()
    expect(wrapped.env[AGENT_CAPABILITY_TOKEN_ENV]).toBeUndefined()
  }
})
