import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { acpStructuredAgentDefinition } from '../acp/session/acp-structured-agent-definitions'
import { StructuredAgentRegistry } from '../native-chat/agent-session-wire/providers/structured-agent-registry'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION,
  HOST_TEST_LOCATION,
  hostTestAttachParams,
  hostTestOperationId
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { resolveStructuredAgentSessionForkIntent } from '../native-chat/agent-session-wire/acquisition/structured-agent-session-fork-intent'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'
import { seedCompletedNativeTurn } from './antigravity-transcript-reconcile.test-fixture'

it('forks through the host journal without requesting a native Antigravity copy', async () => {
  const definition = acpStructuredAgentDefinition(ANTIGRAVITY_LAUNCH_SPEC)
  expect(definition.capabilities.fork).toBe('portable')
  const agents = new StructuredAgentRegistry([
    {
      definition,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only registry capability declarations use this double.
      adapter: { compact: vi.fn() } as never
    }
  ])
  const rig = await createQueuedMessageTestRig({
    hostDeps: { agents, resolveWorkspacePath: async () => tmpdir() },
    attach: {
      agent: 'antigravity',
      provider: 'antigravity',
      providerHandle: undefined,
      accountHome: { variable: 'GEMINI_HOME', path: join(tmpdir(), '.gemini') }
    }
  })
  try {
    const { host } = rig
    const copy = vi.fn()
    host.deps.adapter.copyConversation = copy
    await vi.waitFor(() =>
      expect(host.collaboratorsForTests().sessions.get(HOST_TEST_SESSION)?.child?.phase).toBe(
        'ready'
      )
    )
    await seedCompletedNativeTurn(rig.journal(), {
      sessionId: HOST_TEST_SESSION,
      clientMessageId: 'prompt',
      prompt: 'hello',
      reply: 'inherited reply',
      turnIndex: 1
    })
    const history = await host.history({ sessionId: HOST_TEST_SESSION, direction: 'tail' })
    if (!history.ok) {
      throw new Error('Missing source history')
    }
    const throughItemId = history.page.items.find(
      (item) => item.body.kind === 'message' && item.body.role === 'assistant'
    )!.itemId
    const child = 'fork-child'
    const intent = await resolveStructuredAgentSessionForkIntent({
      host,
      agent: 'antigravity',
      location: HOST_TEST_LOCATION,
      forkFrom: { sessionId: HOST_TEST_SESSION, throughItemId },
      envelope: { sessionId: child, clientOperationId: hostTestOperationId() }
    })
    expect(intent.adopt).toBeUndefined()
    expect(intent.fork?.itemId).toBe(throughItemId)
    const attached = await host.attach(
      QUEUED_RIG_CALLER,
      hostTestAttachParams(null, { ...intent, providerHandle: undefined })
    )
    expect(attached).toMatchObject({ ok: true })
    expect(rig.store.getRecord(child)?.forkedFrom?.sessionId).toBe(HOST_TEST_SESSION)
    const result = await host.history({ sessionId: child, direction: 'tail' })
    expect(result).toMatchObject({
      ok: true,
      page: {
        items: expect.arrayContaining([
          expect.objectContaining({
            body: expect.objectContaining({
              role: 'assistant',
              blocks: [{ type: 'text', text: 'inherited reply' }]
            })
          })
        ])
      }
    })
    expect(copy).not.toHaveBeenCalled()
  } finally {
    await rig.dispose()
  }
})
