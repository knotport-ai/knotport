import { createTestParams } from '../native-chat/agent-session-wire/host/testing/structured-agent-session-create.test-fixture'
import { followingHomePermission, syncDefaultBotHomePermissions } from './bot-home-permission-sync'
import { afterEach, expect, it, vi } from 'vitest'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { updateBot } from '../runtime/rpc/methods/bots-update'
import type { RpcContext } from '../runtime/rpc/core'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as sessionId,
  hostTestAttachParams,
  hostTestOperationId
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { preflightBotSessionSend } from './bot-session-provider-failover'
import {
  structuredAgentSessionImmediatePermission,
  structuredAgentSessionLaunchPermission
} from '../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import { makeTestBot } from './bot.test-fixture'

let rig: QueuedMessageTestRig
afterEach(async () => {
  setStructuredAgentSessionHost(null)
  vi.restoreAllMocks()
  await rig?.dispose()
})

async function home() {
  const bot = makeTestBot({ chatSessionId: sessionId })
  rig = await createQueuedMessageTestRig({
    restartable: true,
    location: {
      executionHostId: 'local',
      wslDistro: null,
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      workspaceKind: 'folder'
    }
  })
  await rig.store.replaceSessionOptions({
    sessionId,
    fence: 1,
    permissionMode: 'ask',
    now: 1_800_000_000_000
  })
  const settings: { agentPermissionDefault: 'ask' | 'full-access' } = {
    agentPermissionDefault: 'ask'
  }
  const asks = { actsFor: [{ kind: 'owner' }] }
  const bots = [bot]
  const runtime = {
    bots: {
      list: () => bots,
      update: async (_id: string, updates: Partial<typeof bot>) => Object.assign(bot, updates)
    },
    getSessionConfinementPolicy: vi.fn(() => null),
    getOrchestrationDb: () => ({ getBotConversationActsFor: () => asks }),
    requireStore: () => ({ getSettings: () => settings }),
    ensureStructuredAgentSessionHost: async () => setStructuredAgentSessionHost(rig.host)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the RPC only needs the owner and session services above.
  const context = { runtime, caller: { kind: 'desktop' } } as unknown as RpcContext
  const edit = (permissionMode: 'ask' | 'full-access' | null) =>
    updateBot({ botId: bot.id, updates: { permissionMode } }, context)
  const read = () => rig.store.getRecord(sessionId)!
  rig.host.deps.homePermission = (record, provider) =>
    followingHomePermission(context.runtime, bot, record, provider, settings)
  return { bots, bot, settings, asks, runtime, context, edit, read }
}

it('applies explicit edits in both directions to a legacy owner Home', async () => {
  const { edit, read } = await home()
  await edit('full-access')
  expect(read().permissionMode).toBe('full-access')
  await edit('ask')
  expect(read().permissionMode).toBe('ask')
})

it('keeps an equal Ask pick across a disk restart until an explicit reset to Default', async () => {
  const { edit, read, context, settings, bots } = await home()
  const other = makeTestBot({
    id: 'bot-2',
    chatSessionId: 'other-home',
    folderWorkspaceId: 'w2',
    permissionMode: undefined
  })
  bots.push(other)
  expect(
    await rig.host.create(
      { callerKey: 'desktop' },
      createTestParams(
        undefined,
        {
          location: { ...read().location, workspaceId: folderWorkspaceKey(other.folderWorkspaceId) }
        },
        'other-home'
      )
    )
  ).toMatchObject({ ok: true })
  await edit(null)
  const fields = { key: 'permissionMode', value: 'ask' }
  expect(
    await rig.host.setOption(
      { callerKey: 'desktop' },
      {
        ...fields,
        envelope: rig.envelope(fields, 'agentSession.setOption', hostTestOperationId())
      }
    )
  ).toMatchObject({ ok: true })
  await rig.crashRestartHostFromDisk()
  settings.agentPermissionDefault = 'full-access'
  await syncDefaultBotHomePermissions(context.runtime)
  expect(read().permissionMode).toBe('ask')
  expect(read().permissionPickId).toBeTruthy()
  expect(rig.store.getRecord('other-home')?.permissionMode).toBe('full-access')
  await edit(null)
  expect(read().permissionMode).toBe('full-access')
  expect(read().permissionPickId).toBeUndefined()
  await rig.crashRestartHostFromDisk()
  expect(read().permissionMode).toBe('full-access')
  settings.agentPermissionDefault = 'ask'
  await syncDefaultBotHomePermissions(context.runtime)
  expect(read().permissionMode).toBe('ask')
})

it.each(['external', 'confined', 'viewer'])('leaves a %s Home untouched', async (kind) => {
  const { edit, read, bot, asks, runtime } = await home()
  if (kind === 'external') {
    asks.actsFor = [{ kind: 'person' }]
  }
  if (kind === 'viewer') {
    Object.assign(bot, { shareViewer: { accountId: 'guest' } })
  }
  if (kind === 'confined') {
    runtime.getSessionConfinementPolicy.mockReturnValue({ confined: true } as never)
  }
  const before = read()
  await edit('full-access')
  expect(read()).toEqual(before)
})

it('retries a missed explicit edit on acquisition, without recursively entering the lane', async () => {
  const { edit, read } = await home()
  const fields = { key: 'permissionMode', value: 'ask' }
  expect(
    await rig.host.setOption(
      { callerKey: 'desktop' },
      { ...fields, envelope: rig.envelope(fields, 'agentSession.setOption', hostTestOperationId()) }
    )
  ).toMatchObject({ ok: true })
  const refusal = vi.spyOn(rig.host, 'setOption').mockRejectedValueOnce(new Error('Home busy'))
  await edit('full-access')
  expect(refusal).toHaveBeenCalledOnce()
  expect(read().permissionMode).toBe('ask')
  const { lifetime } = rig.host.collaboratorsForTests()
  await rig.host.serialize(sessionId, () =>
    lifetime.stopAgent(sessionId, { cause: 'evict', resting: true })
  )
  expect(
    await rig.host.attach(
      { callerKey: 'desktop' },
      hostTestAttachParams(read().lease.runtimeFence, { location: read().location })
    )
  ).toMatchObject({ ok: true })
  expect(read().permissionMode).toBe('full-access')
  expect(read().permissionPickId).toBeUndefined()
  expect(rig.host.reads.childLaunchPermissionMode(sessionId)).toBe('full-access')
})

it('rejects permission edits outside the owner scope before saving the Bot', async () => {
  const { context, bot, read } = await home()
  await expect(
    updateBot(
      { botId: bot.id, updates: { permissionMode: 'full-access' } },
      {
        ...context,
        callerScope: { kind: 'teammate' } as never
      }
    )
  ).rejects.toThrow('Only the owner')
  expect(bot.permissionMode).toBe('ask')
  expect(read().permissionMode).toBe('ask')
})

it('enforces resumed confinement as a read constraint without changing saved Full', async () => {
  const { read, edit } = await home()
  await edit('full-access')
  const { deps } = rig.host
  const confined = { ...read(), sessionId: 'chat-confined-one' }
  expect(await structuredAgentSessionLaunchPermission(deps, confined)).toBe('ask')
  expect(
    structuredAgentSessionImmediatePermission({ ...deps, confinedSession: () => true }, read())
  ).toBe('ask')
  expect(read().permissionMode).toBe('full-access')
})

it('keeps manual Ask through Bot send preflight', async () => {
  const { context, read } = await home()
  const before = read()
  await preflightBotSessionSend(context.runtime, rig.host, sessionId, true)
  expect(read()).toEqual(before)
})
