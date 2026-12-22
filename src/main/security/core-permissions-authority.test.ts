import type { HookCallback } from '@anthropic-ai/claude-agent-sdk'
import { SessionMcpTools } from '../mcp-servers/session-mcp-tools'
import { setCollabHookPorts } from '../agent-hooks/collab-hook-ports'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isNightlyOwnerHardeningEnabled,
  isOrdinaryOwnerHome,
  isVerifiedLocalOwnerExecution,
  ordinaryOwnerToolMode,
  supportsOrdinaryOwnerPermission
} from './ordinary-owner-authority'
import { wrapAgentSpawnWithWorkspaceSandbox } from './workspace-sandbox-spawn'
import { clearSessionTaint, markSessionTainted } from './taint-policy'
import { claudeBotSessionOptions } from '../claude/structured/launch/claude-bot-session-options'
import {
  AGENT_TOOL_DECISION_HEADER,
  answerAgentToolPluginHooks,
  CLAUDE_PRE_TOOL_USE_DECISION
} from '../agent-hooks/tool-events/agent-tool-plugin-hooks'
import { permitsSessionToolRequest } from '../runtime/rpc/server/session-tool-request'
import {
  issueSessionCapabilityToken,
  revokeSessionToken,
  verifySessionCapabilityToken
} from './session-capability-token'
import type { Bot } from '../../shared/bot-types'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { hardenForThisTest } from './nightly-hardening.test-fixture'

const desktop = vi.hoisted(() => ({ version: '0.1.2', resources: '' }))
vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getVersion: () => desktop.version,
    getAppPath: () => desktop.resources
  }),
  hasAppEnvironment: () => true
}))
vi.mock('../host/desktop-resource-directory', () => ({
  desktopResourcesPath: () => desktop.resources,
  isPackagedDesktop: () => true
}))

afterEach(() => {
  desktop.version = '0.1.2'
  vi.unstubAllEnvs()
  clearSessionTaint('tainted-session')
  setCollabHookPorts(null)
})

describe('single-source-of-truth local owner execution authority', () => {
  it('grants native owner execution across regular and preview builds for all local owner providers', async () => {
    const dir = (desktop.resources = await mkdtemp(join(tmpdir(), 'core-owner-authority-')))
    try {
      for (const version of ['0.1.2', '0.1.2-preview.4']) {
        desktop.version = version
        expect(isNightlyOwnerHardeningEnabled()).toBe(false)

        for (const provider of ['codex', 'claude', 'antigravity', 'pi'] as const) {
          expect(supportsOrdinaryOwnerPermission(provider)).toBe(true)
          const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
            sessionId: `owner-${provider}-session`,
            actsFor: 'owner',
            platform: 'darwin',
            command: provider,
            args: ['--version'],
            cwd: dir,
            homeDir: dir,
            env: { HOME: dir, PATH: '/usr/bin:/bin' }
          })
          expect(wrapped.sandboxed).toBe(false)
          expect(wrapped.nativeOwnerExecution).toBe(true)
          expect(wrapped.shimsEnabled).toBe(false)
          expect(wrapped.shimDir).toBeNull()
        }
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('keeps project-assigned local owner bots eligible while excluding remote, shared-viewer, and paused bots', () => {
    const botFixture = (overrides: Record<string, unknown>): Bot =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal partial Bot fixture exercising isOrdinaryOwnerHome field checks
      ({
        id: 'bot-1',
        name: 'Alpha',
        agent: 'codex',
        avatar: 'a',
        folder: '/tmp/alpha',
        folderWorkspaceId: 'folder-alpha',
        chatSessionId: 'home-1',
        createdAt: 1,
        updatedAt: 1,
        ...overrides
      }) as Bot

    expect(
      isOrdinaryOwnerHome(
        botFixture({
          hostId: 'local',
          paused: false,
          projectGitHubIssueRepo: {
            projectId: 'proj-1',
            repoId: 'repo-1',
            repository: 'knotport-ai/knotport',
            grantId: 'grant-1'
          }
        })
      )
    ).toBe(true)
    expect(isOrdinaryOwnerHome(botFixture({ hostId: undefined }))).toBe(true)
    expect(isOrdinaryOwnerHome(botFixture({ paused: true }))).toBe(false)
    expect(isOrdinaryOwnerHome(botFixture({ shareViewer: { accountId: 'acct-other' } }))).toBe(
      false
    )
    expect(
      isOrdinaryOwnerHome(botFixture({ remoteBot: { endpoint: 'https://example.invalid' } }))
    ).toBe(false)
    expect(isOrdinaryOwnerHome(botFixture({ hostId: 'paired-host-2' }))).toBe(false)
  })

  it('keeps explicit Ask mode intact without silently escalating to Full access', () => {
    expect(ordinaryOwnerToolMode('codex', 'ask', 'ask')).toBe(true)
    expect(ordinaryOwnerToolMode('codex', 'full-access', 'full-access')).toBe(true)
    expect(ordinaryOwnerToolMode('codex', 'ask', 'full-access')).toBe(false)
    expect(ordinaryOwnerToolMode('claude', 'ask', 'full-access')).toBe(false)
    expect(ordinaryOwnerToolMode('antigravity', 'ask', 'full-access')).toBe(false)
    expect(ordinaryOwnerToolMode('pi', 'ask', 'own')).toBe(false)
  })

  it('keeps Nightly owner OS hardening strictly opt-in and disabled on stable/preview builds', () => {
    vi.stubEnv('KNOTPORT_NIGHTLY_OWNER_HARDENING', '1')
    desktop.version = '0.1.2'
    expect(isNightlyOwnerHardeningEnabled()).toBe(false)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner' })).toBe(true)

    desktop.version = '0.1.2-preview.2'
    expect(isNightlyOwnerHardeningEnabled()).toBe(false)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner' })).toBe(true)

    desktop.version = '0.1.2-nightly.20261214'
    expect(isNightlyOwnerHardeningEnabled()).toBe(true)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner' })).toBe(false)

    vi.stubEnv('KNOTPORT_NIGHTLY_OWNER_HARDENING', '0')
    expect(isNightlyOwnerHardeningEnabled()).toBe(false)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner' })).toBe(true)
  })

  it('preserves strict non-owner, confined, tainted, and capability-revocation boundaries', () => {
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'non_owner' })).toBe(false)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner', profile: 'confined-chat' })).toBe(
      false
    )
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner', tainted: true })).toBe(false)
    expect(isVerifiedLocalOwnerExecution({ actsFor: 'owner', blockOwnerHostWrites: true })).toBe(
      false
    )

    const issued = issueSessionCapabilityToken({
      principalKind: 'bot',
      sessionId: 'revocation-check-session',
      botId: 'owner-bot',
      actsFor: 'owner'
    })
    expect(verifySessionCapabilityToken(issued.token).ok).toBe(true)
    revokeSessionToken(issued.payload.tokenId)
    expect(verifySessionCapabilityToken(issued.token).ok).toBe(false)
  })

  it('allows Look around bots.suggest on session tool RPCs while blocking non-owner or arbitrary methods', () => {
    const ownerPrincipal = issueSessionCapabilityToken({
      principalKind: 'bot',
      sessionToolsOnly: true,
      sessionId: 'look-around-session',
      botId: 'owner-bot',
      actsFor: 'owner'
    }).payload
    const nonOwnerPrincipal = issueSessionCapabilityToken({
      principalKind: 'bot',
      sessionToolsOnly: true,
      sessionId: 'non-owner-session',
      botId: 'owner-bot',
      actsFor: 'non_owner'
    }).payload
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: session-tool RPC test only exercises principal/evidence checks without runtime methods
    const runtime = {} as KnotportRuntimeService

    expect(
      permitsSessionToolRequest(
        {
          id: '1',
          method: 'bots.suggest',
          authToken: 'fixture',
          orchestrationCompatibilityEvidence: { agentSessionId: 'look-around-session' }
        },
        ownerPrincipal,
        runtime
      )
    ).toBe(true)
    expect(
      permitsSessionToolRequest(
        {
          id: '2',
          method: 'bots.suggest',
          authToken: 'fixture',
          orchestrationCompatibilityEvidence: { agentSessionId: 'non-owner-session' }
        },
        nonOwnerPrincipal,
        runtime
      )
    ).toBe(false)
    expect(
      permitsSessionToolRequest(
        {
          id: '3',
          method: 'settings.update',
          authToken: 'fixture',
          orchestrationCompatibilityEvidence: { agentSessionId: 'look-around-session' }
        },
        ownerPrincipal,
        runtime
      )
    ).toBe(false)
  })

  it('does not attach PreToolUse forbidden-secret-path shell guard to untainted local owner Claude sessions, while still enforcing it for tainted or confined sessions', async () => {
    const baseTools = await SessionMcpTools.for(
      { grant: async () => ({ origin: 'http://localhost', token: 'fixture' }) },
      { bot: { botId: 'bot-owner', folder: tmpdir() }, agent: 'claude' },
      {}
    )
    const untainted = await claudeBotSessionOptions(
      { instructions: async () => 'Owner bot rules' },
      [],
      baseTools,
      { mcpConfig: false },
      { sessionId: 'owner-home-session', cwd: '/tmp' }
    )
    const secretRead = (hook: HookCallback) =>
      hook(
        {
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_input: { command: 'cat ~/.config/gh/hosts.yml' },
          tool_use_id: 'use_1',
          session_id: 'provider_1',
          transcript_path: '',
          cwd: '/tmp'
        },
        'use_1',
        { signal: new AbortController().signal }
      )
    // Its only hook is the Project consensus one, which lets the secret read through.
    const untaintedHooks = untainted.hooks?.PreToolUse?.flatMap((matcher) => matcher.hooks) ?? []
    expect(untaintedHooks).toHaveLength(1)
    expect(await secretRead(untaintedHooks[0])).toEqual({})
    setCollabHookPorts({
      paneEnded: () => {},
      checkWrite: async () => '[knotport-consensus:#1] wait',
      paneOfSession: () => ({ paneKey: 'chat:owner-home-session', worktreeId: 'folder:bot-home' })
    })
    expect(await secretRead(untaintedHooks[0])).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: '[knotport-consensus:#1] wait'
      }
    })
    setCollabHookPorts(null)

    markSessionTainted('tainted-session', 'external-input')
    const tainted = await claudeBotSessionOptions(
      { instructions: async () => 'Owner bot rules' },
      [],
      baseTools,
      { mcpConfig: false },
      { sessionId: 'tainted-session', cwd: '/tmp' }
    )
    expect(tainted.hooks?.PreToolUse).toHaveLength(1)
    // The shell guard comes first and denies the read; the consensus hook follows it.
    const [taintedGuard, ...taintedRest] = tainted.hooks!.PreToolUse![0].hooks
    expect(taintedRest).toHaveLength(1)
    expect(await secretRead(taintedGuard)).toMatchObject({
      hookSpecificOutput: {
        permissionDecision: 'deny',
        permissionDecisionReason: expect.stringMatching(/^\[knotport-guard:/)
      }
    })

    const hookBody = {
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'cat ~/.config/gh/hosts.yml' }
      }
    }
    const headers = { [AGENT_TOOL_DECISION_HEADER]: CLAUDE_PRE_TOOL_USE_DECISION }
    const ownerAnswer = await answerAgentToolPluginHooks('claude', hookBody, headers, {
      paneKey: 'chat:owner-home-session',
      worktreeId: 'folder:bot-home',
      hookEventName: 'PreToolUse'
    })
    expect(ownerAnswer).toBeNull()

    // A regular build leaves another person's turn to the model as well; Nightly hardening guards it.
    const confinedCaller = {
      paneKey: 'chat:bot-group-member-123-confined-abc',
      worktreeId: 'folder:bot-home',
      hookEventName: 'PreToolUse'
    }
    expect(await answerAgentToolPluginHooks('claude', hookBody, headers, confinedCaller)).toBeNull()
    hardenForThisTest()
    const confinedAnswer = await answerAgentToolPluginHooks(
      'claude',
      hookBody,
      headers,
      confinedCaller
    )
    expect(confinedAnswer).not.toBeNull()
    expect(confinedAnswer).toContain('deny')
  })
})
