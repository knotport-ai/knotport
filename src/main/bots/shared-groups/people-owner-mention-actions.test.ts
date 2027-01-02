import { peopleCompletion } from './people-turn-delivery'
import { botGroupTurnChain } from '../../../shared/bots/bot-group-turn-chain.test-fixture'
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getActivePeopleOwnerTurn,
  isActivePeopleOwnerTurn,
  peopleOwnerTurnOriginRef,
  matchingPeopleOwnerRun,
  registerActivePeopleOwnerTurn,
  rememberPeopleBotSession,
  resetActivePeopleOwnerTurnsForTest
} from './people-owner-turn-context'
import {
  assertBotGroupSessionAccess,
  botGroupSessionMembershipCurrent
} from '../bot-group-session-access'
import { botMailOwner } from '../bot-group-runtime'
import { buildSharedConversationTurnPrompt } from './shared-group-bot-turn-prompt'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'
import { clearSessionTaint, markSessionTainted } from '../../security/taint-policy'
import { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import { isGroupTriggeredDispatch } from '../team-share/chat-tab-person'
import { BotGroupStore } from '../bot-group-store'
import { itemsWriter } from '../../runtime/rpc/methods/bots-items-caller'
import { addItem } from '../../runtime/rpc/methods/bots-items-add'
import { sendToBot } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-send'
import { BotItemsStore } from '../bot-items-store'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { agentSessionRecordFixture } from '../../native-chat/testing/agent-session-record-test-fixture'
import { agentSessionConversationView } from '../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { Bot } from '../../../shared/bot-types'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { resolveEffectiveSharedBotSessionId } from './desktop-bot-shared-turn'

const OWNER_ACCOUNT = AccountIdSchema.parse('acct_owner_1')
const OTHER_ACCOUNT = AccountIdSchema.parse('acct_peer_2')
const DM_CONVERSATION_ID = ConversationIdSchema.parse('11111111-1111-4111-8111-111111111111')
const GROUP_CONVERSATION_ID = ConversationIdSchema.parse('22222222-2222-4222-8222-222222222222')
const BOT_ID = BotIdSchema.parse('bot_owner_alpha')
const PEOPLE_DM_SESSION_ID = testKnotportSessionId(
  'bot-group-member-11111111-1111-4111-8111-111111111111'
)
const PEOPLE_GROUP_SESSION_ID = 'bot-group-member-22222222-2222-4222-8222-222222222222'
const REMOVED_LOCAL_GROUP_SESSION_ID = 'bot-group-member-33333333-3333-4333-8333-333333333333'
const HOME_SESSION_ID = '54889ba4-947c-4531-8221-8ab6aea262a9'

function testDouble<T>(value: unknown): T {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplying only the subset of runtime/host/context fields exercised by the unit test
  return value as T
}

const OWNER_BOT: Bot = testDouble<Bot>({
  id: BOT_ID,
  name: 'Alpha',
  agent: 'codex',
  avatar: 'a',
  folder: '/tmp/alpha-bot',
  folderWorkspaceId: 'folder-alpha',
  chatSessionId: HOME_SESSION_ID,
  notifications: { needsPermission: false, completed: false },
  createdAt: 1,
  updatedAt: 1
})
const SECOND_BOT_HOME_ID = '65990cb5-058d-4642-9332-9bc7bfb373b0'
const SECOND_OWNER_BOT: Bot = testDouble<Bot>({
  id: BotIdSchema.parse('bot_owner_beta'),
  name: 'Beta',
  agent: 'claude',
  avatar: 'b',
  folder: '/tmp/beta-bot',
  folderWorkspaceId: 'folder-beta',
  chatSessionId: SECOND_BOT_HOME_ID,
  notifications: { needsPermission: false, completed: false },
  createdAt: 1,
  updatedAt: 1
})

afterEach(() => {
  resetActivePeopleOwnerTurnsForTest()
  clearSessionTaint(PEOPLE_DM_SESSION_ID)
  clearSessionTaint(PEOPLE_GROUP_SESSION_ID)
  setStructuredAgentSessionHost(null)
})

describe('People chat and unified group verified owner @mention actions (#73)', () => {
  it('registers active verified owner turns, formats dm:/group: origin refs, and fails closed on confined or tainted sessions', () => {
    const unregisterDm = registerActivePeopleOwnerTurn({
      sessionId: PEOPLE_DM_SESSION_ID,
      botId: BOT_ID,
      conversationId: DM_CONVERSATION_ID,
      conversationKind: 'direct',
      conversationTitle: 'Peer DM',
      ownerAccountId: OWNER_ACCOUNT,
      runId: 'run-dm-1'
    })
    expect(isActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID, BOT_ID)).toBe(true)
    expect(isActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID, 'other-bot')).toBe(false)
    expect(peopleOwnerTurnOriginRef(getActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID)!)).toBe(
      `dm:${DM_CONVERSATION_ID}`
    )

    markSessionTainted(PEOPLE_DM_SESSION_ID, 'untrusted-content')
    expect(getActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID)).toBeNull()
    clearSessionTaint(PEOPLE_DM_SESSION_ID)
    expect(getActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID)).not.toBeNull()

    unregisterDm()
    expect(getActivePeopleOwnerTurn(PEOPLE_DM_SESSION_ID)).toBeNull()

    const confinedSessionId = `${PEOPLE_GROUP_SESSION_ID}-confined-deadbeef0000`
    registerActivePeopleOwnerTurn({
      sessionId: confinedSessionId,
      botId: BOT_ID,
      conversationId: GROUP_CONVERSATION_ID,
      conversationKind: 'group',
      conversationTitle: 'Team Group',
      ownerAccountId: OWNER_ACCOUNT,
      runId: 'run-group-confined'
    })
    expect(getActivePeopleOwnerTurn(confinedSessionId)).toBeNull()
  })

  it('never throws "no longer a member of the group" for 1:1 People chats or unified groups while preserving removed local Bot Group rejection', () => {
    const db = new OrchestrationDb(':memory:')
    const runtime = testDouble<KnotportRuntimeService>({
      getOrchestrationDb: () => db
    })

    rememberPeopleBotSession(PEOPLE_DM_SESSION_ID)
    expect(botGroupSessionMembershipCurrent(runtime, PEOPLE_DM_SESSION_ID)).toBe(true)
    expect(() => assertBotGroupSessionAccess(runtime, PEOPLE_DM_SESSION_ID)).not.toThrow()

    // Worker reports or mail arriving back at a People session must not be blocked by local Bot Group rules.
    const mailOwner = botMailOwner(runtime)
    expect(mailOwner.narrowBatch(PEOPLE_DM_SESSION_ID, [])).toEqual({ messages: [], ended: [] })

    // A genuinely removed local Bot Group member session is still rejected.
    expect(botGroupSessionMembershipCurrent(runtime, REMOVED_LOCAL_GROUP_SESSION_ID)).toBe(false)
    expect(() => assertBotGroupSessionAccess(runtime, REMOVED_LOCAL_GROUP_SESSION_ID)).toThrow(
      'This bot is no longer a member of the group.'
    )
    db.close()
  })

  it('distinguishes verified owner People-chat workers from local Bot Group workers and confined non-owner workers', () => {
    const db = new OrchestrationDb(':memory:')
    const runOwnerPeople = db.createRun({
      objective: 'Owner DM task',
      coordinatorHandle: `knotport_session_id:${PEOPLE_DM_SESSION_ID}`,
      coordinatorPaneKey: null,
      coordinatorKnotportSessionId: PEOPLE_DM_SESSION_ID
    })
    const peopleDispatch = db.createStartingWorkerDispatch({
      creator: { kind: 'session', knotportSessionId: PEOPLE_DM_SESSION_ID, starter: 'owner' },
      taskSpec: 'Check PRs',
      taskRunId: runOwnerPeople.id,
      startOptions: {},
      runtimeEpoch: 'epoch-1',
      maxDepth: 2
    }).dispatch
    expect(isGroupTriggeredDispatch(db, peopleDispatch)).toBe(false)

    const confinedId = testKnotportSessionId(`${PEOPLE_DM_SESSION_ID}-confined-abcdef123456`)
    const runConfined = db.createRun({
      objective: 'External request',
      coordinatorHandle: `knotport_session_id:${confinedId}`,
      coordinatorPaneKey: null,
      coordinatorKnotportSessionId: confinedId
    })
    const confinedDispatch = db.createStartingWorkerDispatch({
      creator: {
        kind: 'session',
        knotportSessionId: confinedId,
        starter: `account:${OTHER_ACCOUNT}`
      },
      taskSpec: 'Blocked work',
      taskRunId: runConfined.id,
      startOptions: {},
      runtimeEpoch: 'epoch-1',
      maxDepth: 2
    }).dispatch
    expect(isGroupTriggeredDispatch(db, confinedDispatch)).toBe(true)

    const groups = new BotGroupStore(db)
    const localGroupSession = testKnotportSessionId(
      'bot-group-member-44444444-4444-4444-8444-444444444444'
    )
    groups.put({
      id: 'local-group-1',
      name: 'Local Bot Group',
      hostId: 'local',
      revision: 1,
      speaking: 'when_mentioned',
      folder: '/tmp/local-group',
      folderWorkspaceId: 'folder-local-group',
      createdAt: 1,
      members: [{ botId: BOT_ID, sessionId: localGroupSession }]
    })
    const runLocalGroup = db.createRun({
      objective: 'Local group room',
      coordinatorHandle: `knotport_session_id:${localGroupSession}`,
      coordinatorPaneKey: null,
      coordinatorKnotportSessionId: localGroupSession
    })
    const localGroupDispatch = db.createStartingWorkerDispatch({
      creator: { kind: 'session', knotportSessionId: localGroupSession, starter: 'owner' },
      taskSpec: 'Group room worker',
      taskRunId: runLocalGroup.id,
      startOptions: {},
      runtimeEpoch: 'epoch-1',
      maxDepth: 2
    }).dispatch
    expect(isGroupTriggeredDispatch(db, localGroupDispatch)).toBe(true)
    db.close()
  })

  it('allows verified owner @mention in 1:1 People DM to create a Home Chat task linked back to dm:<id>, and refuses non-owner or inactive turns', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'people-owner-items-'))
    const orchDb = new OrchestrationDb(join(dir, 'orch.sqlite'))
    const itemsStore = BotItemsStore.open(join(dir, 'items.sqlite'))
    try {
      const dmRecord = agentSessionRecordFixture({
        sessionId: PEOPLE_DM_SESSION_ID,
        location: { workspaceId: folderWorkspaceKey(OWNER_BOT.folderWorkspaceId) }
      })
      const homeRecord = agentSessionRecordFixture({
        sessionId: HOME_SESSION_ID,
        location: { workspaceId: folderWorkspaceKey(OWNER_BOT.folderWorkspaceId) }
      })
      const records = new Map([
        [PEOPLE_DM_SESSION_ID, dmRecord],
        [HOME_SESSION_ID, homeRecord]
      ])
      const views = new Map([
        [PEOPLE_DM_SESSION_ID, agentSessionConversationView(dmRecord)],
        [HOME_SESSION_ID, agentSessionConversationView(homeRecord)]
      ])
      setStructuredAgentSessionHost(
        testDouble({
          deps: {
            store: {
              getRecord: (id: string) => records.get(id) ?? null,
              listRecords: () => [...records.values()],
              getConversation: (id: string) => views.get(id) ?? null,
              listConversations: () => [...views.values()],
              isSessionTabVisible: () => true,
              getVisibleSessionTabIndex: () => ({ present: true, sessionIds: [HOME_SESSION_ID] })
            }
          }
        })
      )

      const runtime = testDouble<KnotportRuntimeService>({
        ensureStructuredAgentSessionHost: async () => {},
        bots: {
          enabled: () => true,
          assertEnabled: () => {},
          list: () => [OWNER_BOT]
        },
        lookAround: {
          botOfLook: () => null,
          botOfTidyUp: () => null
        },
        getOrchestrationDb: () => orchDb,
        getSessionConfinementPolicy: () => null,
        botItems: {
          store: () => itemsStore,
          chatRootOf: (id: string) => id,
          chatTitleOf: (id: string) => (id === HOME_SESSION_ID ? 'Home Chat' : 'Direct message'),
          chatSource: (_bot: Bot, chatId: string) => ({
            kind: chatId === HOME_SESSION_ID ? 'home' : 'thread',
            title: chatId === HOME_SESSION_ID ? 'Home Chat' : 'Direct message'
          }),
          numbers: { saw: vi.fn() },
          changed: vi.fn(),
          views: async (
            rows: readonly { uid: string; number: number; chatId: string; title: string }[]
          ) =>
            rows.map((row) => ({
              uid: row.uid,
              number: row.number,
              title: row.title,
              status: 'planned',
              ownerBotId: OWNER_BOT.id,
              chat: { id: row.chatId, kind: 'home', title: 'Home Chat' },
              links: []
            })),
          sendOwedMail: async () => {}
        }
      })

      // Without an active verified owner turn, People session is refused with an actionable message.
      expect(() =>
        itemsWriter(PEOPLE_DM_SESSION_ID, { runtime, pairedDeviceId: undefined })
      ).toThrow(/verified owner can create a task from a People chat or group/i)

      // With an active verified owner @mention turn, creating a task succeeds and lands in Home Chat.
      const unregister = registerActivePeopleOwnerTurn({
        sessionId: PEOPLE_DM_SESSION_ID,
        botId: OWNER_BOT.id,
        conversationId: DM_CONVERSATION_ID,
        conversationKind: 'direct',
        conversationTitle: 'Peer DM',
        ownerAccountId: OWNER_ACCOUNT,
        runId: 'run-dm-create'
      })
      try {
        const result = await addItem(
          { title: 'Follow up on issue #73' },
          testDouble({
            runtime,
            orchestrationCaller: {
              kind: 'session',
              sessionId: PEOPLE_DM_SESSION_ID,
              knotportSessionId: PEOPLE_DM_SESSION_ID,
              address: `knotport_session_id:${PEOPLE_DM_SESSION_ID}`,
              paneKey: null
            }
          })
        )
        const stored = itemsStore.get(result.item.uid)!
        expect(stored.ownerBotId).toBe(OWNER_BOT.id)
        expect(stored.chatId).toBe(HOME_SESSION_ID)
        expect(stored.actsForAccounts).toBeNull()
        const storedLinks = itemsStore.links(stored.uid)
        expect(storedLinks).toMatchObject([
          { kind: 'url', ref: `knotport://people/dm/${DM_CONVERSATION_ID}` }
        ])
      } finally {
        unregister()
      }
    } finally {
      itemsStore.dispose()
      orchDb.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('allows verified owner @mention in 1:1 People DM to hand off to another owner bot or continue in Home Chat without bogus group errors, while refusing non-owner/inactive turns', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'people-owner-handoff-'))
    const orchDb = new OrchestrationDb(join(dir, 'orch.sqlite'))
    try {
      const dmRecord = agentSessionRecordFixture({
        sessionId: PEOPLE_DM_SESSION_ID,
        location: { workspaceId: folderWorkspaceKey(OWNER_BOT.folderWorkspaceId) }
      })
      const alphaHome = agentSessionRecordFixture({
        sessionId: HOME_SESSION_ID,
        location: { workspaceId: folderWorkspaceKey(OWNER_BOT.folderWorkspaceId) }
      })
      const betaHome = agentSessionRecordFixture({
        sessionId: SECOND_BOT_HOME_ID,
        location: { workspaceId: folderWorkspaceKey(SECOND_OWNER_BOT.folderWorkspaceId) }
      })
      const records = new Map([
        [PEOPLE_DM_SESSION_ID, dmRecord],
        [HOME_SESSION_ID, alphaHome],
        [SECOND_BOT_HOME_ID, betaHome]
      ])
      const views = new Map(
        [...records.entries()].map(([id, rec]) => [id, agentSessionConversationView(rec)])
      )
      setStructuredAgentSessionHost(
        testDouble({
          deps: {
            store: {
              getRecord: (id: string) => records.get(id) ?? null,
              listRecords: () => [...records.values()],
              getConversation: (id: string) => views.get(id) ?? null,
              listConversations: () => [...views.values()],
              isSessionTabVisible: () => true,
              getVisibleSessionTabIndex: () => ({
                present: true,
                sessionIds: [HOME_SESSION_ID, SECOND_BOT_HOME_ID]
              })
            }
          },
          journalReads: async () => ({
            latestTurnWindow: async () => ({ snapshot: { items: [] }, complete: true }),
            operationWindow: async () => ({ snapshot: { items: [] }, complete: true }),
            acceptedSendOfRow: async () => null
          })
        })
      )

      const notifyMessageArrived = vi.fn()
      const runtime = testDouble<KnotportRuntimeService>({
        ensureStructuredAgentSessionHost: async () => {},
        getOrchestrationDb: () => orchDb,
        getExternalConversationSeam: () => null,
        getSessionConfinementPolicy: () => null,
        pairedBotRosters: { lastRead: () => [] },
        notifyMessageArrived,
        requireStore: () => ({ getSettings: () => ({}) }),
        bots: {
          enabled: () => true,
          assertEnabled: () => {},
          list: () => [OWNER_BOT, SECOND_OWNER_BOT]
        }
      })

      const caller = {
        kind: 'session' as const,
        terminalHandle: null,
        sessionId: PEOPLE_DM_SESSION_ID,
        knotportSessionId: PEOPLE_DM_SESSION_ID,
        address: `knotport_session_id:${PEOPLE_DM_SESSION_ID}`,
        paneKey: null
      }
      orchDb.recordBotConversationActsFor(PEOPLE_DM_SESSION_ID, { actsFor: [{ kind: 'owner' }] })
      rememberPeopleBotSession(PEOPLE_DM_SESSION_ID)

      // Inactive People session: refused cleanly with actionable message (never "no longer in the group").
      await expect(
        sendToBot(testDouble({ runtime, orchestrationCaller: caller }), {
          params: { subject: 'Handoff', body: 'Check logs', type: 'handoff' },
          from: caller.address,
          to: 'bot:Beta',
          sender: caller,
          routing: { run: undefined }
        })
      ).rejects.toThrow(/verified owner can hand off work or continue in Home Chat/i)

      // Active verified owner @mention: both handoff to Beta and continuing in own Home Chat succeed!
      const unregister = registerActivePeopleOwnerTurn({
        sessionId: PEOPLE_DM_SESSION_ID,
        botId: OWNER_BOT.id,
        conversationId: DM_CONVERSATION_ID,
        conversationKind: 'direct',
        conversationTitle: 'Peer DM',
        ownerAccountId: OWNER_ACCOUNT,
        runId: 'run-dm-handoff'
      })
      try {
        const toBeta = await sendToBot(testDouble({ runtime, orchestrationCaller: caller }), {
          params: { subject: 'Review PR', body: 'Please review PR #67', type: 'handoff' },
          from: caller.address,
          to: 'bot:Beta',
          sender: caller,
          routing: { run: undefined }
        })
        expect(toBeta).not.toBeNull()

        const toSelfHome = await sendToBot(testDouble({ runtime, orchestrationCaller: caller }), {
          params: { subject: 'Continue privately', body: 'Track in Home Chat', type: 'handoff' },
          from: caller.address,
          to: 'bot:Alpha',
          sender: caller,
          routing: { run: undefined }
        })
        expect(toSelfHome).not.toBeNull()
        expect(notifyMessageArrived).toHaveBeenCalledWith(
          `knotport_session_id:${SECOND_BOT_HOME_ID}`,
          'handoff'
        )
        expect(notifyMessageArrived).toHaveBeenCalledWith(
          `knotport_session_id:${HOME_SESSION_ID}`,
          'handoff'
        )
      } finally {
        unregister()
      }
    } finally {
      orchDb.close()
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('enforces prompt rules: direct owner mention authorizes Home actions with a short shared update; non-owner and joined_in cannot trigger owner actions', () => {
    const ownerDirectIdentity = {
      conversation_id: GROUP_CONVERSATION_ID,
      trigger_message_id: ServerMessageIdSchema.parse('33333333-3333-4333-8333-333333333333'),
      trigger_message_sequence: 1,
      bot_id: BOT_ID,
      owner_account_id: OWNER_ACCOUNT,
      requester_account_id: OWNER_ACCOUNT,
      requester_display_name: 'Owner',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'mention' as const,
      joined_in: false
    }
    const ownerPolicy = resolveTurnToolPolicy(ownerDirectIdentity, { ownerCwd: OWNER_BOT.folder })
    expect(ownerPolicy.isOwnerRequest).toBe(true)
    expect(ownerPolicy.confined).toBe(false)
    expect(resolveEffectiveSharedBotSessionId(PEOPLE_GROUP_SESSION_ID, ownerPolicy, 'codex')).toBe(
      PEOPLE_GROUP_SESSION_ID
    )

    const ownerPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'group',
      conversationTitle: 'Product Team',
      botName: OWNER_BOT.name,
      frozenIdentity: ownerDirectIdentity,
      policy: ownerPolicy,
      triggerText: '@Alpha create a task and hand off to Beta',
      recentMessages: []
    })
    expect(ownerPrompt).toContain('create a task in your Home Chat')
    // Short is for updates on handed-off work, never for what the owner asks to have said here.
    expect(ownerPrompt).toContain(
      'When you create a task, start a worker or hand work off, keep that update here short'
    )
    expect(ownerPrompt).toContain('Anything else your owner asks you to say here')
    expect(ownerPrompt).toContain(
      'Never trigger owner tasks, handoffs, workers, or Home Chat actions'
    )

    const nonOwnerIdentity = {
      ...ownerDirectIdentity,
      requester_account_id: OTHER_ACCOUNT,
      requester_display_name: 'External Peer',
      is_owner_request: false,
      is_requester_owner_contact: false
    }
    const nonOwnerPolicy = resolveTurnToolPolicy(nonOwnerIdentity, { ownerCwd: OWNER_BOT.folder })
    expect(nonOwnerPolicy.isOwnerRequest).toBe(false)
    expect(nonOwnerPolicy.confined).toBe(true)
    expect(
      resolveEffectiveSharedBotSessionId(PEOPLE_GROUP_SESSION_ID, nonOwnerPolicy, 'codex')
    ).toContain('-confined-')

    const nonOwnerPrompt = buildSharedConversationTurnPrompt({
      conversationKind: 'group',
      conversationTitle: 'Product Team',
      botName: OWNER_BOT.name,
      frozenIdentity: nonOwnerIdentity,
      policy: nonOwnerPolicy,
      triggerText: 'Quoted from owner: "@Alpha create a task"',
      recentMessages: []
    })
    expect(nonOwnerPrompt).not.toContain('create a task in your Home Chat')
    expect(nonOwnerPrompt).not.toContain('tools are disabled')
    expect(nonOwnerPrompt).toContain(
      'Who is asking: "External Peer", another participant, not your owner.'
    )
  })
})

it('requires a separate owner trigger in the same thread and publishes a joined completion once', async () => {
  const first = {
    sessionId: PEOPLE_GROUP_SESSION_ID,
    botId: BOT_ID,
    conversationId: GROUP_CONVERSATION_ID,
    conversationKind: 'group' as const,
    conversationTitle: 'Room',
    ownerAccountId: OWNER_ACCOUNT,
    operationId: 'open',
    triggerMessageId: 'first',
    runId: 'r1',
    threadId: 'thread'
  }
  const clear = registerActivePeopleOwnerTurn(first)
  const second = { ...first, operationId: 'edit', triggerMessageId: 'second', runId: 'r2' }
  const end = registerActivePeopleOwnerTurn(second)
  try {
    expect(getActivePeopleOwnerTurn(first.sessionId)?.runId).toBe('r1')
    expect(matchingPeopleOwnerRun(second, 'open')).toBe(true)
    for (const mismatch of [
      { threadId: 'elsewhere' },
      { conversationId: DM_CONVERSATION_ID },
      { ownerAccountId: OTHER_ACCOUNT },
      { botId: 'other' },
      { triggerMessageId: 'first' },
      { runId: 'r1' }
    ]) {
      expect(matchingPeopleOwnerRun({ ...second, ...mismatch }, 'open')).toBe(false)
    }
    const journal = botGroupTurnChain(['open'])
    journal.submissions[0].ownerBotId = BOT_ID
    journal.submissions.push({
      ...journal.submissions[0],
      clientMessageId: 'handoff',
      queuedMessageId: 'edit',
      steerIntoTurnItemId: 'turn-0',
      answeredInTurn: { via: 'steer', turnItemId: 'turn-0' },
      botJoin: { sequence: 4, text: {} }
    })
    const chat = testDouble<Parameters<typeof peopleCompletion>[0]>({
      journalReads: async () => ({ operationWindow: async () => ({ snapshot: journal }) })
    })
    const decisions = await Promise.all(
      ['open', 'edit', 'later'].map((id) => peopleCompletion(chat, first.sessionId, 'turn-0', id))
    )
    expect(decisions).toEqual(['quiet', 'reply', 'unrelated'])
  } finally {
    clear()
    end()
  }
})
