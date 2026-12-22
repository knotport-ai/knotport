import { KnotportRuntimeService } from '../knotport-runtime'
import * as registry from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { recoverGatewayCommand } from './gateway-command-recovery'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { GatewayCommand, GatewayCommandReceipt } from '../../../shared/gateway/gateway-v1'
import {
  GatewayCommandAuthority,
  type GatewayCommandEffect,
  type GatewayCommandPrincipal,
  type GatewayDecision
} from './gateway-command-authority'
import { GatewayShadowStore } from './gateway-shadow-store'

const cleanup = new Set<() => void>()
afterEach(() => {
  for (const close of cleanup) {
    close()
  }
  cleanup.clear()
})

function fixture(
  apply: GatewayCommandEffect = async (command) => ({
    status: 'applied',
    resourceId: 'attentionId' in command ? command.attentionId : command.botId
  }),
  alerts = false
) {
  const root = mkdtempSync(join(tmpdir(), 'gateway-authority-'))
  const path = join(root, 'gateway.sqlite')
  let store = new GatewayShadowStore(path, undefined, alerts)
  let owner = true
  let clock = 1_700_000_000_000
  const attention: GatewayDecision = {
    kind: 'decision',
    id: 'worker-approval:dispatch:prompt',
    summary: 'Test permission',
    status: 'open',
    decisionType: 'approval',
    sourceRevision: 'first',
    occurredAt: 1,
    target: { kind: 'worker', dispatchId: 'dispatch', promptId: 'prompt' }
  }
  const project = (overrides: Partial<GatewayDecision> = {}) => {
    store.reconcile('orchestration', [
      { kind: 'attention', attention: { ...attention, ...overrides } }
    ])
  }
  project()
  cleanup.add(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  const desktop: GatewayCommandPrincipal = {
    id: 'owner',
    actor: { accountId: 'owner', deviceId: 'desktop' },
    channel: 'desktop',
    isCurrentOwner: () => owner
  }
  const phone: GatewayCommandPrincipal = {
    ...desktop,
    actor: { accountId: 'owner', deviceId: 'phone' },
    channel: 'pairedDevice'
  }
  const effect = vi.fn(apply)
  const envelope = () => ({
    schemaVersion: 1 as const,
    targetGatewayId: store.sourceGatewayId,
    authorityEpoch: 1,
    expiresAt: clock + 100,
    clientOperationKey: randomUUID()
  })
  return {
    effect,
    desktop,
    phone,
    project,
    envelope,
    store: () => store,
    revoke: () => {
      owner = false
    },
    advance: () => {
      clock += 100
    },
    command: (choiceId: string): Extract<GatewayCommand, { type: 'answerDecision' }> => ({
      ...envelope(),
      type: 'answerDecision',
      attentionId: attention.id,
      expectedRevision: store.snapshot().records[0]!.revision,
      answer: { kind: 'choice', choiceId }
    }),
    makeAuthority: (
      finish = (input: Parameters<GatewayShadowStore['finishCommand']>[0]) =>
        store.finishCommand(input),
      recover?: ConstructorParameters<typeof GatewayCommandAuthority>[0]['recover']
    ) =>
      new GatewayCommandAuthority({
        claim: async (input) => store.claimCommand(input),
        finish: async (input) => finish(input),
        resolution: async (id) => store.decisionResolution(id),
        snapshot: async () => store.snapshot(),
        refresh: async () => {},
        apply: effect,
        recover,
        now: () => clock
      }),
    restart: () => {
      store.close()
      store = new GatewayShadowStore(path, undefined, alerts)
    }
  }
}

it.each(['desktop', 'phone'] as const)(
  'applies the first answer from %s and returns its actor and resolution to the other client',
  async (first) => {
    const rig = fixture()
    const authority = rig.makeAuthority()
    const after = rig.store().snapshot().cursor
    const allow = rig.command('allow')
    const deny = rig.command('deny')
    const [winner, loser] = await Promise.all([
      authority.submit(allow, rig[first]),
      authority.submit(deny, first === 'desktop' ? rig.phone : rig.desktop)
    ])
    const resolution = { actor: rig[first].actor, answer: allow.answer }
    expect(winner).toMatchObject({ status: 'applied', resolution })
    expect(loser).toMatchObject({ status: 'conflict', resolution })
    expect(rig.effect).toHaveBeenCalledTimes(1)
    expect(rig.store().eventsAfter(after)).toMatchObject([
      {
        type: 'event',
        event: {
          eventId: winner.eventId,
          sequence: after.sequence + 1,
          change: { type: 'commandApplied', actor: rig[first].actor }
        }
      }
    ])
  }
)

it('replays an identical request after a lost acknowledgement and rejects a changed body', async () => {
  const rig = fixture()
  const command = rig.command('allow')
  let lost: GatewayCommandReceipt | undefined
  const authority = rig.makeAuthority((input) => {
    lost = rig.store().finishCommand(input)
    throw new Error('Response lost after commit')
  })
  await expect(authority.submit(command, rig.phone)).rejects.toThrow('Response lost')
  rig.restart()
  const reopened = rig.makeAuthority()
  expect(await reopened.submit(command, rig.phone)).toEqual(lost)
  expect(
    await reopened.submit({ ...command, answer: { kind: 'choice', choiceId: 'deny' } }, rig.phone)
  ).toMatchObject({ status: 'conflict' })
  expect(rig.effect).toHaveBeenCalledTimes(1)
})

it('serializes duplicate delivery of an identical operation while it is in flight', async () => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const rig = fixture(async () => {
    entered.resolve()
    await release.promise
    return { status: 'applied', resourceId: 'decision' }
  })
  const authority = rig.makeAuthority()
  const command = rig.command('allow')
  const first = authority.submit(command, rig.desktop)
  await entered.promise
  const duplicate = authority.submit(command, rig.desktop)
  release.resolve()
  expect(await duplicate).toEqual(await first)
  expect(rig.effect).toHaveBeenCalledTimes(1)
})

it('revalidates held commands after a canonical change and after expiry', async () => {
  const rig = fixture()
  const gateway = rig.makeAuthority()
  const taken = rig.command('deny')
  const expired = rig.command('deny')
  for (const command of [taken, expired]) {
    expect(await gateway.submit(command, rig.phone, 'hold')).toMatchObject({ status: 'pending' })
  }
  const winner = await gateway.submit(rig.command('allow'), rig.desktop)
  rig.project({ status: 'resolved', sourceRevision: 'answered' })
  expect(await gateway.submit(taken, rig.phone)).toMatchObject({
    status: 'conflict',
    resolution: winner.resolution
  })
  rig.advance()
  expect(await gateway.submit(expired, rig.phone)).toMatchObject({ status: 'expired' })
  expect(rig.effect).toHaveBeenCalledTimes(1)
})

it('rejects non-owners, stale epochs and revoked held actions before reaching the effect', async () => {
  const rig = fixture()
  const gateway = rig.makeAuthority()
  const pending = rig.command('allow')
  const outsider = { ...rig.phone, id: 'member', isCurrentOwner: () => false }
  expect(await gateway.submit(pending, outsider)).toMatchObject({ status: 'refused' })
  expect(
    await gateway.submit({ ...rig.command('allow'), authorityEpoch: 2 }, rig.phone)
  ).toMatchObject({ status: 'conflict' })
  expect(await gateway.submit(pending, rig.phone, 'hold')).toMatchObject({ status: 'pending' })
  rig.revoke()
  expect(await gateway.submit(pending, rig.phone)).toMatchObject({ status: 'refused' })
  expect(rig.effect).not.toHaveBeenCalled()
})

it('cancels only the same principal’s pending submission and prevents any late effect', async () => {
  const rig = fixture()
  const gateway = rig.makeAuthority()
  const pending = rig.command('allow')
  const cancel = {
    ...rig.envelope(),
    type: 'cancelPendingCommand' as const,
    pendingOperationKey: pending.clientOperationKey
  }
  expect(await gateway.submit(pending, rig.phone, 'hold')).toMatchObject({ status: 'pending' })
  const other = { ...rig.desktop, id: 'other' }
  expect(await gateway.submit(cancel, other)).toMatchObject({ status: 'conflict' })
  const receipt = await gateway.submit(cancel, rig.desktop)
  expect(receipt).toMatchObject({ status: 'applied', actor: rig.desktop.actor })
  expect(await gateway.submit(pending, rig.phone)).toMatchObject({ status: 'cancelled' })
  expect(rig.effect).not.toHaveBeenCalled()
})

it('returns an unknown outcome after restart in an accepted command and never repeats its effect', async () => {
  const rig = fixture()
  const command = rig.command('allow')
  const authority = rig.makeAuthority(() => {
    throw new Error('Interrupted before receipt commit')
  })
  await expect(authority.submit(command, rig.phone)).rejects.toThrow('Interrupted')
  rig.restart()
  expect(await rig.makeAuthority().submit(command, rig.phone)).toMatchObject({
    status: 'outcomeUnknown'
  })
  expect(rig.effect).toHaveBeenCalledTimes(1)
})

it('reconciles a canonical result for an interrupted command without executing again', async () => {
  const rig = fixture()
  const command = rig.command('allow')
  const authority = rig.makeAuthority(() => {
    throw new Error('Interrupted before receipt commit')
  })
  await expect(authority.submit(command, rig.phone)).rejects.toThrow('Interrupted')
  rig.restart()
  const recover = vi.fn(async (_command, prior: GatewayCommandReceipt) => ({
    receipt: { ...prior, status: 'applied' as const, resourceId: command.attentionId }
  }))
  const reopened = rig.makeAuthority(undefined, recover)
  const result = await reopened.submit(command, rig.phone)
  expect(result).toMatchObject({ status: 'applied', actor: rig.phone.actor })
  expect(await reopened.submit(command, rig.phone)).toEqual(result)
  expect(recover).toHaveBeenCalledTimes(1)
  expect(rig.effect).toHaveBeenCalledTimes(1)
})

it('keeps terminal-only placeholders outside the actionable decision set', async () => {
  const rig = fixture()
  rig.project({ status: 'unavailable', target: undefined })
  const receipt = await rig.makeAuthority().submit(rig.command('allow'), rig.phone)
  expect(receipt.status).toBe('conflict')
  expect(rig.effect).not.toHaveBeenCalled()
})

it('keeps a started task and one settled occurrence after restart and repeated completion signals', async () => {
  const rig = fixture(async () => ({
    status: 'applied',
    resourceId: 'gateway-task:chat',
    startedTask: {
      sessionId: 'chat',
      clientMessageId: 'message',
      fingerprint: 'fixture',
      task: { id: 'gateway-task:chat', title: 'Fixture', status: 'running', createdAt: 1000 }
    }
  }))
  const receipt = await rig.makeAuthority().submit(
    {
      ...rig.envelope(),
      type: 'startTask',
      botId: 'bot',
      instruction: 'Run the fixture'
    },
    rig.phone
  )
  expect(receipt).toMatchObject({ status: 'applied', resourceId: 'gateway-task:chat' })
  rig.restart()
  const before = rig.store().snapshot().cursor
  expect(rig.store().runningTasks()).toHaveLength(1)
  rig.store().settleTask('chat', 'completed', 1010)
  rig.store().settleTask('chat', 'completed', 1010)
  expect(rig.store().runningTasks()).toEqual([])
  expect(rig.store().snapshot().records).toContainEqual(
    expect.objectContaining({
      kind: 'attention',
      attention: expect.objectContaining({ id: 'started-task-outcome:chat' })
    })
  )
  expect(rig.store().eventsAfter(before)).toHaveLength(2)
})

it.each(['reply', 'settlement'])(
  'alerts once when the %s is first and preserves follow-ups',
  async (first) => {
    const at = Date.now()
    const rig = fixture(
      async () => ({
        status: 'applied',
        resourceId: 'gateway-task:chat',
        startedTask: {
          sessionId: 'chat',
          clientMessageId: 'message',
          fingerprint: 'fixture',
          task: {
            id: 'gateway-task:chat',
            title: 'Fixture',
            status: 'running',
            createdAt: at - 100
          }
        }
      }),
      true
    )
    await rig.makeAuthority().submit(
      {
        ...rig.envelope(),
        type: 'startTask',
        botId: 'bot',
        instruction: 'Run the fixture'
      },
      rig.phone
    )
    const reply = (time: number) =>
      rig.store().reconcile(
        'botChats',
        [
          {
            kind: 'attention',
            attention: {
              kind: 'information',
              id: `bot-chat-reply:chat:${time}`,
              taskId: 'gateway-task:chat',
              outcome: 'completed',
              summary: 'Done',
              occurredAt: time
            }
          }
        ],
        'owner'
      )
    const settle = () => rig.store().settleTask('chat', 'completed', at)
    if (first === 'reply') {
      reply(at)
    } else {
      settle()
    }
    rig.restart()
    settle()
    reply(at)
    const pending = rig.store().alerts.pending(at, 'owner')
    expect(pending).toHaveLength(1)
    rig.store().alerts.acknowledge(pending[0]!.intent.eventId, 'owner')
    reply(at)
    expect(rig.store().alerts.pending(at, 'owner')).toHaveLength(0)
    reply(at + 1)
    expect(rig.store().alerts.pending(at + 1, 'owner')).toHaveLength(1)
  }
)

it('persists the delivery journal across /clear and interrupted answers', async () => {
  const rig = fixture()
  const attentionId = 'bot-chat-question:root:1000'
  rig.project({
    id: attentionId,
    decisionType: 'question',
    target: { kind: 'chat', sessionId: 'active', botId: 'bot' }
  })
  const command = {
    ...rig.command('allow'),
    attentionId,
    answer: { kind: 'text' as const, text: 'Yes' }
  }
  const interrupted = rig.makeAuthority(() => {
    throw new Error('Interrupted')
  })
  await expect(interrupted.submit(command, rig.phone)).rejects.toThrow('Interrupted')
  rig.restart()
  const journalReads = vi
    .fn()
    .mockResolvedValue({ submission: async () => ({ dispatchState: 'accepted' }) })
  const host = vi.spyOn(registry, 'getStructuredAgentSessionHost')
  vi.mocked(registry.getStructuredAgentSessionHost, { partial: true }).mockReturnValue({
    journalReads
  })
  try {
    const runtime = new KnotportRuntimeService()
    const reopened = rig.makeAuthority(undefined, (...args) =>
      recoverGatewayCommand(runtime, ...args)
    )
    expect(await reopened.submit(command, rig.phone)).toMatchObject({ status: 'applied' })
    expect(journalReads).toHaveBeenCalledWith('active')
    expect(rig.effect).toHaveBeenCalledTimes(1)
  } finally {
    host.mockRestore()
  }
})

it('replays a bound phone message exactly once without rediscovering a new target', async () => {
  const rig = fixture()
  const command = {
    ...rig.envelope(),
    type: 'messageBot' as const,
    botId: 'helper',
    conversationId: 'side',
    botTurnEpoch: 'conversation',
    steerIntoTurnItemId: 'first',
    text: 'Use revised prices'
  }
  const receipt = await rig.makeAuthority().submit(command, rig.phone)
  expect(receipt.status).toBe('applied')
  rig.restart()
  expect(await rig.makeAuthority().submit(command, rig.phone)).toEqual(receipt)
  expect(rig.effect).toHaveBeenCalledTimes(1)
  expect(rig.effect.mock.calls[0][0]).toMatchObject({
    steerIntoTurnItemId: 'first',
    botTurnEpoch: 'conversation'
  })
})

const BOT_ITEM = {
  id: 'bot-item-attention:item:7',
  decisionType: 'needsYou',
  target: { kind: 'botItem', botId: 'bot', itemUid: 'item', questionId: 'e7' }
} satisfies Partial<GatewayDecision>

it('dismisses a bot item’s decision once, with no resolution, and never another kind', async () => {
  const rig = fixture()
  const gateway = rig.makeAuthority()
  const dismiss = () => {
    const { answer: _answer, ...command } = rig.command('allow')
    return { ...command, type: 'dismissDecision' as const }
  }
  expect(await gateway.submit(dismiss(), rig.phone)).toMatchObject({ status: 'refused' })
  // Refused for its kind before its revision: no newer revision would take it either.
  expect(await gateway.submit({ ...dismiss(), expectedRevision: 99 }, rig.phone)).toMatchObject({
    status: 'refused'
  })
  rig.project(BOT_ITEM)
  const current = { ...dismiss(), attentionId: BOT_ITEM.id }
  const { revision } = rig
    .store()
    .snapshot()
    .records.find((record) => record.kind === 'attention' && record.attention.id === BOT_ITEM.id)!
  expect(
    await gateway.submit({ ...current, expectedRevision: revision + 1 }, rig.phone)
  ).toMatchObject({ status: 'conflict', currentRevision: revision })
  expect(rig.effect).not.toHaveBeenCalled()
  const after = rig.store().snapshot().cursor
  const command = { ...dismiss(), attentionId: BOT_ITEM.id, expectedRevision: revision }
  const receipt = await gateway.submit(command, rig.phone)
  expect(receipt).toMatchObject({ status: 'applied', resourceId: BOT_ITEM.id })
  expect(receipt.resolution).toBeUndefined()
  expect(await gateway.submit(command, rig.phone)).toEqual(receipt)
  expect(rig.effect).toHaveBeenCalledOnce()
  expect(rig.store().eventsAfter(after)).toMatchObject([
    { event: { change: { type: 'commandApplied', command: 'dismissDecision' } } }
  ])
  rig.project({ ...BOT_ITEM, status: 'resolved' })
  expect(await gateway.submit({ ...dismiss(), attentionId: BOT_ITEM.id }, rig.phone)).toMatchObject(
    { status: 'conflict' }
  )
})
