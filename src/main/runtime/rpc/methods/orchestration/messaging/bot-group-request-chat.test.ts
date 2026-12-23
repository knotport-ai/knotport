import { prepareBotSessionGuardrails } from '../../../../../bots/bot-session-confinement-prep'
import type { CallerPrivilegeCeiling } from '../../../../../bots/bot-request-policy'
import { getSessionTaintState, clearSessionTaint } from '../../../../../security/taint-policy'
import * as held from '../../../../../bots/bot-held-chat-request'
import { handOverCoordinatorChatRuns } from '../../../../orchestration/db/runs/run-coordinator-handover'
import { structuredMailOwed } from '../../../../orchestration/mailbox/structured-mail/structured-mail-custody'
import { prepareBotRequestAdmission } from './bot-request-admission'
import { resolveSenderPrivilegeCeiling } from './bot-request-ceiling'
import { readActingSender } from './bot-recipient'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotGroupStore } from '../../../../../bots/bot-group-store'
import { BotItemsStore } from '../../../../../bots/bot-items-store'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import type * as RecipientRouting from './recipient-routing'
import type * as BotGroupRuntime from '../../../../../bots/bot-group-runtime'
import type * as BotsChats from '../../bots-chats'
import {
  caller,
  withChat,
  RANGER_CHAT,
  DOCS_THREAD,
  DOCS_CHAT,
  journals,
  message,
  memoryBotItemsRemote,
  sessionsOf,
  setupBotMail
} from './bot-recipient.test-fixture'
import { commentAsMaker } from '../../bots-items-maker-comment'
import { runningTurnItems } from '../federation/sending-bot-turn.test-fixture'

const RANGER_A1 = 'bot-group-member-ranger-a1'
const RANGER_A2 = 'bot-group-member-ranger-a2'
const DOCS_A1 = 'bot-group-member-docs-a1'

const peerScope = vi.hoisted(() => vi.fn())
vi.mock('../../../../../bots/bot-group-runtime', async (original) => {
  const actual = await original<typeof BotGroupRuntime>()
  return {
    ...actual,
    runtimeBotGroups: () => ({ peerScope, assertPeerScope: () => {}, noteMailed: () => {} })
  }
})
// Every item's chat still takes mail.
vi.mock('../../bots-chats', async (original) => ({
  ...(await original<typeof BotsChats>()),
  botChatTakingMail: async (_runtime: unknown, _bot: unknown, id: string) => ({
    title: null,
    sessionId: id
  })
}))
vi.mock(
  '../../../../../bots/bot-session-tabs',
  async () => (await import('./bot-recipient.test-fixture')).botSessionTabsMock
)
vi.mock(
  '../../../../../bots/bot-chat-session',
  async () => (await import('./bot-recipient.test-fixture')).botChatSessionMock
)
vi.mock(
  '../../../../../bots/bot-chat-mail-hold',
  async () => (await import('./bot-recipient.test-fixture')).botChatMailHoldMock
)
vi.mock(
  '../../../../../bots/bot-chat-status-line',
  async () => (await import('./bot-recipient.test-fixture')).botChatStatusLineMock
)
vi.mock('./recipient-routing', async (original) =>
  (await import('./bot-recipient.test-fixture')).recipientRoutingMock(
    await original<typeof RecipientRouting>()
  )
)

// Ranger is in rooms a1 and a2, Docs in a1; Ranger asks from a1, so a1's members are the targets.
describe("a group member's request names a chat", () => {
  const harness = createOrchestrationRpcHarness()
  const fixtureSessions = { ranger: sessionsOf.ranger!, docs: sessionsOf.docs! }
  let mail: ReturnType<typeof setupBotMail>
  let items: BotItemsStore

  beforeEach(() => {
    mail = setupBotMail(harness)
    new BotGroupStore(mail.db).put({
      id: 'group-a1',
      name: 'Docs room',
      hostId: 'local',
      revision: 1,
      folder: 'room',
      folderWorkspaceId: 'room',
      createdAt: 1,
      speaking: 'join_in',
      members: [
        { botId: 'ranger', sessionId: RANGER_A1 },
        { botId: 'docs', sessionId: DOCS_A1 }
      ]
    })
    journals[RANGER_A1] = [message('owner-room-turn', { typedBy: { by: 'host' } })]
    sessionsOf.ranger = [...fixtureSessions.ranger, RANGER_A1, RANGER_A2]
    sessionsOf.docs = [...fixtureSessions.docs, DOCS_A1]
    peerScope.mockImplementation(async (_source: string, targetBotId: string) => ({
      group: { id: 'group-a1' },
      source: { sessionId: RANGER_A1 },
      target: { sessionId: targetBotId === 'docs' ? DOCS_A1 : RANGER_A1 },
      rootRequestId: 'root-1',
      rootSequence: 1,
      operationId: 'op-1',
      originalHumanInstruction: 'ship it'
    }))
    items = BotItemsStore.open(':memory:')
    vi.spyOn(mail.runtime.botItems, 'store').mockReturnValue(memoryBotItemsRemote(items))
  })
  afterEach(() => {
    Object.assign(sessionsOf, fixtureSessions)
    items.dispose()
    vi.restoreAllMocks()
    harness.cleanup()
  })

  const handoff = (params: Record<string, unknown>) =>
    mail.send(RANGER_A1, { type: 'handoff', body: 'b', ...params })
  const messages = () => mail.db.db.prepare('SELECT to_handle FROM messages').all()

  it('binds run requests through insertion and held consumption after coordinator replacement', async () => {
    const { db, runtime } = mail
    const old = caller(DOCS_CHAT).knotportSessionId
    const next = caller(DOCS_THREAD).knotportSessionId
    const run = db.createRun({
      objective: 'docs',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorKnotportSessionId: old
    })
    const address = `run:${run.id}`
    journals[RANGER_CHAT] = [message('owner', { typedBy: { by: 'host' } })]
    vi.spyOn(runtime, 'isLocalOwnerChat').mockReturnValue(true)
    const sent = await mail.sent(RANGER_CHAT, { to: address, type: 'question', body: 'work' })
    const owed = () =>
      structuredMailOwed({
        db,
        sessionId: old,
        mailboxHandle: address,
        messageIds: [sent.message.id],
        resolve: () => ({ sessionId: old, dispatchId: null }),
        ended: () => false,
        unresolved: () => 'elsewhere'
      })
    expect(owed()).toBe('owed')
    for (const restore of [true, false]) {
      vi.spyOn(held, 'failureHeldChat').mockImplementationOnce(async () => {
        expect(handOverCoordinatorChatRuns(db, old, next)).toBe(true)
        if (restore) {
          expect(handOverCoordinatorChatRuns(db, next, old)).toBe(true)
        }
        return null
      })
      await expect(
        mail.send(RANGER_CHAT, { to: address, type: 'question', body: 'again' })
      ).rejects.toThrow(/changed/)
      expect(owed()).toBe('stale')
    }
    expect(messages()).toHaveLength(1)
  })

  it.each(['ask', 'full-access'] as const)(
    'leaves an owner handoff to the receiving %s chat uncapped',
    async (mode) => {
      journals[RANGER_CHAT] = [message('owner', { typedBy: { by: 'host' } })]
      for (const id of [RANGER_CHAT, DOCS_CHAT]) {
        mail.db.recordBotConversationActsFor(id, { actsFor: [{ kind: 'owner' }] })
      }
      mail.bots[0]!.permissionMode = 'ask'
      mail.bots[1]!.permissionMode = 'full-access'
      mail.modes.set(RANGER_CHAT, 'full-access')
      mail.modes.set(DOCS_CHAT, mode)
      const sent = await mail.sent(RANGER_CHAT, { to: 'bot:Docs', type: 'handoff', body: 'review' })
      expect(JSON.parse(mail.db.getBotRequest(sent.message.id)!.record)).not.toHaveProperty(
        'callerCeiling'
      )
      expect(mail.modes.get(DOCS_CHAT)).toBe(mode)
    }
  )

  it.each(['pi', 'aug', null] as const)('declines a manual Ask request to %s', async (provider) => {
    journals[RANGER_CHAT] = [message('owner', { typedBy: { by: 'host' } })]
    vi.spyOn(mail.runtime, 'isLocalOwnerChat').mockReturnValue(true)
    mail.modes.set(RANGER_CHAT, 'ask')
    if (provider) {
      mail.providers.set(DOCS_CHAT, provider)
    } else {
      withChat.mockImplementation((_bot, _of, work) => work('unknown'))
    }
    await expect(
      mail.send(RANGER_CHAT, { to: 'bot:Docs', type: 'question', body: 'review' })
    ).rejects.toThrow(/ceiling/)
    expect(messages()).toEqual([])
  })
  async function workerQuestion(callerCeiling: CallerPrivilegeCeiling) {
    const { runtime, db } = mail
    const session = caller(RANGER_CHAT).knotportSessionId
    sessionsOf.ranger = sessionsOf.ranger!.filter((id) => id !== session)
    journals[session] = [message('later-turn', { typedBy: { by: 'host' } })]
    db.recordBotConversationActsFor(session, { actsFor: [{ kind: 'owner' }] })
    const run = db.createRun({
      objective: 'answer',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorKnotportSessionId: session
    })
    const { dispatch } = db.createStartingWorkerDispatch({
      taskSpec: 'answer',
      taskRunId: run.id,
      creator: { kind: 'session', knotportSessionId: session },
      maxDepth: 8,
      startOptions: { agent: 'codex' }
    })
    const handle = 'term_worker',
      paneKey = 'tab_worker:55555555-5555-4555-8555-555555555555'
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle,
      paneKey,
      processIncarnation: 'test:worker:1',
      worktreeId: 'repo::/tmp/work',
      effects: [],
      setupState: 'not_applicable'
    })
    db.markWorkerDispatchReady(dispatch.id)
    db.db
      .prepare("UPDATE dispatch_contexts SET for_message_id='original' WHERE id=?")
      .run(dispatch.id)
    db.db
      .prepare(
        'INSERT INTO bot_requests(message_id,root_key,to_bot_id,purpose,depth,record) VALUES(?,?,?,?,?,?)'
      )
      .run(
        'original',
        'root',
        'reader',
        'question',
        1,
        JSON.stringify({ purpose: 'question', callerCeiling })
      )
    const sender = { address: handle, terminalHandle: handle, paneKey, knotportSessionId: null }
    const acting = await readActingSender(runtime, db, undefined, { sender }, null)
    expect(acting?.turn.requestIds).toContain('original')
    expect(acting?.bot).toBeNull()
    sessionsOf.ranger = [...sessionsOf.ranger!, session]
    vi.spyOn(runtime, 'isLocalOwnerChat').mockReturnValue(true)
    mail.modes.set(session, 'full-access')
    return acting!
  }

  it.each(['external_connector', undefined])(
    'retains inherited worker taint for a new confined chat with reason %s',
    async (reason) => {
      const { runtime } = mail
      const bot = { ...mail.bots[1]!, agent: 'codex' as const }
      const acting = await workerQuestion({
        level: 'ask',
        tainted: true,
        confined: true,
        taintReasons: reason ? [reason] : []
      })
      expect(getSessionTaintState(RANGER_CHAT).tainted).toBe(false)
      const { effectiveCeiling } = prepareBotRequestAdmission({
        runtime,
        acting,
        receiving: { bot, via: 'alias', chat: null, newChat: true },
        type: 'question',
        destination: null,
        proposed: bot
      })
      const reasons = [reason ?? 'bot_handoff']
      expect(effectiveCeiling).toMatchObject({
        tainted: true,
        confined: true,
        taintReasons: reasons
      })
      const child = 'worker-question-chat'
      try {
        expect(
          await prepareBotSessionGuardrails(runtime, bot, child, {
            background: true,
            permissionCeiling: effectiveCeiling
          })
        ).toBe(true)
        expect(runtime.getSessionConfinementPolicy(child)?.confined).toBe(true)
        expect(getSessionTaintState(child)).toMatchObject({ tainted: true, reasons })
      } finally {
        clearSessionTaint(child)
      }
    }
  )

  it('retains a non-Bot worker question ceiling after its creator changes turns', async () => {
    const { runtime } = mail
    const acting = await workerQuestion({ level: 'ask' })
    expect(resolveSenderPrivilegeCeiling(runtime, acting)?.level).toBe('ask')
    for (const agent of ['pi', 'aug'] as const) {
      mail.providers.set(DOCS_CHAT, agent)
      expect(() =>
        prepareBotRequestAdmission({
          runtime,
          acting,
          receiving: { bot: mail.bots[1]!, via: 'alias', chat: null },
          type: 'question',
          destination: DOCS_CHAT
        })
      ).toThrow(/ceiling/)
    }
  })
  it('checks the teammate Home bound by the alias lock, even when owner Home differs', async () => {
    journals[RANGER_CHAT] = [message('owner-turn', { typedBy: { by: 'host' } })]
    vi.spyOn(mail.runtime, 'isLocalOwnerChat').mockReturnValue(true)
    withChat.mockImplementation((_bot, _of, work) => work(DOCS_THREAD))
    mail.providers.set(DOCS_THREAD, 'pi')
    const send = () => mail.send(RANGER_CHAT, { to: 'bot:Docs', type: 'handoff', body: 'work' })
    await expect(send()).rejects.toThrow(/ceiling/)
    expect(messages()).toEqual([])
    mail.providers.set(DOCS_THREAD, 'codex')
    mail.providers.set(DOCS_CHAT, 'aug')
    await send()
    expect(messages()).toEqual([{ to_handle: `knotport_session_id:${DOCS_THREAD}` }])
  })
  it.each([
    ['--chat: its own chat in another room', { to: 'bot:Ranger', chat: RANGER_A2 }],
    ["--chat: a room-mate's Home Chat", { to: 'bot:Docs', chat: DOCS_CHAT }],
    ["an address: a room-mate's Home Chat", { to: `knotport_session_id:${DOCS_CHAT}` }]
  ])('refuses %s instead of mailing the room member', async (_, params) => {
    await expect(handoff(params)).rejects.toThrow(
      /That chat is (Ranger|Docs)'s outside this room, and from here only \1's chat in this room can be reached\. Nothing was sent/
    )
    expect(messages()).toEqual([])
    expect(mail.runtime.notifyMessageArrived).not.toHaveBeenCalled()
  })

  it("still delivers when --chat names the room-mate's chat in this room", async () => {
    await handoff({ to: 'bot:Docs', chat: DOCS_A1 })
    expect(messages()).toEqual([{ to_handle: `knotport_session_id:${DOCS_A1}` }])
  })

  it('sends one message for the same handoff by name and then by --chat its room chat', async () => {
    const opener = { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'ask Docs' }] }
    journals[RANGER_A1] = runningTurnItems(opener)
    await handoff({ to: 'bot:Docs' })
    await handoff({ to: 'bot:Docs', chat: DOCS_A1 })
    expect(messages()).toEqual([{ to_handle: `knotport_session_id:${DOCS_A1}` }])
  })

  const docsHomeItem = (madeBy?: { botId: string; chatId: string }) =>
    items.add(
      {
        ownerBotId: 'docs',
        chatId: DOCS_CHAT,
        source: { kind: 'thread', title: null },
        title: 'Fix the install docs',
        status: 'working',
        links: [],
        ...(madeBy ? { madeBy } : {})
      },
      { kind: 'bot', botId: 'docs', chatId: DOCS_CHAT }
    )

  it("delivers --item to the room-mate in this room, the item's chat elsewhere", async () => {
    const { uid } = docsHomeItem()
    await handoff({ to: 'bot:Docs', item: String(items.get(uid)!.number) })
    expect(messages()).toEqual([{ to_handle: `knotport_session_id:${DOCS_A1}` }])
    expect(mail.db.db.prepare('SELECT record FROM bot_requests').get()).toEqual({
      record: expect.stringContaining(`"item":"${uid}"`)
    })
  })

  // The maker never named that chat, so the comment is stored and its mail goes to the room, as before.
  it("stores a maker's comment on an item whose chat is outside the room", async () => {
    const { uid } = docsHomeItem({ botId: 'ranger', chatId: RANGER_A2 })
    const comment = vi.spyOn(items, 'comment')
    const ranger = mail.bots.find((bot) => bot.id === 'ranger')!
    const writer = {
      bot: ranger,
      actor: { kind: 'bot' as const, botId: 'ranger', chatId: RANGER_A1 },
      sessionId: RANGER_A1,
      source: { kind: 'thread' as const, title: null },
      actsForAccounts: null
    }
    await commentAsMaker(
      { runtime: mail.runtime, orchestrationCaller: caller(RANGER_A1) },
      writer,
      items.get(uid)!,
      'Use the new install path.'
    )
    expect(comment).toHaveBeenCalledWith(uid, 'Use the new install path.', writer.actor, [])
    expect(comment.mock.results[0]).toMatchObject({ type: 'return' })
    expect(messages()).toEqual([{ to_handle: `knotport_session_id:${DOCS_A1}` }])
  })
})
