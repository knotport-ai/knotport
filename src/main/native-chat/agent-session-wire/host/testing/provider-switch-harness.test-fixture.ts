import { expect } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { SwitchProviderParams } from '../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import {
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as SESSION,
  HOST_TEST_THREAD as THREAD,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

export const claudeHome = {
  variable: 'CLAUDE_CONFIG_DIR',
  path: '/private-fixture/claude'
} as const
export const codexHome = { variable: 'CODEX_HOME', path: '/private-fixture/codex' } as const

export function currentFence(current: QueuedMessageTestRig): number {
  return current.store.getConversation(SESSION)!.currentFence
}

export async function switchHarness(
  current: QueuedMessageTestRig,
  agent: 'claude' | 'codex',
  options?: Record<string, string>,
  clientOperationId = hostTestOperationId(),
  accountHomeOverride?: { variable: string; path: string }
) {
  const fence = currentFence(current)
  const fields = { agent, ...(options && Object.keys(options).length > 0 ? { options } : {}) }
  const env = {
    ...current.envelope(fields, 'agentSession.switchProvider', clientOperationId),
    expectedRuntimeFence: fence
  }
  expect(
    SwitchProviderParams.safeParse({ envelope: env, agent, ...(options ? { options } : {}) })
      .success
  ).toBe(true)
  return current.host.mutations.switchProvider(QUEUED_RIG_CALLER, {
    envelope: env,
    agent,
    accountHome: accountHomeOverride ?? (agent === 'claude' ? claudeHome : codexHome),
    ...(options ? { options } : {})
  })
}

export async function appendAssistantReply(
  current: QueuedMessageTestRig,
  provider: 'claude',
  text: string,
  turnId: string
): Promise<void> {
  current
    .providerEvents()
    .appendItem(
      { provider, sessionId: THREAD, uuid: `${turnId}-reply` },
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] },
      { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  await current.host.flushStreamedEvents(SESSION)
}

export async function waitForIdleLoop(current: QueuedMessageTestRig): Promise<void> {
  await eventually(() =>
    expect(current.host.collaboratorsForTests().conversationDelivery.loop.isRunning(SESSION)).toBe(
      false
    )
  )
}

export async function listHarnessSwitchDividers(current: QueuedMessageTestRig) {
  const page = await current.host.history({ sessionId: SESSION, direction: 'tail' })
  if (!page.ok) {
    throw new Error('history refused')
  }
  return page.page.items.filter(
    (item) =>
      item.body.kind === 'status' &&
      item.body.presentation === AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION
  )
}

export function dispatchedText(call: Parameters<QueuedMessageTestRig['dispatch']>): string {
  const body = call[0].body
  return body.blocks
    .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
}
