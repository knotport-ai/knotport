// A rig's chat written, cleared and rewound as its owner does it, for what reads its history meanwhile.
import { expect } from 'vitest'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalItemBody
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalItemKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { activeProviderContext } from '../../../../../shared/agent-session/conversation-context/agent-session-provider-context'
import { computeAgentSessionPayloadFingerprint } from '../../../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { hostTestOperationId } from './structured-agent-session-host-test-data.test-fixture'
import {
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'

type Rig = Pick<QueuedMessageTestRig, 'host' | 'store' | 'journal' | 'send'>

const fenceOf = (rig: Rig, sessionId: string): number =>
  rig.store.getRecord(sessionId)!.lease.runtimeFence

const envelopeOf = (
  rig: Rig,
  sessionId: string,
  method: string,
  fields: Record<string, unknown>
) => ({
  sessionId,
  clientOperationId: hostTestOperationId(),
  expectedRuntimeFence: fenceOf(rig, sessionId),
  payloadFingerprint: computeAgentSessionPayloadFingerprint({ method, sessionId, fields })
})

/** A finished turn: a message the owner sent, then its record and one entry for each body. The ids of
 *  all of them, in order. */
export async function writeRigTurn(
  rig: Rig,
  sessionId: string,
  turnId: string,
  bodies: readonly AgentJournalItemBody[]
): Promise<string[]> {
  const sent = rig.send(`Asked in ${turnId}`, undefined, {
    sessionId,
    fence: fenceOf(rig, sessionId)
  })
  expect(await sent.result).toMatchObject({ ok: true })
  const journal = rig.journal(sessionId)
  await expect
    .poll(async () => (await journal.reads.submission(sent.id))?.handedOverAt)
    .toBeDefined()
  const context = activeProviderContext(rig.store.getRecord(sessionId)!)
  const threadId = context.head!.handle.nativeId
  const fence = fenceOf(rig, sessionId)
  const at = (ordinal: number) => ({ provider: 'codex', threadId, turnId, ordinal }) as const
  await rig.host.settleLateDispatch({
    sessionId,
    clientMessageId: sent.id,
    providerIdentity: at(0)
  })
  const ask = agentJournalItemKey({ provider: 'knotport', clientMessageId: sent.id })
  const turn = await journal.appendItem(
    at(1),
    { kind: 'turn', turnId, state: 'completed', outcome: 'success', userItemId: ask },
    { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
  const ids = [ask, turn.itemId]
  for (const [index, body] of bodies.entries()) {
    const turnScope = { kind: 'turn', turnItemId: turn.itemId } as const
    const written = await journal.appendItem(at(index + 2), body, { fence, turnScope })
    ids.push(written.itemId)
  }
  return ids
}

/** Clears the chat's context; its next message starts a new one. */
export async function clearRigChat(rig: Rig, sessionId: string): Promise<void> {
  const fields = { command: 'clear' } as const
  expect(
    await rig.host.conversationCommand(QUEUED_RIG_CALLER, {
      envelope: envelopeOf(rig, sessionId, 'agentSession.conversationCommand', fields),
      ...fields
    })
  ).toMatchObject({ ok: true })
}

/** Takes back this message of the owner's and all after it. */
export async function rewindRigChat(rig: Rig, sessionId: string, itemId: string): Promise<void> {
  const fields = { itemId, expectedEpoch: rig.journal(sessionId).cursor().epoch }
  expect(
    await rig.host.rewind(QUEUED_RIG_CALLER, {
      ...fields,
      envelope: envelopeOf(rig, sessionId, 'agentSession.rewind', fields)
    })
  ).toMatchObject({ ok: true })
}
