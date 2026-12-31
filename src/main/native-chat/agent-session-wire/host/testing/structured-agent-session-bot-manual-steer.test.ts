import { afterEach, describe, expect, it } from 'vitest'
import type { AgentChatPermissionChoice } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentSessionFailureFact } from '../../../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../../../shared/agent-session/failures/agent-session-failure-words'
import { QUEUED_MESSAGE_PAUSED_SEND_FAILED } from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { JournalSubmissionConsume } from '../../../agent-session-journal/journal-store-contracts'
import { QueuedMessageNotConsumableError } from '../../../agent-session-journal/queued-messages/queued-message-consume-error'
import type { QueuedSendOwner } from '../../delivery/structured-agent-session-queued-send-decision'
import { captureHostStructuredAgentSessionWork } from '../../observations/structured-agent-session-read-work'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION as sessionId,
  HOST_TEST_THREAD as threadId,
  hostTestMessage,
  hostTestOperationId
} from './structured-agent-session-host-test-data.test-fixture'
import { APPROVAL } from './structured-agent-session-leftover-settlement.test-fixture'
import { openOwnerTurn } from './structured-agent-session-owner-turn.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import {
  eventually,
  type RigSendOptions
} from './structured-agent-session-queued-message-rig-provider.test-fixture'

let rig: QueuedMessageTestRig
afterEach(async () => rig?.dispose())

const helper = { botId: 'helper', verify: () => true }
const live: {
  steering: 'inject' | 'queue' | undefined
  permission: AgentChatPermissionChoice | undefined
  /** The agent still owes work outside its turn, so a switch to another one waits. */
  owes: boolean
} = { steering: 'inject', permission: undefined, owes: false }
afterEach(() => void (live.owes = false))

async function setup(turnOwner: string | null = 'helper', agent?: 'claude') {
  Object.assign(live, { steering: 'inject', permission: undefined })
  rig = await createQueuedMessageTestRig({
    ...(agent ? { agent } : {}),
    wrapAdapter: (adapter) => ({
      ...adapter,
      steeringMode: () => live.steering,
      runningPermissionMode: () => live.permission,
      holdsDispatch: () => live.owes
    })
  })
  return openOwnerTurn(rig, turnOwner ?? undefined)
}

/** The ordinary queued message an owner writes while their bot works: no turn is named on it. */
async function queueOwnerCard(options: RigSendOptions = { ownerBotId: 'helper' }) {
  const sent = rig.send('Use revised prices', 'queue-if-active', options)
  expect(await sent.result).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
  return sent.id
}

/** The same message, queued while the chat allowed up to `ceiling`. */
async function queueLimitedCard(ceiling: 'ask' | 'auto') {
  const id = hostTestOperationId()
  await rig.journal().queuedMessages.insert({
    messageId: id,
    body: { ...hostTestMessage('Only read'), queuedPermissionCeiling: ceiling },
    ownerBotId: 'helper',
    deliveryMode: 'queue',
    unattended: false
  })
  return id
}

async function published(id: string) {
  const reply = await rig.host.history({ sessionId, direction: 'tail' })
  if (!reply.ok) {
    throw new Error('history refused')
  }
  return reply.page.queuedMessages?.find((card) => card.messageId === id)
}

const press = (id: string, owner = helper, operation = hostTestOperationId()) =>
  rig.sendNow(id, operation, sessionId, owner)

/** A person's Stop is accepted, and the turn has not ended yet. */
async function startStop() {
  const liveTurnId = (await rig.host.currentWork(sessionId))!.activeTurnId()!
  await rig.journal().acceptStop({
    event: { reason: 'user-stop', turnId: liveTurnId },
    fence: 1,
    liveTurnId
  })
}

/** A switch to another agent is asked for, and what the chat still owes holds it back. */
async function startSwitch() {
  await rig.store.updateRecord(sessionId, {
    kind: 'stage-provider-switch',
    pending: {
      provider: 'claude',
      accountHome: { variable: 'CLAUDE_CONFIG_DIR', path: '/private-fixture/claude' },
      fromProvider: 'codex',
      requestedAt: HOST_TEST_NOW,
      operationId: hostTestOperationId()
    },
    now: HOST_TEST_NOW
  })
}

async function startCompacting() {
  await rig
    .journal()
    .appendItem(
      { provider: 'codex', threadId, turnId: 'compact:1', ordinal: 0 },
      { kind: 'turn', turnId: 'compact:1', state: 'running', startedAt: HOST_TEST_NOW },
      { fence: 1, turnScope: { kind: 'thread' } }
    )
}

const EDITING = 'Finish editing the queued message before sending this one.'

async function openEditor(id: string) {
  const { queuedMessages } = rig.journal()
  const editor = { callerKey: 'other-device', editId: 'edit-1' }
  const { fingerprint } = (await queuedMessages.get(id))!
  await queuedMessages.editLeases.acquire(editor, { messageId: id, fingerprint })
  return editor
}

/** The write one accepted press makes, without the checks the host makes first. */
async function handOver(id: string, joins?: JournalSubmissionConsume['joins']) {
  const { body, fingerprint } = (await rig.journal().queuedMessages.get(id))!
  return rig.journal().appendSubmission(
    {
      clientMessageId: hostTestOperationId(),
      origin: 'client',
      payloadFingerprint: fingerprint,
      body,
      fence: 1,
      handoverRecorded: true
    },
    { messageId: id, expect: 'waiting', ...(joins ? { joins } : {}) }
  )
}

/** An approval the owner's own running turn is waiting on. */
async function askApproval(turnItemId: string) {
  rig.providerEvents().appendItem(
    APPROVAL,
    {
      kind: 'approval',
      title: 'Run command?',
      detail: null,
      options: [{ id: 'yes', label: 'Allow' }],
      resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    },
    { turnScope: { kind: 'turn', turnItemId } }
  )
  await rig.host.flushStreamedEvents(sessionId)
}

/** Everything a refused press must leave alone: the card with its binding, hold and mode, the
 *  queue's pause and the messages handed over so far. */
const kept = async (id: string) => {
  const reply = await rig.host.history({ sessionId, direction: 'tail' })
  return {
    card: await rig.journal().queuedMessages.get(id),
    pause: await rig.queuePause(),
    submissions: reply.ok && reply.page.submissions.map((sent) => sent.clientMessageId)
  }
}

const holdForRetry = (id: string) =>
  rig.journal().queuedMessages.hold({ messageIds: [id], reason: QUEUED_MESSAGE_PAUSED_SEND_FAILED })

/** The press is refused and changes nothing, for the card as it is and once it is held for retry. */
async function expectRefused(id: string, message?: string, owner: QueuedSendOwner | null = helper) {
  for (const held of [false, true]) {
    if (held) {
      await holdForRetry(id)
    }
    const before = await kept(id)
    expect(before.card).toMatchObject({ state: 'waiting' })
    expect(
      await rig.sendNow(id, hostTestOperationId(), sessionId, owner ?? undefined)
    ).toMatchObject({ ok: false, refusal: { message: message ?? expect.any(String) } })
    expect(await kept(id)).toEqual(before)
  }
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
}

/** A correction already bound to the running turn, held for retry so only a press can send it. */
async function queueBoundCard(binding: RigSendOptions) {
  live.steering = 'queue'
  const sent = rig.send('Use revised prices', undefined, binding)
  expect(await sent.result).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
  await holdForRetry(sent.id)
  live.steering = 'inject'
  expect(await rig.journal().queuedMessages.get(sent.id)).toMatchObject({
    deliveryMode: 'steer',
    holdReason: QUEUED_MESSAGE_PAUSED_SEND_FAILED,
    steerIntoTurnItemId: binding.steerIntoTurnItemId
  })
  return sent.id
}

const reportFailure = (turnItemId: string) =>
  rig.journal().appendItem(
    { provider: 'knotport', clientMessageId: 'usage-limit' },
    {
      kind: 'status',
      ...agentSessionFailureWords(
        agentSessionFailureFact('usageLimitReached', { usageLimit: {} }),
        {
          surface: 'row'
        }
      )
    },
    { fence: 1, turnScope: { kind: 'turn', turnItemId } }
  )

it.each([
  ['Claude', 'claude'],
  ['Codex', undefined]
] as const)(
  'offers the owner Send and delivers the card into the running %s turn once',
  async (_name, agent) => {
    const { binding } = await setup('helper', agent)
    const id = await queueOwnerCard()
    expect(await published(id)).not.toHaveProperty('waitsForAgent')

    const operation = hostTestOperationId()
    const [first, again] = await Promise.all([press(id, helper, operation), press(id)])
    expect(first).toMatchObject({ ok: true, value: { submission: {} } })
    expect(again).toMatchObject({ ok: true, value: { submission: {} } })
    expect(await press(id, helper, operation)).toMatchObject({ ok: true, replayed: true })

    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
    expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBe(binding.steerIntoTurnItemId)
    expect(await rig.handoff(id)).toMatchObject({
      ownerBotId: 'helper',
      steerIntoTurnItemId: binding.steerIntoTurnItemId
    })
    expect(await published(id)).toBeUndefined()
    expect(rig.starts).toHaveBeenCalledTimes(1)
    expect(rig.cancelTurn).not.toHaveBeenCalled()
  }
)

const OWNER_ONLY = 'Only the owner can send this message while the bot works.'

describe.each(['new', 'already bound'] as const)('refuses the card when (%s)', (kind) => {
  const queueCard = (binding: RigSendOptions) =>
    kind === 'new' ? queueOwnerCard() : queueBoundCard(binding)

  it.each([
    ['nobody is verified as the owner', null],
    ['ownership is no longer proven', { botId: 'helper', verify: () => false }],
    ['the owner answers for another bot', { botId: 'other', verify: () => true }]
  ])('%s', async (_case, owner) => {
    const { binding } = await setup()
    await expectRefused(await queueCard(binding), OWNER_ONLY, owner)
  })

  it('ownership is lost right before the write', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    let asked = 0
    const before = await kept(id)
    expect(await press(id, { botId: 'helper', verify: () => (asked += 1) === 1 })).toMatchObject({
      ok: false
    })
    expect(asked).toBe(2)
    expect(await kept(id)).toEqual(before)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)
  })

  it('the running turn already reported its failure', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    await reportFailure(binding.steerIntoTurnItemId)
    expect(await published(id)).toMatchObject({ waitsForAgent: true })
    await expectRefused(id)
  })

  it('the agent takes messages only between turns', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    live.steering = 'queue'
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'turn' })
    expect(await published(id)).not.toHaveProperty('sendWhenReady')
    await expectRefused(id)
  })

  it('the agent stops taking messages mid-turn before the write', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    const before = await kept(id)
    let asked = 0
    const verify = () => {
      asked += 1
      live.steering = asked > 1 ? undefined : 'inject'
      return true
    }
    expect(await press(id, { ...helper, verify })).toMatchObject({ ok: false })
    expect(await kept(id)).toEqual(before)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)
  })

  it('the turn is being stopped', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    await startStop()
    await expectRefused(id, 'Wait for the agent to stop.')
  })

  it('a request is waiting for an answer', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    await askApproval(binding.steerIntoTurnItemId)
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'prompt' })
    await expectRefused(id, 'Answer the pending request before sending this message.')
  })

  it('another device has the message open for editing', async () => {
    const { binding } = await setup()
    const id = await queueCard(binding)
    await openEditor(id)
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'editing' })
    const before = await kept(id)
    expect(await press(id)).toMatchObject({ ok: false, refusal: { message: EDITING } })
    expect(await kept(id)).toEqual(before)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)
  })
})

describe('refuses the owner when', () => {
  it.each([null, 'other'])('the running turn was opened by %s', async (turnOwner) => {
    await setup(turnOwner)
    const id = await queueOwnerCard()
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'turn' })
    await expectRefused(id)
  })

  it('the turn runs with more permission than the message allows', async () => {
    await setup()
    const id = await queueLimitedCard('ask')
    live.permission = 'ask'
    expect(await published(id)).not.toHaveProperty('waitsForAgent')
    live.permission = 'auto'
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'permission' })
    await expectRefused(id)
  })

  it('the chat now allows less than the running turn', async () => {
    await setup()
    const id = await queueLimitedCard('auto')
    live.permission = 'auto'
    await rig.store.replaceSessionOptions({
      sessionId,
      fence: rig.store.getConversation(sessionId)!.currentFence,
      permissionMode: 'ask',
      now: HOST_TEST_NOW
    })
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'permission' })
    await expectRefused(id)
  })

  it('it was written with other settings', async () => {
    await setup()
    const id = await queueOwnerCard({ ownerBotId: 'helper', carried: { model: 'new-model' } })
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'options' })
    expect(await published(id)).not.toHaveProperty('sendWhenReady')
    await expectRefused(id)
  })
})

describe("refuses a person's own message, without marking it to go later, when", () => {
  async function queuePlainCard(options?: RigSendOptions) {
    await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active', options)
    expect(await sent.result).toMatchObject({ ok: true, value: { queued: { state: 'waiting' } } })
    return sent.id
  }

  it('the turn is being stopped', async () => {
    const id = await queuePlainCard()
    await startStop()
    await expectRefused(id, 'Wait for the agent to stop.', null)
  })

  it('another person wrote it for the bot', async () => {
    const id = await queuePlainCard({ botChat: true })
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'turn' })
    await expectRefused(id, undefined, null)
  })

  it('the turn runs with more permission than the message allows', async () => {
    await setup(null)
    const id = hostTestOperationId()
    await rig.journal().queuedMessages.insert({
      messageId: id,
      body: { ...hostTestMessage('Only read'), queuedPermissionCeiling: 'ask' },
      deliveryMode: 'queue',
      unattended: false
    })
    live.permission = 'auto'
    expect(await published(id)).toMatchObject({ waitsForAgent: true, waitReason: 'permission' })
    await expectRefused(id, undefined, null)
  })

  it('the agent is compacting the conversation', async () => {
    const { turn } = await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active')
    await sent.result
    await holdForRetry(sent.id)
    await turn('completed')
    await startCompacting()
    expect(await published(sent.id)).toMatchObject({ waitReason: 'command' })
    await expectRefused(sent.id, undefined, null)
  })

  it('the idle chat is changing its agent, with the queue paused after a Stop', async () => {
    live.owes = true
    const { turn } = await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active')
    await sent.result
    await startStop()
    await turn('completed')
    await startSwitch()
    expect((await rig.host.currentWork(sessionId))?.working()).toBe(false)
    expect(await rig.queuePause()).toMatchObject({ reason: 'stopped' })
    expect(await published(sent.id)).toMatchObject({ waitsForAgent: true, waitReason: 'switching' })
    await expectRefused(sent.id, 'Wait for the agent switch to finish.', null)
  })

  it.each([
    ['the chat is changing its agent', startSwitch, 'Wait for the agent switch to finish.'],
    ['the turn is being stopped', startStop, 'Wait for the agent to stop.'],
    ['the conversation is compacting', startCompacting, 'Wait for the running command to finish.']
  ])('no agent runs yet and %s', async (_case, begin, message) => {
    live.owes = true
    const { turn } = await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active')
    await sent.result
    if (begin === startCompacting) {
      await holdForRetry(sent.id)
      await turn('completed')
    }
    await begin()
    rig.host.collaboratorsForTests().sessions.get(sessionId)!.child = null
    expect((await rig.host.currentWork(sessionId))?.working()).toBe(true)
    await expectRefused(sent.id, message, null)
  })
})

describe('an open editor in an idle chat', () => {
  it("keeps every device's Send and the queue itself waiting until it closes", async () => {
    const { turn } = await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active')
    await sent.result
    const editor = await openEditor(sent.id)
    await turn('completed')
    rig.host.wakeQueuedMessages(sessionId)
    expect((await rig.host.currentWork(sessionId))?.activeTurnId()).toBeNull()

    expect(await published(sent.id)).toMatchObject({ waitsForAgent: true, waitReason: 'editing' })
    const before = await kept(sent.id)
    expect(await rig.sendNow(sent.id)).toMatchObject({ ok: false, refusal: { message: EDITING } })
    expect(await kept(sent.id)).toEqual(before)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)

    await rig.journal().queuedMessages.editLeases.release(editor, sent.id)
    rig.host.wakeQueuedMessages(sessionId)
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  })

  it('is asked about again in the write that hands the message over or marks it', async () => {
    const { turn } = await setup(null)
    const sent = rig.send('Use revised prices', 'queue-if-active')
    await sent.result
    await openEditor(sent.id)
    await turn('completed')
    const before = await kept(sent.id)
    await expect(handOver(sent.id)).rejects.toBeInstanceOf(QueuedMessageNotConsumableError)
    expect(await rig.journal().queuedMessages.steerWhenReady(sent.id)).toBeNull()
    expect(await kept(sent.id)).toEqual(before)
  })
})

it('joins the same turn again after the agent provably never got the message', async () => {
  const { binding } = await setup()
  const id = await queueOwnerCard()
  expect(await press(id)).toMatchObject({ ok: true, value: { submission: {} } })
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  await rig.host.settleLateDispatch({
    sessionId,
    clientMessageId: await rig.handoffId(id),
    state: 'rejected',
    ...agentSessionFailureWords(
      agentSessionFailureFact('notDelivered', { neverReachedAgent: true }),
      { surface: 'rejection' }
    )
  })
  expect(await rig.journal().queuedMessages.get(id)).toMatchObject({
    state: 'waiting',
    deliveryMode: 'queue',
    steerIntoTurnItemId: binding.steerIntoTurnItemId
  })
  expect(await published(id)).not.toHaveProperty('waitsForAgent')

  expect(await press(id)).toMatchObject({ ok: true, value: { submission: {} } })
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(3))
  expect(rig.dispatch.mock.calls[2][0].botTurnItemId).toBe(binding.steerIntoTurnItemId)
})

it('opens its own turn when the turn it named is over', async () => {
  const { binding, turn } = await setup()
  const id = await queueBoundCard(binding)
  await turn('completed')
  expect(await press(id)).toMatchObject({ ok: true, value: { submission: {} } })
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
  expect(rig.dispatch.mock.calls[1][0].botTurnItemId).toBeNull()
})

it('keeps no turn a message named before when nothing checked that turn for this press', async () => {
  const { binding } = await setup()
  const id = await queueBoundCard(binding)
  await handOver(id)
  expect(await rig.handoff(id)).toMatchObject({ ownerBotId: 'helper', queuedMessageId: id })
  expect(await rig.handoff(id)).not.toHaveProperty('steerIntoTurnItemId')
})

describe('the writer hands a message over only into', () => {
  const authority = () =>
    captureHostStructuredAgentSessionWork(
      { store: rig.store, sessions: rig.host.collaboratorsForTests().sessions },
      sessionId,
      rig.journal()
    )
  const steerOf = (binding: { botTurnEpoch: string; steerIntoTurnItemId: string }) => ({
    ownerBotId: 'helper',
    epoch: binding.botTurnEpoch,
    turnItemId: binding.steerIntoTurnItemId
  })

  async function expectNotHandedOver(id: string, joins: JournalSubmissionConsume['joins']) {
    const before = await kept(id)
    await expect(handOver(id, joins)).rejects.toBeInstanceOf(QueuedMessageNotConsumableError)
    expect(await kept(id)).toEqual(before)
    expect(rig.dispatch).toHaveBeenCalledTimes(1)
  }

  it.each(['new', 'already bound'] as const)(
    'the running turn, in this conversation, for its own bot (%s card)',
    async (kind) => {
      const { binding } = await setup()
      const id = await (kind === 'new' ? queueOwnerCard() : queueBoundCard(binding))
      const turn = steerOf(binding)
      for (const wrong of [
        { ...turn, epoch: 'replaced-conversation' },
        { ...turn, turnItemId: 'another-turn' },
        { ...turn, ownerBotId: 'other' }
      ]) {
        await expectNotHandedOver(id, { turn: wrong, live: authority })
      }
      await expectNotHandedOver(id, { turn, live: () => null })
      await askApproval(binding.steerIntoTurnItemId)
      await expectNotHandedOver(id, { turn, live: authority })
    }
  )

  it.each(['new', 'already bound'] as const)(
    'a turn that has not reported its failure (%s card)',
    async (kind) => {
      const { binding } = await setup()
      const id = await (kind === 'new' ? queueOwnerCard() : queueBoundCard(binding))
      await reportFailure(binding.steerIntoTurnItemId)
      await expectNotHandedOver(id, { turn: steerOf(binding), live: authority })
    }
  )

  // A Codex turn can change its settings mid-turn, so the host alone answers for those.
  it.each([
    ['its own bot wrote', undefined, { ownerBotId: 'other' }],
    ['keeps its settings', 'claude', { ownerBotId: 'helper', carried: { model: 'new-model' } }]
  ] as const)('a turn whose message %s', async (_case, agent, options) => {
    const { binding } = await setup('helper', agent)
    const id = await queueOwnerCard(options)
    await expectNotHandedOver(id, { turn: steerOf(binding), live: authority })
  })
})

it('offers an ordinary card Send when ready for a different model, and marks it once', async () => {
  rig = await createQueuedMessageTestRig()
  await openOwnerTurn(rig)
  const sent = rig.send('Try the other model', 'queue-if-active', {
    carried: { model: 'new-model' }
  })
  await sent.result
  expect(await published(sent.id)).toMatchObject({
    waitsForAgent: true,
    waitReason: 'options',
    sendWhenReady: true
  })
  expect(await rig.sendNow(sent.id)).toMatchObject({ ok: true, value: { queued: {} } })
  expect(await published(sent.id)).toMatchObject({ waitReason: 'options', steers: true })
  expect(await published(sent.id)).not.toHaveProperty('sendWhenReady')
  expect(rig.dispatch).toHaveBeenCalledTimes(1)
})
