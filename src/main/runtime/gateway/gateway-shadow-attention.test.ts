import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { GatewaySnapshot } from '../../../shared/gateway/gateway-v1'
import { botItemDeliveryAsk } from '../../../shared/bots/bot-item-delivery'
import { botItemsStoreFile } from '../../bots/bot-items-input'
import { BotItemOwnerWatch } from '../../bots/bot-item-owed-mail'
import { BotItemsStore } from '../../bots/bot-items-store'
import {
  recordSharedBotPendingApproval,
  sharedBotPendingApprovals
} from '../../bots/shared-groups/shared-bot-approval-registry'
import type { KnotportRuntimeService } from '../knotport-runtime'
import { DESKTOP_RPC_CALLER } from '../rpc/callers/rpc-caller-identity'
import { BOT_ITEM_OWNER_COMMENT_METHOD } from '../rpc/methods/bots-items-owner-comment'
import { BOT_ITEMS_OWNER_METHODS } from '../rpc/methods/bots-items-owner-methods'
import { recoverGatewayCommand } from './gateway-command-recovery'
import { onGatewayAlertAvailable } from './gateway-alert-source'
import { readGatewayBotItems } from './gateway-bot-item-source'
import {
  getGatewayCommandAuthority,
  getGatewayShadow,
  startGatewayShadow
} from './gateway-shadow-runtime'
import { GatewayShadowStore } from './gateway-shadow-store'

const fixture = vi.hoisted(() => ({
  profile: '',
  stopped: false,
  account: 'owner-account',
  membership: 'active',
  nativeHost: vi.fn(),
  readOrchestration: vi.fn(() => [])
}))
vi.mock('../../knotport-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => fixture.profile
}))
vi.mock('../../startup/quit/host-shutdown-state', () => ({
  isHostShuttingDown: () => fixture.stopped
}))
vi.mock('./gateway-shadow-paths', () => ({
  prepareGatewayShadowPaths: async () => ({
    profile: fixture.profile,
    userData: fixture.profile,
    path: ':memory:'
  })
}))
vi.mock('./gateway-queue-binding', () => ({
  gatewayAlertAudience: () => fixture.account,
  clearGatewayRoute: () => {},
  refreshGatewayRoute: async () => {}
}))
vi.mock('../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: fixture.nativeHost,
  onStructuredAgentSessionHostChanged: () => () => {}
}))
vi.mock('../../people/chat/chat-service-slot', async (original) => ({
  ...(await original<object>()),
  getActivePeopleService: () => ({ currentAccount: () => fixture.account }),
  getActiveChatService: () => ({
    snapshot: () => ({
      status: 'ready',
      accountId: fixture.account,
      conversationsByPeer: {
        peer: {
          id: 'conversation',
          peerActive: true,
          botMembers: [
            {
              botId: 'bot',
              ownerAccountId: 'owner-account',
              membershipState: fixture.membership
            }
          ]
        }
      }
    })
  })
}))
vi.mock('./gateway-shadow-worker-client', () => ({
  GatewayShadowWorkerClient: class {
    private readonly store = new GatewayShadowStore(':memory:')
    private readonly operations = {
      orchestration: fixture.readOrchestration,
      botItems: readGatewayBotItems,
      reconcile: this.store.reconcile.bind(this.store),
      snapshot: this.store.snapshot.bind(this.store),
      decisionResolution: this.store.decisionResolution.bind(this.store),
      claimCommand: this.store.claimCommand.bind(this.store),
      finishCommand: this.store.finishCommand.bind(this.store),
      tracksSession: () => false,
      runningTasks: () => []
    }

    async call<K extends keyof typeof this.operations>(
      operation: K,
      ...args: Parameters<(typeof this.operations)[K]>
    ) {
      return Reflect.apply(this.operations[operation], null, args)
    }

    close() {
      this.store.close()
    }
  }
}))

const cleanups: (() => void)[] = []
afterEach(() => {
  fixture.stopped = true
  for (const cleanup of cleanups.splice(0).toReversed()) {
    cleanup()
  }
  sharedBotPendingApprovals.clearAll()
  fixture.nativeHost.mockReset()
  fixture.readOrchestration.mockClear()
  fixture.account = 'owner-account'
  fixture.membership = 'active'
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function start(items?: BotItemsStore) {
  if (!items) {
    fixture.profile = mkdtempSync(join(tmpdir(), 'gateway-attention-'))
    cleanups.push(() => rmSync(fixture.profile, { recursive: true, force: true }))
  }
  fixture.stopped = false
  vi.stubEnv('KNOTPORT_GATEWAY_SHADOW', '1')
  vi.stubEnv('KNOTPORT_GATEWAY_ALERTS', '1')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const ownerWatch = new BotItemOwnerWatch()
  const host = {
    bots: { enabled: () => false, list: () => [], assertEnabled: () => {} },
    botItems: {
      ownerWatch,
      store: () => items,
      changed: (...args: Parameters<typeof ownerWatch.notify>) => ownerWatch.notify(...args),
      sendOwedMail: async () => {}
    },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
    chatTabPersonOf: () => 'owner',
    chatTabPeople: () => ['owner'],
    getRuntimeId: () => 'runtime',
    getOrchestrationDb: () => ({ getBotConversationActsFor: () => undefined }),
    getCrewReadModelHost: () => ({
      orchestrationDbChanges: { subscribe: () => () => {} },
      onClientEvent: () => () => {}
    }),
    onNotificationDispatched: () => () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these tests provide the runtime members used by the shadow, item routes and shared-approval command.
  const runtime = host as unknown as KnotportRuntimeService
  await startGatewayShadow(runtime)
  cleanups.push(() => ownerWatch.notify([{ uid: 'shutdown' }]))
  const shadow = getGatewayShadow(runtime)!
  const nextWake = () =>
    new Promise<GatewaySnapshot>((resolve) => {
      const unsubscribe = onGatewayAlertAvailable(runtime, () => {
        unsubscribe()
        void shadow.snapshot().then(resolve)
      })
    })
  const initialized = nextWake()
  await vi.advanceTimersByTimeAsync(150)
  await initialized
  return { runtime, shadow, nextWake }
}

function openDecisions(snapshot: GatewaySnapshot) {
  return snapshot.records.flatMap((record) =>
    record.kind === 'attention' &&
    record.attention.kind === 'decision' &&
    record.attention.status === 'open'
      ? [record]
      : []
  )
}

const approvalPrompt = {
  itemId: 'approve',
  sequence: 1,
  revision: 1,
  observedAt: 1,
  body: {
    kind: 'approval',
    title: 'Run checks',
    detail: 'Use the sample data',
    options: [{ id: 'run', label: 'Run now', recommended: true }],
    resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
  }
} satisfies AgentJournalRenderItem
const questionPrompt = {
  ...approvalPrompt,
  itemId: 'question',
  body: {
    kind: 'question',
    question: 'Choose a date',
    options: [{ id: 'friday', label: 'Friday' }],
    resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
  }
} satisfies AgentJournalRenderItem

it('projects shared approvals for the active member and settles all three kinds through answerDecision', async () => {
  const prompts = [approvalPrompt, questionPrompt]
  const respondToPrompt = vi.fn(async () => ({ ok: true }))
  fixture.nativeHost.mockReturnValue({
    deps: { store: { listHeldSessionIds: () => [], getConversation: () => ({ currentFence: 1 }) } },
    subscribeTurnCompletions: () => () => {},
    currentWork: async () => ({ actionablePrompts: () => prompts }),
    respondToPrompt
  })
  const { runtime, shadow, nextWake } = await start()
  const base = {
    sessionId: 'shared-session',
    conversationId: 'conversation',
    botId: 'bot',
    botName: 'Sample Bot',
    ownerAccountId: fixture.account,
    ownerRequest: true,
    createdAt: 1
  }
  const added = nextWake()
  for (const item of prompts) {
    recordSharedBotPendingApproval({ ...base, promptId: item.itemId, item })
  }
  const resolveRequest = vi.fn()
  sharedBotPendingApprovals.registerLocalApproval(
    { ...base, promptId: 'pre-exec:run', kind: 'non_owner_request', title: 'Approve the request' },
    resolveRequest
  )
  const snapshot = await added
  const decisions = openDecisions(snapshot)
  expect(decisions.map(({ attention }) => attention)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: 'shared-bot-approval:shared-session:approve',
        decisionType: 'approval',
        conversationId: 'conversation',
        botName: 'Sample Bot',
        summary: 'Sample Bot — Run checks — Use the sample data',
        choices: [{ id: 'run', label: 'Run now', recommended: true }],
        target: {
          kind: 'sharedBotApproval',
          sessionId: 'shared-session',
          promptId: 'approve',
          conversationId: 'conversation'
        }
      }),
      expect.objectContaining({ decisionType: 'question', summary: 'Sample Bot — Choose a date' }),
      expect.objectContaining({
        id: 'shared-bot-approval:shared-session:pre-exec:run',
        choices: expect.arrayContaining([{ id: 'approve_and_trust', label: 'Always trust' }])
      })
    ])
  )
  const hidden = nextWake()
  fixture.membership = 'removed'
  sharedBotPendingApprovals.refreshVisibility()
  expect(openDecisions(await hidden)).toEqual([])
  const restored = nextWake()
  fixture.membership = 'active'
  sharedBotPendingApprovals.refreshVisibility()
  const authority = getGatewayCommandAuthority(runtime)!
  const current = await restored
  const pairedOwner = {
    id: fixture.account,
    actor: { accountId: fixture.account, deviceId: 'phone' },
    channel: 'pairedDevice' as const,
    isCurrentOwner: () => true
  }
  const choices = { approve: 'run', question: 'friday', 'pre-exec:run': 'approve_and_trust' }
  for (const decision of openDecisions(current)) {
    const target = decision.attention.kind === 'decision' && decision.attention.target
    if (!target || target.kind !== 'sharedBotApproval') {
      throw new Error('Expected a shared approval')
    }
    const choiceId = Object.entries(choices).find(([id]) => id === target.promptId)?.[1]
    expect(choiceId).toBeDefined()
    const receipt = await authority.submit(
      {
        schemaVersion: 1,
        type: 'answerDecision',
        targetGatewayId: current.cursor.sourceGatewayId,
        authorityEpoch: current.authorityEpoch,
        clientOperationKey: randomUUID(),
        expiresAt: Date.now() + 60_000,
        attentionId: decision.attention.id,
        expectedRevision: decision.revision,
        answer:
          target.promptId === 'question'
            ? { kind: 'questions', answers: [{ questionId: 'q1', values: ['friday'] }] }
            : { kind: 'choice', choiceId: choiceId! }
      },
      pairedOwner
    )
    expect(receipt.status).toBe('applied')
  }
  expect(respondToPrompt).toHaveBeenCalledTimes(2)
  expect(respondToPrompt).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      kind: 'question',
      answers: [{ questionId: 'q1', optionIds: ['friday'] }]
    })
  )
  expect(resolveRequest).toHaveBeenCalledExactlyOnceWith({ decision: 'approve_and_trust' })
  expect(sharedBotPendingApprovals.list()).toEqual([])
  expect(openDecisions(await shadow.snapshot())).toEqual([])
})

it('offers a discussion turn on the phone only when its whole text fits, and never sends a typed reason', async () => {
  fixture.nativeHost.mockReturnValue({
    deps: { store: { listHeldSessionIds: () => [], getConversation: () => ({ currentFence: 1 }) } },
    subscribeTurnCompletions: () => () => {},
    currentWork: async () => ({ actionablePrompts: () => [] }),
    respondToPrompt: vi.fn()
  })
  const { runtime, nextWake } = await start()
  const resolvers = { short: vi.fn(), long: vi.fn(), blocked: vi.fn() }
  const texts = {
    short: 'We can keep the event.',
    long: 'Budget detail. '.repeat(40),
    blocked: 'x'
  }
  const added = nextWake()
  for (const id of ['short', 'long', 'blocked'] as const) {
    sharedBotPendingApprovals.registerLocalApproval(
      {
        sessionId: 'shared-session',
        promptId: id,
        conversationId: 'conversation',
        botId: 'bot',
        botName: 'Sample Bot',
        ownerAccountId: fixture.account,
        ownerRequest: true,
        runId: 'run',
        createdAt: 1,
        kind: 'discussion_disclosure',
        title: 'Share this?',
        requestText: texts[id],
        disclosure: {
          sources: [],
          usesOwnerAnswer: false,
          contains: [],
          blocked: id === 'blocked'
        }
      },
      resolvers[id]
    )
  }
  const snapshot = await added
  const decisionOf = (promptId: string) =>
    openDecisions(snapshot).find(({ attention }) => attention.id.endsWith(`:${promptId}`))!
  const choiceIds = (promptId: string) => {
    const { attention } = decisionOf(promptId)
    return attention.kind === 'decision' && attention.choices?.map(({ id }) => id)
  }
  expect(choiceIds('short')).toEqual(['approve', 'deny'])
  expect(choiceIds('long')).toEqual(['deny'])
  expect(choiceIds('blocked')).toEqual(['deny'])

  const authority = getGatewayCommandAuthority(runtime)!
  const answer = (promptId: string, choiceId: string) =>
    authority.submit(
      {
        schemaVersion: 1,
        type: 'answerDecision',
        targetGatewayId: snapshot.cursor.sourceGatewayId,
        authorityEpoch: snapshot.authorityEpoch,
        clientOperationKey: randomUUID(),
        expiresAt: Date.now() + 60_000,
        attentionId: decisionOf(promptId).attention.id,
        expectedRevision: decisionOf(promptId).revision,
        answer: { kind: 'choice', choiceId, reason: 'not for them' }
      },
      {
        id: fixture.account,
        actor: { accountId: fixture.account, deviceId: 'phone' },
        channel: 'pairedDevice',
        isCurrentOwner: () => true
      }
    )
  expect((await answer('long', 'approve')).status).toBe('refused')
  expect((await answer('blocked', 'approve')).status).toBe('refused')
  expect((await answer('short', 'approve')).status).toBe('applied')
  expect(resolvers.short).toHaveBeenCalledExactlyOnceWith({ decision: 'approve' })
  expect(resolvers.long).not.toHaveBeenCalled()
  expect(resolvers.blocked).not.toHaveBeenCalled()
})

it('omits empty choices on multi-question shared approvals and refuses partial single-question answers', async () => {
  const multiQuestion: AgentJournalRenderItem = {
    itemId: 'multi-q',
    sequence: 2,
    revision: 1,
    observedAt: 2,
    body: {
      kind: 'question',
      question: 'Release setup',
      options: [],
      questions: [
        {
          id: 'q-region',
          question: 'Which region?',
          multiSelect: false,
          options: [{ id: 'us', label: 'US' }]
        },
        {
          id: 'q-window',
          question: 'Which window?',
          multiSelect: false,
          options: [{ id: 'now', label: 'Now' }]
        }
      ],
      resolution: { state: 'pending', selectedOptionId: null, resolvedBy: null, resolvedAt: null }
    }
  }
  const respondToPrompt = vi.fn(async () => ({ ok: true }))
  fixture.nativeHost.mockReturnValue({
    deps: { store: { listHeldSessionIds: () => [], getConversation: () => ({ currentFence: 1 }) } },
    subscribeTurnCompletions: () => () => {},
    currentWork: async () => ({ actionablePrompts: () => [multiQuestion] }),
    respondToPrompt
  })
  const { runtime, shadow, nextWake } = await start()
  const added = nextWake()
  recordSharedBotPendingApproval({
    sessionId: 'shared-multi',
    conversationId: 'conversation',
    botId: 'bot',
    botName: 'Sample Bot',
    ownerAccountId: fixture.account,
    ownerRequest: true,
    createdAt: 2,
    promptId: multiQuestion.itemId,
    item: multiQuestion
  })
  const current = await added
  const [decision] = openDecisions(current)
  expect(decision?.attention).not.toHaveProperty('choices')
  expect(decision?.attention).toMatchObject({
    decisionType: 'question',
    questions: [
      expect.objectContaining({ id: 'q-region' }),
      expect.objectContaining({ id: 'q-window' })
    ]
  })
  const authority = getGatewayCommandAuthority(runtime)!
  const pairedOwner = {
    id: fixture.account,
    actor: { accountId: fixture.account, deviceId: 'phone' },
    channel: 'pairedDevice' as const,
    isCurrentOwner: () => true
  }
  const refused = await authority.submit(
    {
      schemaVersion: 1,
      type: 'answerDecision',
      targetGatewayId: current.cursor.sourceGatewayId,
      authorityEpoch: current.authorityEpoch,
      clientOperationKey: randomUUID(),
      expiresAt: Date.now() + 60_000,
      attentionId: decision!.attention.id,
      expectedRevision: decision!.revision,
      answer: { kind: 'choice', choiceId: 'us' }
    },
    pairedOwner
  )
  expect(refused.status).toBe('refused')
  expect(respondToPrompt).not.toHaveBeenCalled()

  const applied = await authority.submit(
    {
      schemaVersion: 1,
      type: 'answerDecision',
      targetGatewayId: current.cursor.sourceGatewayId,
      authorityEpoch: current.authorityEpoch,
      clientOperationKey: randomUUID(),
      expiresAt: Date.now() + 60_000,
      attentionId: decision!.attention.id,
      expectedRevision: decision!.revision,
      answer: {
        kind: 'questions',
        answers: [
          { questionId: 'q-region', values: ['us'] },
          { questionId: 'q-window', values: ['now'] }
        ]
      }
    },
    pairedOwner
  )
  expect(applied.status).toBe('applied')
  expect(respondToPrompt).toHaveBeenCalledOnce()
  expect(openDecisions(await shadow.snapshot())).toEqual([])
})

it.each(['reply', 'status'] as const)(
  'clears Needs you immediately after the desktop owner %s commits',
  async (action) => {
    fixture.profile = mkdtempSync(join(tmpdir(), 'gateway-owner-item-'))
    const items = BotItemsStore.open(botItemsStoreFile(fixture.profile))
    cleanups.push(
      () => rmSync(fixture.profile, { recursive: true, force: true }),
      () => items.dispose()
    )
    const agent = { kind: 'bot', botId: 'bot', chatId: 'chat' } as const
    const { uid } = items.add(
      {
        ownerBotId: 'bot',
        chatId: 'chat',
        source: { kind: 'home', title: null },
        status: 'working',
        title: 'Review the draft',
        links: []
      },
      agent
    )
    items.set(
      uid,
      {
        status: 'needs_you',
        ask: { questions: [{ prompt: 'Is Friday good?', options: [] }] }
      },
      agent
    )
    const { runtime, shadow, nextWake } = await start(items)
    expect(openDecisions(await shadow.snapshot())).toHaveLength(1)
    const readAfterWrite = nextWake()
    const context = { runtime, caller: DESKTOP_RPC_CALLER }
    if (action === 'reply') {
      await BOT_ITEM_OWNER_COMMENT_METHOD.handler({ botId: 'bot', item: uid, text: 'Yes' }, context)
    } else {
      const status = BOT_ITEMS_OWNER_METHODS.find(
        (method) => method.name === 'bots.items.owner.status'
      )!
      await status.handler({ botId: 'bot', items: [uid], status: 'done' }, context)
    }
    expect(openDecisions(await readAfterWrite)).toEqual([])
    expect(fixture.readOrchestration).toHaveBeenCalledTimes(1)
  }
)

it('dismisses a bot item from the phone without mail, and finds the landed dismissal again', async () => {
  fixture.profile = mkdtempSync(join(tmpdir(), 'gateway-dismiss-item-'))
  const items = BotItemsStore.open(botItemsStoreFile(fixture.profile))
  cleanups.push(
    () => rmSync(fixture.profile, { recursive: true, force: true }),
    () => items.dispose()
  )
  const agent = { kind: 'bot', botId: 'bot', chatId: 'chat' } as const
  const add = (title: string) =>
    items.add(
      {
        ownerBotId: 'bot',
        chatId: 'chat',
        source: { kind: 'home', title: null },
        status: 'working',
        title,
        links: []
      },
      agent
    ).uid
  const [asked, delivered] = [add('Plan the trip'), add('Draft the letter')]
  const questions = ['Which city?', 'Which day?'].map((prompt) => ({ prompt, options: [] }))
  items.set(asked, { status: 'needs_you', ask: { questions } }, agent)
  items.set(
    delivered,
    { status: 'needs_you', ask: botItemDeliveryAsk('The letter is ready.'), revision: {} },
    agent
  )
  const { runtime, shadow } = await start(items)
  const sendOwedMail = vi.spyOn(runtime.botItems, 'sendOwedMail')
  const authority = getGatewayCommandAuthority(runtime)!
  const owner = {
    id: fixture.account,
    actor: { accountId: fixture.account, deviceId: 'phone' },
    channel: 'pairedDevice' as const,
    isCurrentOwner: () => true
  }
  const current = await shadow.snapshot()
  const open = openDecisions(current)
  expect(open).toHaveLength(3)
  const commandFor = (uid: string) => {
    const decision = open.find(({ attention }) => attention.id.includes(uid))!
    return {
      schemaVersion: 1 as const,
      type: 'dismissDecision' as const,
      targetGatewayId: current.cursor.sourceGatewayId,
      authorityEpoch: current.authorityEpoch,
      clientOperationKey: randomUUID(),
      expiresAt: Date.now() + 60_000,
      attentionId: decision.attention.id,
      expectedRevision: decision.revision
    }
  }
  const command = commandFor(asked)
  const receipt = await authority.submit(command, owner)
  expect(receipt).toMatchObject({ status: 'applied', resourceId: command.attentionId })
  // Its other line went with it.
  await vi.waitFor(async () =>
    expect(openDecisions(await shadow.snapshot()).map(({ attention }) => attention.id)).toEqual([
      expect.stringContaining(delivered)
    ])
  )
  expect(await authority.submit(commandFor(asked), owner)).toMatchObject({ status: 'conflict' })
  const delivery = commandFor(delivered)
  expect(
    await recoverGatewayCommand(runtime, delivery, { ...receipt, status: 'outcomeUnknown' }, 'op')
  ).toBeUndefined()
  expect(await authority.submit(delivery, owner)).toMatchObject({ status: 'applied' })
  expect(
    await recoverGatewayCommand(runtime, delivery, { ...receipt, status: 'outcomeUnknown' }, 'op')
  ).toMatchObject({ receipt: { status: 'applied', resourceId: delivery.attentionId } })
  expect([asked, delivered].map((uid) => items.get(uid)!.status)).toEqual(['working', 'done'])
  expect(sendOwedMail).not.toHaveBeenCalled()
  expect(items.owedMail(0).mails).toEqual([])
})

it('clears a structured prompt on the host state notification without waiting for a turn to end', async () => {
  const prompts = [approvalPrompt]
  const subscribeTurnCompletions = vi.fn((_subscriber: { onState: () => void }) => () => {})
  fixture.nativeHost.mockReturnValue({
    deps: {
      store: {
        listHeldSessionIds: () => ['owner-chat'],
        listConversations: () => [],
        getRecord: () => ({ location: { executionHostId: LOCAL_EXECUTION_HOST_ID } })
      }
    },
    subscribeTurnCompletions,
    currentWork: async () => ({
      hasActionablePrompt: () => prompts.length > 0,
      actionablePrompts: () => prompts
    })
  })
  const { shadow, nextWake } = await start()
  expect(openDecisions(await shadow.snapshot())).toHaveLength(1)
  const readAfterSettling = nextWake()
  prompts.pop()
  subscribeTurnCompletions.mock.calls[0]![0].onState()
  expect(openDecisions(await readAfterSettling)).toEqual([])
  expect(fixture.readOrchestration).toHaveBeenCalledTimes(1)
})
