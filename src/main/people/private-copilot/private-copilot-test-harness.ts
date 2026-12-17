// Shared real-SQLite test harness for Group/People Private Copilot integration tests.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type ChatSnapshot,
  type ConversationId,
  type GroupConversationView,
  type MessageView
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema, type AccountId } from '../../../shared/conversations/people'
import { botItemsPeopleStoreFile } from '../../bots/bot-items-people-scope'
import { BotItemsStore } from '../../bots/bot-items-store'
import { preparePrivateCopilotDatabase } from './private-copilot-database-init'
import type { PrivateCopilotEvaluator } from './private-copilot-evaluator'
import type { PrivateCopilotLimits } from './private-copilot-guards'
import {
  GroupPrivateCopilotService,
  type PrivateCopilotDelegatePort
} from './private-copilot-service'

export const ACCOUNT_A = AccountIdSchema.parse('acct_owner_alpha')
export const ACCOUNT_B = AccountIdSchema.parse('acct_member_beta')
export const PEER_C = AccountIdSchema.parse('acct_teammate_gamma')
export const SHARED_GROUP_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334401')
export const DIRECT_DM_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334402')
export const BOT_LOCAL_ID = BotIdSchema.parse('bot-local-ops')

export function makeGroupView(args: {
  id?: ConversationId
  members: readonly {
    accountId: AccountId
    displayName: string
    membershipState?: 'active' | 'left' | 'removed'
  }[]
  closedAt?: string | null
  latestSequence?: number
}): GroupConversationView {
  return {
    id: args.id ?? SHARED_GROUP_ID,
    kind: 'group',
    title: 'Launch Readiness',
    groupAvatarAsset: null,
    origin: 'native',
    syncState: 'synced',
    folderWorkspaceId: null,
    speakingMode: 'when_mentioned',
    closedAt: args.closedAt ?? null,
    closedByAccountId: args.closedAt ? ACCOUNT_A : null,
    members: args.members.map((member, index) => ({
      kind: 'person',
      accountId: member.accountId,
      displayName: member.displayName,
      avatarUrl: null,
      role: index === 0 ? 'owner' : 'member',
      membershipState: member.membershipState ?? 'active',
      lastDeliveredSequence: args.latestSequence ?? 5,
      lastReadSequence: args.latestSequence ?? 5,
      joinedAt: '2026-01-01T00:00:00.000Z',
      leftAt:
        member.membershipState && member.membershipState !== 'active'
          ? '2026-01-02T00:00:00.000Z'
          : null
    })),
    botMembers: [],
    latestSequence: args.latestSequence ?? 5,
    deliveredSequence: args.latestSequence ?? 5,
    readSequence: args.latestSequence ?? 5,
    unreadCount: 0,
    needsYouCount: 0,
    lastMessage: null,
    sidebarOrder: 0,
    updatedAt: '2026-01-01T00:05:00.000Z'
  }
}

export function makeChatSnapshot(
  accountId: AccountId | null,
  groups: readonly GroupConversationView[],
  directActive = true
): ChatSnapshot {
  if (!accountId) {
    return { status: 'off' }
  }
  return {
    status: 'ready',
    accountId,
    reachable: true,
    realtimeConnected: true,
    conversationsByPeer: {
      [PEER_C]: {
        id: DIRECT_DM_ID,
        peerAccountId: PEER_C,
        peerActive: directActive,
        latestSequence: 5,
        deliveredSequence: 5,
        readSequence: 5,
        peerDeliveredSequence: 5,
        peerReadSequence: 5,
        readOutboxSequence: 5,
        unreadCount: 0,
        lastMessage: null,
        updatedAt: '2026-01-01T00:05:00.000Z'
      }
    },
    groups: [...groups],
    botSessionIdsByConversation: {},
    activeAgentRunsByConversation: {},
    recentlyEndedAgentRunsByConversation: {},
    revision: 1
  }
}

export function makeIncomingMessage(overrides: {
  conversationId?: ConversationId
  serverId?: string | null
  clientId?: string
  serverSeq?: number | null
  senderId?: AccountId
  senderKind?: 'person' | 'bot' | 'system'
  senderBotId?: string | null
  kind?: MessageView['kind']
  body?: string
  deletedAt?: string
}): MessageView {
  return {
    clientId: ClientMessageIdSchema.parse(
      overrides.clientId ?? '0193a600-0001-7000-8000-000000000101'
    ),
    serverId:
      overrides.serverId === null
        ? null
        : ServerMessageIdSchema.parse(overrides.serverId ?? '0193a600-1001-7000-8000-000000000101'),
    conversationId: overrides.conversationId ?? SHARED_GROUP_ID,
    serverSeq: overrides.serverSeq === undefined ? 6 : overrides.serverSeq,
    senderId: overrides.senderId ?? PEER_C,
    senderKind: overrides.senderKind ?? 'person',
    senderBotId: overrides.senderBotId ? BotIdSchema.parse(overrides.senderBotId) : null,
    kind: overrides.kind ?? 'text',
    body:
      overrides.body ??
      'Can you verify the p95 sync latency numbers and send the release checklist before 4pm?',
    createdAt: '2026-01-01T00:10:00.000Z',
    state: 'delivered',
    failureReason: null,
    ...(overrides.deletedAt ? { deletedAt: overrides.deletedAt } : {})
  }
}

export function createPrivateCopilotHarness(options?: {
  prepareStore?: (accountId: AccountId, path: string) => Promise<void>
  evaluator?: PrivateCopilotEvaluator
  delegatePort?: PrivateCopilotDelegatePort
  limits?: Partial<PrivateCopilotLimits>
  burstDebounceMs?: number
  readOwnerMemory?: () => Promise<string | null>
  now?: () => number
}) {
  const dir = mkdtempSync(join(tmpdir(), 'private-copilot-test-'))
  const sharedItems = BotItemsStore.open(join(dir, 'bot-items.sqlite'))
  const peopleStores = new Map<string, BotItemsStore>()
  const openPeopleStore = (accountId: string, conversationId: string): BotItemsStore => {
    const file = botItemsPeopleStoreFile(dir, { accountId, conversationId })
    let store = peopleStores.get(file)
    if (!store) {
      store = BotItemsStore.open(file)
      peopleStores.set(file, store)
    }
    return store
  }

  let activeAccount: AccountId | null = ACCOUNT_A
  let activeSnapshot = makeChatSnapshot(ACCOUNT_A, [
    makeGroupView({
      members: [
        { accountId: ACCOUNT_A, displayName: 'Alice' },
        { accountId: ACCOUNT_B, displayName: 'Bob' },
        { accountId: PEER_C, displayName: 'Gamma' }
      ]
    })
  ])
  let clockMs = Date.parse('2026-01-01T00:10:00.000Z')
  const localBot = makeTestBot({
    id: BOT_LOCAL_ID,
    name: 'Release Ops',
    agent: 'codex',
    launch: { model: 'gpt-5.6-sol' }
  })
  const evaluatorSpy = vi.fn<PrivateCopilotEvaluator>(
    options?.evaluator ??
      (async (input) => ({
        action: 'suggest',
        title: `Follow up: ${input.senderName}`,
        summary: 'Actionable follow-up detected without @mention.',
        evidence: `${input.senderName}: "${input.message.body.slice(0, 80)}"`,
        suggestedScope: `Review ${input.senderName}'s request privately.`,
        draftReply:
          input.triggerKind === 'owner_commitment'
            ? null
            : `Thanks ${input.senderName}, I will check and follow up.`
      }))
  )
  const delegateSpy = vi.fn(
    options?.delegatePort?.delegate ??
      (async () => ({
        sessionId: 'delegated-subthread-1',
        providerAgent: 'codex' as const,
        providerModel: 'gpt-5.6-sol'
      }))
  )
  const cancelSessionSpy = vi.fn(options?.delegatePort?.cancelSession ?? (async () => undefined))
  const emittedEvents: Parameters<
    NonNullable<ConstructorParameters<typeof GroupPrivateCopilotService>[0]['onChanged']>
  >[0][] = []

  const service = new GroupPrivateCopilotService({
    account: () => activeAccount,
    profilePath: () => dir,
    prepareStore:
      options?.prepareStore ?? ((_account, path) => preparePrivateCopilotDatabase(path)),
    chatSnapshot: () => activeSnapshot,
    listLocalBots: () => [localBot],
    evaluator: evaluatorSpy,
    privateItems: {
      add: async (scope, input, actor) =>
        openPeopleStore(scope.accountId, scope.conversationId).add(input, actor),
      cancel: async (scope, uid, reason, actor) => {
        openPeopleStore(scope.accountId, scope.conversationId).close(
          uid,
          'canceled',
          reason,
          actor,
          [...OWNER_ACTS_FOR],
          clockMs
        )
      }
    },
    delegatePort: {
      delegate: delegateSpy,
      cancelSession: cancelSessionSpy
    },
    resolveContactName: (id) =>
      id === ACCOUNT_A ? 'Alice' : id === ACCOUNT_B ? 'Bob' : id === PEER_C ? 'Gamma' : null,
    readOwnerMemory: options?.readOwnerMemory,
    onChanged: (event) => emittedEvents.push(event),
    limits: options?.limits,
    burstDebounceMs: options?.burstDebounceMs ?? 0,
    now: options?.now ?? (() => clockMs)
  })

  return {
    dir,
    service,
    localBot,
    sharedItems,
    openPeopleStore,
    evaluatorSpy,
    delegateSpy,
    cancelSessionSpy,
    emittedEvents,
    getSnapshot: () => activeSnapshot,
    setSnapshot: (next: ChatSnapshot) => {
      activeSnapshot = next
    },
    setAccount: (next: AccountId | null, nextSnapshot?: ChatSnapshot) => {
      activeAccount = next
      if (nextSnapshot) {
        activeSnapshot = nextSnapshot
      }
      service.accountChanged()
    },
    advanceMs: (deltaMs: number) => {
      clockMs += deltaMs
    },
    cleanup: () => {
      service.close()
      sharedItems.dispose()
      for (const store of peopleStores.values()) {
        store.dispose()
      }
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

export async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 15))
}
