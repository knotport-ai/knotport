import { botInputLimit } from '../../delivery/bot-input-isolation'
import { structuredAgentSessionMessageSendMutation } from '../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { exitChild } from './structured-agent-session-leftover-settlement.test-fixture'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionImmediatePermission } from '../../options/structured-agent-session-launch-permission'
import { OrchestrationDb } from '../../../../runtime/orchestration/db/orchestration-db'
import { mailTurnLimit } from '../../../../runtime/orchestration/mailbox/structured-pointer/structured-mail-card-admission'
import { sendAgentTurn } from '../../../../runtime/orchestration/turn-delivery/send-agent-turn'
import { botChatSessions } from '../../../../bots/bot-chat-session'
import { makeTestBot } from '../../../../bots/bot.test-fixture'
import {
  isSessionTainted,
  clearSessionTaint,
  getSessionTaintState
} from '../../../../security/taint-policy'
import { afterEach, it, expect } from 'vitest'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  HOST_TEST_SESSION as SESSION,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

let rig: QueuedMessageTestRig | undefined
afterEach(async () => {
  await rig?.dispose()
  clearSessionTaint(SESSION)
})

it.each(['ask', 'full-access'])(
  'isolates automation from an idle %s child and the next owner input',
  async (permissionMode) => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    await current.store.replaceSessionOptions({
      sessionId: SESSION,
      fence: current.store.getConversation(SESSION)!.currentFence,
      permissionMode,
      now: 1_700_000_000_000
    })
    const id = await current.workingSend()
    await current.settleAccepted(id, 'clean')
    const child = () => current.host.collaboratorsForTests().sessions.get(SESSION)?.child
    const before = child()
    expect(before?.taintedAtLaunch).toBe(false)
    const bot = makeTestBot({ chatSessionId: SESSION })
    const chats = botChatSessions({
      bots: { list: () => [bot], setHome: async () => bot },
      host: async () => current.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {},
      preflightSession: async (id) => {
        expect(isSessionTainted(id)).toBe(true)
      }
    })
    const send = chats.sendToSession(bot.id, SESSION, 'automation', {
      automationTaint: 'external_connector',
      messageId: hostTestOperationId()
    })
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(2))
    await current.settleAccepted(current.dispatch.mock.calls[1]![0].clientMessageId, 'automation')
    expect((await send).outcome.kind).toBe('sent')
    expect(child()).not.toBe(before)
    expect(child()?.taintedAtLaunch).toBe(true)
    expect(child()?.permissionMode).toBe('ask')
    expect(current.store.getRecord(SESSION)?.permissionMode).toBe(permissionMode)
    await publishTurn(current, current.dispatch.mock.calls[1]![0].clientMessageId, 'completed')
    const next = current.send('owner')
    expect(await next.result).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(3))
    expect(child()?.taintedAtLaunch).toBe(false)
    expect(child()?.permissionMode).toBe(permissionMode)
    await current.settleAccepted(next.id, 'owner')
  }
)

it('keeps a Full receiver on Full for an Ask status and bounds only the question and handoff', async () => {
  const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
  rig = current
  const { host, store } = current
  const fence = () => store.getConversation(SESSION)!.currentFence
  await store.replaceSessionOptions({
    sessionId: SESSION,
    fence: fence(),
    permissionMode: 'full-access',
    now: 1_700_000_000_000
  })
  await current.settleAccepted(await current.workingSend(), 'start')
  const db = new OrchestrationDb(':memory:')
  try {
    for (const purpose of ['status', 'question', 'handoff'] as const) {
      const id = hostTestOperationId()
      db.db
        .prepare(
          'INSERT INTO bot_requests(message_id,root_key,to_bot_id,purpose,depth,record) VALUES(?,?,?,?,?,?)'
        )
        .run(
          id,
          id,
          'reader',
          purpose,
          1,
          JSON.stringify({ purpose, callerCeiling: { level: 'ask' } })
        )
      const delivered = sendAgentTurn({
        kind: 'structured-session',
        host,
        callerKey: 'bot-chat:reader',
        sessionId: SESSION,
        turn: {
          body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: purpose }] },
          operationId: id,
          expectedRuntimeFence: fence(),
          delivery: 'queue',
          turnLimit: mailTurnLimit(db, [id])
        }
      })
      await eventually(() =>
        expect(current.dispatch.mock.calls.at(-1)?.[0].clientMessageId).toBe(id)
      )
      expect(host.collaboratorsForTests().sessions.get(SESSION)?.child?.permissionMode).toBe(
        purpose === 'status' ? 'full-access' : 'ask'
      )
      expect(store.getRecord(SESSION)?.permissionMode).toBe('full-access')
      await current.settleAccepted(id, purpose)
      expect((await delivered).kind).toBe('sent')
      await publishTurn(current, id, 'completed')
    }
  } finally {
    db.close()
  }
})

async function publishTurn(
  current: QueuedMessageTestRig,
  id: string,
  state: 'running' | 'completed'
) {
  return current.journal().appendItem(
    { provider: 'claude', sessionId: SESSION, uuid: id },
    {
      kind: 'turn',
      turnId: id,
      userItemId: agentJournalSubmissionKey(id),
      state,
      ...(state === 'completed' ? { outcome: 'success' as const, completedAt: Date.now() } : {})
    },
    {
      fence: current.store.getRecord(SESSION)!.lease.runtimeFence,
      turnScope: AGENT_JOURNAL_THREAD_SCOPE
    }
  )
}

async function restrictedCard(manual: boolean, tainted: boolean) {
  const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
  rig = current
  const { store, host } = current
  const fence = () => store.getRecord(SESSION)!.lease.runtimeFence
  await store.replaceSessionOptions({
    sessionId: SESSION,
    fence: fence(),
    permissionMode: 'full-access',
    now: 1_700_000_000_000
  })
  const busy = await current.workingSend()
  const sent = await sendAgentTurn({
    kind: 'structured-session',
    host,
    sessionId: SESSION,
    callerKey: 'bot-chat:review',
    admissionOnly: true,
    turn: {
      operationId: hostTestOperationId(),
      expectedRuntimeFence: fence(),
      delivery: 'queue',
      personsMessage: true,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'restricted work' }] },
      turnLimit: 'ask',
      ...(tainted ? { automationTaint: 'untrusted_webhook' as const } : {})
    }
  })
  if (sent.kind !== 'queued') {
    throw new Error('expected a queued card')
  }
  const { messageId } = sent.queued
  if (manual) {
    expect(await current.stop()).toMatchObject({ ok: true })
    expect(await current.sendNow(messageId)).toMatchObject({ ok: true })
  } else {
    await current.settleAccepted(busy, 'busy')
  }
  await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(2))
  const id = current.dispatch.mock.calls[1]![0].clientMessageId
  expect(await current.submission(id)).toMatchObject({
    queuedMessageId: messageId,
    ...(manual ? { origin: 'client' } : {})
  })
  const read = () => structuredAgentSessionImmediatePermission(host.deps, store.getRecord(SESSION)!)
  expect(read()).toBe('ask')
  expect(isSessionTainted(SESSION)).toBe(tainted)
  expect(host.reads.childLaunchPermissionMode(SESSION)).toBe('ask')
  expect(store.getRecord(SESSION)?.permissionMode).toBe('full-access')
  return { current, id, read, fence }
}

it.each([
  [true, true],
  [false, true],
  [true, false],
  [false, false]
])(
  'honors the stored Ask card with manual delivery %s and webhook taint %s',
  async (manual, tainted) => {
    const { current, id, read } = await restrictedCard(manual, tainted)
    await current.settleRejected(id, 'Declined before opening')
    expect(read()).toBe('full-access')
    expect(isSessionTainted(SESSION)).toBe(false)
  }
)

it.each(['status', 'steer'])(
  'keeps a live opener isolated across a joining %s and late rejection until completion',
  async (kind) => {
    const { current, id, read, fence } = await restrictedCard(false, true)
    await current.settleAccepted(id, 'accepted')
    expect(read()).toBe('ask')
    expect(isSessionTainted(SESSION)).toBe(true)
    await publishTurn(current, id, 'running')
    const joined =
      kind === 'steer'
        ? current.send('follow-up', undefined, { fence: fence() })
        : current.send('status', 'queue-if-active', {
            internal: true,
            fence: fence(),
            from: {
              kind: 'agent',
              senders: [],
              orchestration: {
                message: 'mail-notice',
                mailbox: 'term_status',
                dispatchId: null,
                messages: []
              }
            }
          })
    expect(await joined.result).toMatchObject({ ok: true })
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(3))
    const joinedId = current.dispatch.mock.calls[2]![0].clientMessageId
    if (kind === 'status') {
      expect((await current.submission(joinedId))?.steerIntoTurnItemId).toBeUndefined()
    }
    expect(read()).toBe('ask')
    expect(isSessionTainted(SESSION)).toBe(true)
    await current.settleRejected(id, 'late rejection')
    expect((await current.submission(id))?.dispatchState).toBe('accepted')
    await (kind === 'status'
      ? current.settleRejected(joinedId, 'status rejected')
      : current.settleAccepted(joinedId, 'follow-up'))
    expect(read()).toBe('ask')
    expect(isSessionTainted(SESSION)).toBe(true)
    expect(getSessionTaintState(SESSION).reasons).toContain('untrusted_webhook')
    await publishTurn(current, id, 'completed')
    expect(read()).toBe('full-access')
    expect(isSessionTainted(SESSION)).toBe(false)
    await current.workingSend({ fence: fence() })
    expect(current.host.reads.childLaunchPermissionMode(SESSION)).toBe('full-access')
    expect(isSessionTainted(SESSION)).toBe(false)
  }
)

it('releases accepted automation on confirmed exit before the first turn row', async () => {
  const { current, id, read, fence } = await restrictedCard(false, true)
  await current.settleAccepted(id, 'opening')
  expect(read()).toBe('ask')
  expect(isSessionTainted(SESSION)).toBe(true)
  await exitChild(current)
  expect(read()).toBe('full-access')
  expect(isSessionTainted(SESSION)).toBe(false)
  await current.workingSend({ fence: fence() })
  expect(current.host.reads.childLaunchPermissionMode(SESSION)).toBe('full-access')
})

it('strips client-provided taint and ceilings before writing a card', async () => {
  const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
  rig = current
  await current.workingSend()
  const id = hostTestOperationId()
  const result = await current.host.send(
    { callerKey: 'client-1' },
    {
      ...structuredAgentSessionMessageSendMutation({
        sessionId: SESSION,
        expectedRuntimeFence: 1,
        clientOperationId: id,
        delivery: 'queue-if-active',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'regular input' }],
          automationTaint: 'external_connector',
          botTurnLimit: 'ask'
        }
      }),
      userSend: true,
      turnLimit: 'ask',
      automationTaint: 'untrusted_webhook'
    }
  )
  if (!result.ok || !('queued' in result.value)) {
    throw new Error('expected a queued client send')
  }
  const card = await current.journal().queuedMessages.get(result.value.queued.messageId)
  expect(card?.body).toBeDefined()
  expect(card?.body).not.toHaveProperty('botTurnLimit')
  expect(card?.body).not.toHaveProperty('automationTaint')
})

it.each(['reject', 'accept'])(
  'combines a queued Ask opener with a Bot Auto join and restores Full after %s',
  async (outcome) => {
    const current = await createQueuedMessageTestRig({ agent: 'claude', restartable: true })
    rig = current
    const { host, store } = current
    const fence = () => store.getRecord(SESSION)!.lease.runtimeFence
    const read = () =>
      structuredAgentSessionImmediatePermission(host.deps, store.getRecord(SESSION)!)
    await store.replaceSessionOptions({
      sessionId: SESSION,
      fence: fence(),
      permissionMode: 'full-access',
      now: 1_700_000_000_000
    })
    const busy = await current.workingSend()
    const queued = current.send('Ask for this turn', 'queue-if-active', {
      targetSelection: { agent: 'claude', permissionMode: 'ask' }
    })
    expect(await queued.result).toMatchObject({ ok: true, value: { queued: {} } })
    await current.settleAccepted(busy, 'busy')
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(2))
    const opener = current.dispatch.mock.calls[1]![0].clientMessageId
    await current.settleAccepted(opener, 'queued opener')
    await publishTurn(current, opener, 'running')
    expect(read()).toBe('ask')
    const journal = current.journal()
    expect(botInputLimit(journal)).toBeUndefined()
    const joined = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: SESSION,
      callerKey: 'bot-chat:review',
      admissionOnly: true,
      turn: {
        operationId: hostTestOperationId(),
        expectedRuntimeFence: fence(),
        delivery: 'queue',
        turnLimit: 'auto',
        body: {
          kind: 'message',
          role: 'user',
          blocks: [{ type: 'text', text: 'Bot question' }],
          from: {
            kind: 'agent',
            senders: [],
            orchestration: {
              message: 'mail-notice',
              mailbox: 'term_join',
              dispatchId: null,
              messages: []
            }
          }
        }
      }
    })
    expect(joined.kind).not.toBe('refused')
    await eventually(() => expect(current.dispatch).toHaveBeenCalledTimes(3))
    const joinId = current.dispatch.mock.calls[2]![0].clientMessageId
    expect((await journal.reads.submissionBody(joinId))?.queuedPermissionCeiling).toBeUndefined()
    expect(botInputLimit(journal)).toBe('auto')
    expect(read()).toBe('ask')
    expect(
      structuredAgentSessionImmediatePermission(host.deps, store.getRecord(SESSION)!, 'submission')
    ).toBe('full-access')
    if (outcome === 'reject') {
      await current.settleRejected(joinId, 'Question rejected')
      expect(botInputLimit(journal)).toBeUndefined()
    } else {
      await current.settleAccepted(joinId, 'joined')
      expect(botInputLimit(journal)).toBe('auto')
    }
    expect(read()).toBe('ask')
    await publishTurn(current, opener, 'completed')
    expect(botInputLimit(journal)).toBeUndefined()
    expect(read()).toBe('full-access')
    expect(store.getRecord(SESSION)?.permissionMode).toBe('full-access')
    await current.workingSend({ fence: fence() })
    expect(host.reads.childLaunchPermissionMode(SESSION)).toBe('full-access')
  }
)
