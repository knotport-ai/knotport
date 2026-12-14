import { execFileSync } from 'node:child_process'
import { resolveKnotportGuardBinary } from '../../../security/knotport-guard-bridge'
import { sessionScopeAllows, recordedSessionReadScope } from '../../../security/session-read-scope'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { agentSessionRecordFixture } from '../../../native-chat/testing/agent-session-record-test-fixture'
import { PI_RPC_AGENT } from '../../../pi/rpc-agent-definition'
import {
  createNativeChatVisualsDelivery,
  withNativeChatVisualsEnv
} from '../../../native-chat/conversation-files/native-chat-visuals-delivery'
import { nativeChatScratchFolderFor } from '../../../native-chat/conversation-files/native-chat-scratch-folder'
import {
  wrapAgentSpawnWithWorkspaceSandbox,
  type AgentSandboxLaunchOptions
} from '../../../security/universal-agent-sandbox'
import { composeStructuredLaunch } from './structured-agent-launch-composition'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'task-visual-'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

async function launch(sessionId: string, policy: AgentSandboxLaunchOptions = {}, readOnly = false) {
  const record = agentSessionRecordFixture({
    sessionId,
    provider: 'pi',
    accountHome: { variable: 'PI_CODING_AGENT_DIR', path: join(root, 'account') }
  })
  const prepareVisuals = createNativeChatVisualsDelivery({
    stateDirectory: root,
    logger: { warn: vi.fn(), error: vi.fn() },
    resolveSkill: async () => ({ pluginDir: root, skillsRoot: root })
  })
  const resolve = composeStructuredLaunch(
    PI_RPC_AGENT,
    {
      store: {
        selectWritableRecord: () => ({ kind: 'writable', record }),
        requireWritableRecord: () => record,
        pinLaunchDirectory: async () => record
      },
      resolveWorkspacePath: async () => root,
      resolveBaseEnvironment: async () => ({}),
      resolveAgentEnvironment: async () => ({}),
      readOnlySession: () => (readOnly ? 'reply-only' : null),
      prepareVisuals,
      resolveSessionSandbox: async () => ({ sessionId, actsFor: 'owner', ...policy })
    },
    async (basis) => ({
      launch: {},
      env: withNativeChatVisualsEnv(
        { KNOTPORT_CHAT_SCRATCH_DIR: '/untrusted' },
        await basis.visuals()
      ),
      inheritedEnvToDelete: []
    })
  )
  return resolve({
    identity: {
      sessionId,
      agent: 'pi',
      workspaceId: record.location.workspaceId,
      hostId: record.location.executionHostId,
      providerHandle: null
    },
    spawnToken: 'test'
  })
}

it.each(['owner', 'item-mail', 'agent-mail', 'automation', 'worker-report'])(
  'binds %s visuals to the same per-session writable root as the host',
  async (source) => {
    const sessionId = `test-${source}`
    const grant = await launch(sessionId, {
      principalKind: source === 'automation' ? 'automation' : 'bot'
    })
    const folder = nativeChatScratchFolderFor(root, sessionId)
    expect(grant.env.KNOTPORT_CHAT_SCRATCH_DIR).toBe(folder)
    const guard = process.platform === 'darwin' ? resolveKnotportGuardBinary() : null
    const work = join(root, 'work')
    mkdirSync(work)
    const wrapped = wrapAgentSpawnWithWorkspaceSandbox({
      ...grant.sandbox,
      platform: 'darwin',
      command: process.execPath,
      args: [],
      cwd: work,
      binaryPath: guard ?? '/usr/bin/true',
      enableRuntimeShims: false,
      workspaceSandboxEnabled: true,
      env: { KNOTPORT_USER_DATA_PATH: root, HOME: root, PATH: '/usr/bin' }
    })
    expect(wrapped.sandboxed).toBe(true)
    expect(wrapped.writableRoots).toContain(folder)
    expect(wrapped.writableRoots).not.toContain(join(root, 'chat-scratch'))
    expect(wrapped.writableRoots).not.toContain(nativeChatScratchFolderFor(root, 'other'))
    if (guard) {
      const path = join(folder, 'preview.html')
      execFileSync(
        guard,
        [
          'exec',
          '--policy-json',
          wrapped.sandboxPolicyJson!,
          '--',
          process.execPath,
          '-e',
          "require('node:fs').writeFileSync(process.argv[1], '<h1>Preview</h1>')",
          path
        ],
        { cwd: work, stdio: 'pipe' }
      )
      expect(await sessionScopeAllows(recordedSessionReadScope(sessionId)!, path)).toBe(true)
    }
  }
)
it('refuses read-only, non-owner, tainted and redirected folders', async () => {
  for (const policy of [
    { actsFor: 'non_owner' },
    { tainted: true },
    { profile: 'read-only' },
    { blockOwnerHostWrites: true }
  ] as const) {
    expect((await launch('test', policy)).sandbox?.botScratchDir).toBeUndefined()
  }
  expect((await launch('test', {}, true)).env.KNOTPORT_CHAT_SCRATCH_DIR).toBeUndefined()
  mkdirSync(join(root, 'elsewhere'))
  symlinkSync(join(root, 'elsewhere'), nativeChatScratchFolderFor(root, 'link'), 'dir')
  expect((await launch('link')).sandbox?.botScratchDir).toBeUndefined()
})
