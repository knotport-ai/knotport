import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { RuntimeClient } from '../../cli/runtime/client'
import { WORKTREE_HANDLERS } from '../../cli/workspaces/worktree'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../shared/security/agent-capability-env'
import { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { KnotportRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import { WORKTREE_SHOW_METHOD } from '../runtime/rpc/methods/workspaces/worktree-show-method'
import { WORKTREE_CATALOG_METHODS } from '../runtime/rpc/methods/workspaces/worktree-catalog-methods'
import { FOLDER_WORKSPACE_METHODS } from '../runtime/rpc/methods/workspaces/folder-workspace'
import { wrapAgentSpawnWithWorkspaceSandbox } from './universal-agent-sandbox'

it('resolves the current checkout through an owner worker broker capability', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'guard-worktree-'))
  const runtime = new KnotportRuntimeService()
  const row = {
    id: 'registered-checkout',
    hostId: 'local',
    repo: 'fixture',
    path: cwd,
    branch: 'fixture-branch',
    childWorktreeIds: []
  }
  Object.assign(runtime, {
    listManagedWorktrees: async () => ({ worktrees: [row] }),
    showManagedWorktree: async (selector: string) => {
      expect(selector).toContain(row.id)
      return row
    },
    readBotWorkspacePlace: () => null
  })
  const server = new KnotportRuntimeRpcServer({
    runtime,
    userDataPath: cwd,
    methods: [...WORKTREE_CATALOG_METHODS, WORKTREE_SHOW_METHOD, ...FOLDER_WORKSPACE_METHODS]
  })
  try {
    await server.start()
    const launch = wrapAgentSpawnWithWorkspaceSandbox({
      command: process.execPath,
      args: [],
      cwd,
      binaryPath: process.execPath,
      platform: 'darwin',
      shimDir: join(cwd, 'shims'),
      sessionId: 'fixture-session',
      actsFor: 'owner',
      workspaceSandboxEnabled: true,
      env: {}
    })
    for (const name of [AGENT_CAPABILITY_TOKEN_ENV, AGENT_RPC_ENDPOINT_ENV]) {
      expect(launch.env[name]).toBeTruthy()
      vi.stubEnv(name, launch.env[name])
    }
    const context = {
      client: new RuntimeClient(cwd, 5000, null, null),
      cwd,
      flags: new Map(),
      json: true
    }
    for (const command of ['worktree list', 'worktree current']) {
      await WORKTREE_HANDLERS[command]!(context)
    }
  } finally {
    vi.unstubAllEnvs()
    await server.stop()
    await rm(cwd, { recursive: true, force: true })
  }
})
