import { ConversationIdSchema } from '../../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import * as turnOrigin from './bot-turn-origin'
import { readBotRequests } from '../../../../../bots/bot-chat-activity-reads'
import { admitInNewChat } from './bot-request-conversation'
import { botRequestRecord } from './bot-request-record'
import { listeningProvider } from '../../../../../bots/listening-provider'
import { addItem } from '../../bots-items-add'
import * as itemCallers from '../../bots-items-caller'
import { BOT_REQUEST_OUTCOME_METHOD } from '../../bots-request-outcome'
import {
  chooseBotRequestTask,
  recoverBotRequestTasks,
  routeBotRequestTask
} from './bot-request-task'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BotItemsStore } from '../../../../../bots/bot-items-store'
import { createOrchestrationRpcHarness } from '../rpc-test-harness'
import type * as RecipientRouting from './recipient-routing'
import {
  DOCS_CHAT,
  DOCS_REQUEST,
  RANGER_CHAT,
  startBotSession,
  setUserConversationName,
  caller,
  cards,
  memoryBotItemsRemote,
  journals,
  message,
  RANGER_THREAD,
  setupBotMail,
  withChat
} from './bot-recipient.test-fixture'

vi.mock('../../../../../bots/listening-provider', () => ({ listeningProvider: vi.fn() }))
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

describe('tasks for incoming requests', () => {
  const h = createOrchestrationRpcHarness()
  let mail: ReturnType<typeof setupBotMail>
  let store: BotItemsStore
  const actor = { kind: 'bot', botId: 'docs', chatId: DOCS_CHAT } as const
  beforeEach(() => {
    mail = setupBotMail(h)
    store = BotItemsStore.open(':memory:')
    mail.bots[1]!.chatSessionId = DOCS_CHAT
    journals[RANGER_THREAD] = [message('turn', { typedBy: { by: 'host' } })]
    journals[DOCS_CHAT] = [message('docs-turn', { typedBy: { by: 'host' } })]
    withChat.mockImplementation((_id, _of, work) => work(DOCS_CHAT))
    vi.spyOn(mail.runtime.botItems, 'store').mockReturnValue(memoryBotItemsRemote(store))
    vi.spyOn(mail.runtime.botItems, 'chatRootOf').mockImplementation((id) => id)
    vi.spyOn(mail.runtime.botItems, 'changed').mockImplementation(() => {})
  })
  afterEach(() => {
    store.dispose()
    vi.restoreAllMocks()
    h.cleanup()
  })
  const send = (type: string, subject: string, item?: number) =>
    mail.sent(RANGER_THREAD, {
      type,
      subject,
      body: 'Keep column order',
      to: 'bot:Docs',
      ...(item ? { item: String(item) } : {})
    })
  const add = (title: string, chatId = DOCS_CHAT) =>
    store.add(
      {
        ownerBotId: 'docs',
        chatId,
        title,
        status: 'working',
        links: [],
        source: { kind: 'home', title: null }
      },
      { ...actor, chatId }
    ).uid
  const history = (uid: string) =>
    store.events(uid, 0, 50).filter((event) => event.kind === 'commented')
  const taskStatus = (uid: string) =>
    store.chatActivityItems('docs', Date.now()).find((row) => row.uid === uid)?.status
  const sidebar = () =>
    readBotRequests(
      mail.db,
      'docs',
      (id) => id,
      new Map([
        ['ranger', 'Ranger'],
        ['docs', 'Docs']
      ])
    )
  const recover = () => recoverBotRequestTasks(mail.runtime, mail.db, () => true)

  it.each([
    { fromBotId: 'chief', fromBotName: 'Superagent' },
    { fromBotId: 'ranger', fromBotName: 'Ranger' },
    { fromBotId: 'docs', fromBotName: 'Docs' },
    { fromBotId: 'ranger', fromBotName: 'Ranger', fromWorker: true },
    { fromBotId: null, fromBotName: 'Remote', fromPairedComputer: 'Office' },
    { fromBotId: null, fromBotName: null }
  ])('protects only the subject when starting a request chat from %o', async (sender) => {
    const subject = `API: ${'x'.repeat(75)}`
    const bot = mail.bots[1]!
    await admitInNewChat(
      mail.runtime,
      bot,
      {
        ...sender,
        toBotId: bot.id,
        toBotName: bot.name,
        purpose: 'question',
        depth: 1,
        askers: [{ kind: 'owner' }],
        request: null,
        conversation: null
      },
      sender.fromBotName ?? 'qa-gate',
      subject,
      {
        admit: () => ({ sent: true, receipt: {} }),
        release: vi.fn()
      }
    )
    expect(setUserConversationName).toHaveBeenCalledWith(DOCS_REQUEST, subject, 'rename')
  })

  it('keeps sender attribution in the handoff while naming the new chat from its subject', async () => {
    const subject = 'Compare models'
    await mail.sent(RANGER_THREAD, { to: 'bot:Docs', type: 'handoff', chat: 'new', subject })
    expect(setUserConversationName).toHaveBeenCalledWith(DOCS_REQUEST, subject, 'rename')
    const sent = mail.db.getUnreadMessages(caller(DOCS_REQUEST).address)[0]!
    expect(sent).toMatchObject({ subject, from_handle: caller(RANGER_THREAD).address })
    expect(botRequestRecord(mail.db, sent.id)).toMatchObject({
      fromBotId: 'ranger',
      fromBotName: 'Ranger'
    })
  })

  it('refuses a group caller, a shared writer or source links before reviewed task dispatch', async () => {
    const { runtime, db, bots } = mail
    db.recordBotConversationActsFor(RANGER_THREAD, { actsFor: [{ kind: 'owner' }] })
    const writer: itemCallers.BotItemWriter = {
      bot: bots[0]!,
      sessionId: RANGER_THREAD,
      actor: { kind: 'bot', botId: bots[0]!.id, chatId: RANGER_THREAD },
      source: { kind: 'chat', title: 'Private' },
      actsForAccounts: null
    }
    const group = {
      sessionId: RANGER_THREAD,
      botId: writer.bot.id,
      conversationId: ConversationIdSchema.parse('8971ec5c-f831-483d-91ae-cb889286211e'),
      conversationKind: 'group' as const,
      conversationTitle: 'Example group',
      ownerAccountId: AccountIdSchema.parse('example-owner'),
      runId: 'example-run'
    }
    vi.spyOn(itemCallers, 'itemsWriter')
      .mockReturnValueOnce({ ...writer, peopleOrigin: group })
      .mockReturnValueOnce({ ...writer, actsForAccounts: ['member'] })
      .mockReturnValueOnce(writer)
    const context = {
      runtime,
      caller: { kind: 'desktop' } as const,
      orchestrationCaller: caller(RANGER_THREAD)
    }
    for (const links of [undefined, undefined, ['https://example.org/group']]) {
      await expect(
        addItem(
          {
            callerSessionId: RANGER_THREAD,
            forBot: 'docs',
            chat: 'new',
            listeningModel: null,
            title: 'Private review',
            links
          },
          context
        )
      ).rejects.toThrow(/Start the task from your own Bot chat/)
    }
    expect(startBotSession).not.toHaveBeenCalled()
    expect(store.newestNumber()).toBe(0)
  })

  it.each(['ranger', 'docs'])(
    'starts a desktop task on %s and returns its reply to the original empty chat',
    async (targetId) => {
      const { runtime, db, bots } = mail
      const source = bots[0]!
      const target = bots.find((bot) => bot.id === targetId)!
      const destination = target === source ? RANGER_CHAT : DOCS_REQUEST
      target.agent = target === source ? 'codex' : 'antigravity'
      target.launch = { model: target === source ? 'gpt-5.6-sol' : 'gemini-4-neon' }
      journals[RANGER_THREAD] = []
      db.recordBotConversationActsFor(RANGER_THREAD, { actsFor: [{ kind: 'owner' }] })
      vi.mocked(runtime.getExternalConversationSeam).mockReturnValue(null)
      vi.spyOn(runtime.bots, 'assertEnabled').mockImplementation(() => {})
      vi.spyOn(runtime.botItems, 'sendOwedMail').mockResolvedValue()
      vi.spyOn(itemCallers, 'itemsWriter').mockReturnValue({
        bot: source,
        sessionId: RANGER_THREAD,
        actor: { kind: 'bot', botId: source.id, chatId: RANGER_THREAD },
        source: { kind: 'chat', title: 'Listening' },
        actsForAccounts: null
      })
      const context = {
        runtime,
        caller: { kind: 'desktop' } as const,
        orchestrationCaller: caller(RANGER_THREAD)
      }
      const input = {
        callerSessionId: RANGER_THREAD,
        forBot: targetId,
        chat: 'new',
        listeningModel: 'Gemini 4 Neon',
        listeningReview: { intentId: 'sample', reviewedScopeVersion: 1 },
        title: 'Review notes',
        description: 'Draft for my review only',
        status: 'working' as const
      }
      await expect(addItem(input, { ...context, orchestrationCaller: undefined })).rejects.toThrow(
        /Only a bot/
      )
      await expect(addItem({ ...input, chat: undefined }, context)).rejects.toThrow(
        /Start the task from your own Bot chat/
      )
      expect(startBotSession).not.toHaveBeenCalled()
      await expect(addItem({ ...input, listeningReview: undefined }, context)).rejects.toThrow(
        'Review this task'
      )
      const selected = { agent: target.agent, launch: target.launch }
      target.agent = 'claude'
      target.launch = { model: 'sonnet' }
      vi.mocked(listeningProvider).mockResolvedValueOnce(null).mockResolvedValueOnce(selected)
      await expect(addItem(input, context)).rejects.toThrow(/Sign in/)
      expect(startBotSession).not.toHaveBeenCalled()
      expect(store.newestNumber()).toBe(0)
      vi.spyOn(turnOrigin, 'readBotTurnStart').mockResolvedValueOnce({
        place: { source: 'slack', placeId: 'C1', url: 'https://example.org/unrelated' },
        actsFor: [{ kind: 'owner' }]
      })
      startBotSession.mockResolvedValueOnce(destination)
      const [{ item }, replayed] = await Promise.all([
        addItem(input, context),
        addItem(input, context)
      ])
      expect(replayed.item.uid).toBe(item.uid)
      expect((await addItem(input, context)).item.uid).toBe(item.uid)
      expect(store.newestNumber()).toBe(1)
      expect(cards).toHaveLength(1)
      await expect(addItem({ ...input, description: 'Different scope' }, context)).rejects.toThrow(
        'already been reviewed'
      )
      expect(JSON.stringify(item)).not.toContain('example.org/unrelated')
      expect(listeningProvider).toHaveBeenLastCalledWith(runtime, 'Gemini 4 Neon', target)
      expect(startBotSession).toHaveBeenCalledExactlyOnceWith({ ...target, ...selected })
      expect(setUserConversationName).toHaveBeenCalledExactlyOnceWith(
        destination,
        input.title,
        'rename'
      )
      expect(target.agent).toBe('claude')
      expect(item).toMatchObject({
        status: 'working',
        owner: { botId: targetId },
        chat: { id: destination }
      })
      expect(store.chatActivityItems(targetId, Date.now())).toContainEqual(
        expect.objectContaining({ chatId: destination, uid: item.uid, status: 'working' })
      )
      expect(withChat).not.toHaveBeenCalled()
      const request = db.getUnreadMessages(caller(destination).address)[0]!
      expect(request).toMatchObject({ from_handle: caller(RANGER_THREAD).address, type: 'handoff' })
      expect(cards[0]?.sessionId).toBe(RANGER_THREAD)
      expect(cards[0]?.body).toMatchObject({
        botRequest: { subject: 'I’ll bring the key points back here for your review.' }
      })
      expect(JSON.stringify(cards[0]?.body)).not.toContain('New item:')
      expect(request.body).toContain('Review notes')
      await mail.reply(destination, { id: request.id, body: 'Review ready' })
      expect(BOT_REQUEST_OUTCOME_METHOD.handler({ messageId: request.id }, context)).toMatchObject({
        chatId: destination,
        outcome: 'answered',
        answer: 'Review ready'
      })
    }
  )

  describe('the sender’s own item on a handoff', () => {
    const own = (title: string, chatId = RANGER_THREAD) =>
      store.add(
        {
          ownerBotId: 'ranger',
          chatId,
          title,
          status: 'working',
          links: [],
          source: { kind: 'home', title: null }
        },
        { kind: 'bot', botId: 'ranger', chatId }
      ).uid
    const record = () =>
      botRequestRecord(mail.db, mail.db.getUnreadMessages(caller(DOCS_CHAT).address)[0]!.id)

    it('is the only one its chat has open', async () => {
      const uid = own('Ship export')
      own('Elsewhere', 'ranger-other-chat')
      await send('handoff', 'CSV')
      expect(record()?.senderItem).toBe(uid)
      expect(record()?.routedItem).not.toBe(uid)
    })

    it('is left out when the chat has several open or none', async () => {
      own('Ship export')
      own('Ship import')
      await send('handoff', 'CSV')
      expect(record()?.senderItem ?? null).toBeNull()
    })

    it('is left out of a question', async () => {
      own('Ship export')
      await send('question', 'CSV')
      expect(record()?.senderItem ?? null).toBeNull()
    })
  })

  it.each(['handoff', 'question', 'status'])(
    'explicit %s beats a title match and writes only to its recipient item',
    async (type) => {
      const first = add('CSV')
      const second = add('Headers')
      const sent = await send(type, 'Headers', 1)
      expect(history(first)).toHaveLength(1)
      expect(history(first)[0]?.data.text).toContain('Keep column order')
      expect(history(second)).toHaveLength(0)
      expect(sidebar().requests.size).toBe(0)
      expect(store.newestNumber()).toBe(2)
      if (type === 'status') {
        expect(sent.recorded.item).toBe(1)
        expect(history(first)[0]?.data).toMatchObject({
          purpose: 'status',
          sender: { botId: 'ranger', name: 'Ranger', fromWorker: false }
        })
        expect(mail.runtime.notifyMessageArrived).not.toHaveBeenCalled()
      } else {
        expect(botRequestRecord(mail.db, sent.message.id)?.routedItem).toBe(first)
        expect(mail.runtime.notifyMessageArrived).toHaveBeenCalledWith(
          `knotport_session_id:${DOCS_CHAT}`,
          type
        )
        expect(taskStatus(first)).toBe('working')
        expect(
          store.chatActivityItems('docs', Date.now()).find((row) => row.uid === first)?.mailEvent
        ).toBe(history(first)[0]?.id)
      }
    }
  )
  it.each(['handoff', 'question'])(
    'creates one item for a new %s across replay and normal status changes',
    async (type) => {
      const first = await send(type, 'Draft release notes')
      const retry = await send(type, 'Draft release notes')
      expect(retry.message.id).toBe(first.message.id)
      const item = store.byNumber(1)!
      expect(item).toMatchObject({
        title: 'Draft release notes',
        status: 'working',
        chatId: DOCS_CHAT
      })
      expect(history(item.uid)).toHaveLength(1)
      expect(store.newestNumber()).toBe(1)
      expect(sidebar().requests.size).toBe(0)
      store.ownerAutoClose(item.uid, true, { kind: 'owner' })
      store.close(item.uid, 'done', undefined, actor)
      await recover()
      expect(store.chatActivityItems('docs', Date.now())).toEqual([])
      expect(store.newestNumber()).toBe(1)
    }
  )
  const mirror = (uid: string) =>
    store.sharedTaskViews({
      localOwnerBotIds: ['docs', 'ranger'],
      handoffs: [{ originUid: uid, mirrorBotId: 'ranger', mirrorChatId: RANGER_THREAD }]
    })[0]

  it('keeps a handoff, peer question and reply off the owner queue through completion', async () => {
    const handoff = await send('handoff', 'Audit')
    const uid = store.byNumber(1)!.uid
    const question = await send('question', 'Follow up', 1)
    const events = store.events(uid, 0, 50)
    expect(events.map((e) => e.kind)).toEqual(['made', 'commented', 'commented'])
    expect(events[0]?.actor).toEqual(actor)
    for (const [index, id] of [handoff.message.id, question.message.id].entries()) {
      expect(events[index + 1]?.data).toMatchObject({
        botMailId: id,
        sender: { botId: 'ranger', name: 'Ranger', fromWorker: false }
      })
    }
    expect(store.get(uid)).toMatchObject({ status: 'working', questionEvent: null })
    expect(store.needsYou(['docs'], Date.now()).counts).toEqual({})
    expect(mirror(uid)?.origin.uid).toBe(uid)
    expect(mirror(uid)?.question).toBeUndefined()
    expect(() =>
      store.answerSharedQuestion(
        uid,
        { expectedBotId: 'docs', event: events[2]!.id, line: 0, text: 'Yes' },
        { kind: 'owner' }
      )
    ).toThrow()
    await mail.reply(DOCS_CHAT, { id: question.message.id, body: 'Ready' })
    expect(mail.db.getBotRequestOutcome(question.message.id)).toBe('answered')
    const reply = history(uid).at(-1)!
    expect(reply.data).toMatchObject({
      purpose: 'reply',
      replyToMailId: question.message.id,
      sender: { botId: 'docs', name: 'Docs' }
    })
    expect(reply.data.answers).toBeUndefined()
    store.ownerAutoClose(uid, true, { kind: 'owner' })
    store.close(uid, 'done', undefined, actor)
    expect(
      store
        .events(uid, 0, 50)
        .filter((e) => e.kind === 'status')
        .map((e) => e.data.to)
    ).toEqual(['done'])
  })

  it('preserves real owner questions through peer mail and accepts only the owner answer', async () => {
    const uid = add('CSV')
    store.set(
      uid,
      {
        status: 'needs_you',
        ask: { questions: [{ prompt: 'Proceed?', options: [{ label: 'Yes' }, { label: 'No' }] }] }
      },
      actor
    )
    const event = store.get(uid)!.questionEvent!
    const question = await send('question', 'Re: CSV', 1)
    await mail.reply(DOCS_CHAT, { id: question.message.id, body: 'Check headers' })
    expect(store.get(uid)).toMatchObject({ questionEvent: event, status: 'needs_you' })
    expect(store.needsYou(['docs'], Date.now()).counts).toEqual({ docs: 1 })
    expect(mirror(uid)?.question).toMatchObject({ event, waiting: true })
    store.answerSharedQuestion(
      uid,
      { expectedBotId: 'docs', event, line: 0, option: 0 },
      { kind: 'owner' }
    )
    expect(store.get(uid)?.status).toBe('working')
    expect(history(uid).at(-1)?.data.answers).toBe(`e${event}`)
    const review = store.viewRows([uid]).reviews?.[uid]
    expect(review).toMatch(/^answer:/)
    await send('question', 'Another detail', 1)
    expect(store.viewRows([uid]).reviews?.[uid]).toBe(review)
  })

  it.each(['planned', 'waiting'] as const)(
    'preserves %s and snooze through peer mail',
    async (status) => {
      const uid = add('CSV')
      store.set(uid, { status, ...(status === 'waiting' ? { note: 'Waiting for CI' } : {}) }, actor)
      const until = Date.now() + 60_000
      store.ownerSnooze(
        { items: [{ uid, othersLastEventId: store.get(uid)!.lastEventId }], until },
        { kind: 'owner' }
      )
      const before = store.get(uid)!
      await send('question', 'Scope', 1)
      expect(store.get(uid)).toMatchObject({
        status,
        waitEvent: before.waitEvent,
        snoozedUntil: until,
        questionEvent: null
      })
    }
  )
  it('does not deliver a handoff naming a different recipient’s task', async () => {
    const uid = store.add(
      {
        ownerBotId: 'other',
        chatId: RANGER_THREAD,
        title: 'Private draft',
        status: 'working',
        links: [],
        source: { kind: 'home', title: null }
      },
      { ...actor, botId: 'other', chatId: RANGER_THREAD }
    ).uid
    await expect(send('handoff', 'New scope', 1)).rejects.toThrow()
    expect(history(uid)).toEqual([])
    expect(store.newestNumber()).toBe(1)
  })
  it('rejects foreign explicit destinations and mismatched people scopes', () => {
    const uid = add('CSV')
    for (const scope of [
      { ownerBotId: 'other' },
      { ownerBotId: 'docs', actsForAccounts: ['elsewhere'] }
    ]) {
      expect(() =>
        store.routeRequest({
          ...scope,
          chatId: DOCS_CHAT,
          source: { kind: 'home', title: null },
          purpose: 'handoff',
          messageId: 'test',
          senderBotId: 'ranger',
          sender: 'Sender',
          subject: 'CSV',
          body: 'Draft',
          receivedAt: new Date().toISOString(),
          explicit: uid
        })
      ).toThrow()
    }
    expect(history(uid)).toEqual([])
  })
  it('keeps a follow-up without a known task available for sorting', async () => {
    await send('handoff', 'Re: unrelated')
    expect(sidebar().requests.get(DOCS_CHAT)?.[0]?.canRoute).toBe(true)
    expect(store.newestNumber()).toBe(0)
  })
  it('matches an unaddressed follow-up only in its own chat and keeps the question in mail', async () => {
    const uid = add('CSV')
    const other = add('CSV', RANGER_THREAD)
    await send('handoff', 'Re: CSV')
    const question = await send('question', 'CSV')
    expect(taskStatus(uid)).toBe('working')
    await mail.reply(DOCS_CHAT, { id: question.message.id, body: 'Yes, include headers.' })
    expect(mail.db.getBotRequestOutcome(question.message.id)).toBe('answered')
    expect(taskStatus(uid)).toBe('working')
    expect(history(uid).map((e) => e.data.purpose)).toEqual(['handoff', 'question', 'reply'])
    expect(history(other)).toEqual([])
    expect(mail.runtime.notifyMessageArrived).toHaveBeenCalledTimes(3)
  })
  it.each(['attach', 'create'])(
    'lets the recipient %s when several items could match',
    async (action) => {
      const uid = add('CSV')
      add('CSV')
      const wrong = add('CSV', RANGER_THREAD)
      const {
        message: { id }
      } = await send('handoff', 'CSV')
      expect(sidebar().requests.get(DOCS_CHAT)).toMatchObject([{ messageId: id, canRoute: true }])
      const pick = (picked: string | null, botId = 'docs') =>
        chooseBotRequestTask(mail.runtime, id, { uid: picked, botId })
      await expect(pick(wrong)).rejects.toThrow()
      await expect(pick(uid, 'ranger')).rejects.toThrow()
      const result = await pick(action === 'attach' ? uid : null)
      expect(await pick(null)).toEqual(result)
      expect(store.newestNumber()).toBe(action === 'attach' ? 3 : 4)
      expect(history(result.uid)).toHaveLength(1)
      expect(sidebar().requests.size).toBe(0)
    }
  )
  it('records a passive unaddressed status on the matching recipient task and never wakes it', async () => {
    const uid = add('CSV')
    const other = add('Release')
    await send('status', 'Status: CSV')
    expect(history(uid)).toHaveLength(1)
    expect(history(other)).toHaveLength(0)
    expect(sidebar().requests.size).toBe(0)
    expect(mail.runtime.notifyMessageArrived).not.toHaveBeenCalled()
  })
  it('keeps separate explicit targets in one chat distinct even with identical text', async () => {
    const first = add('First')
    const second = add('Second')
    await send('handoff', 'Additional checks', 1)
    await send('handoff', 'Additional checks', 2)
    expect(history(first)).toHaveLength(1)
    expect(history(second)).toHaveLength(1)
  })
  it('routes a follow-up in the same thread even if its subject changes', async () => {
    const {
      message: { id }
    } = await send('handoff', 'CSV')
    await mail.send(RANGER_THREAD, {
      type: 'handoff',
      subject: 'Adjust the export',
      body: 'Include headers',
      to: 'bot:Docs',
      threadId: id
    })
    expect(store.newestNumber()).toBe(1)
    expect(history(store.byNumber(1)!.uid)).toHaveLength(2)
  })
  it('migrates legacy rows and repairs a crash between databases without new wakes or duplicate history', async () => {
    const uid = add('CSV')
    const remote = memoryBotItemsRemote(store)
    vi.spyOn(mail.runtime.botItems, 'store').mockReturnValue({
      ...remote,
      routeRequest: async () => {
        throw new Error('unavailable')
      }
    })
    const handoff = await send('handoff', 'New scope', 1)
    const job = await send('handoff', 'Write docs')
    const question = await send('question', 'CSV')
    // Before this upgrade there was no routing state at all.
    mail.db.db.prepare("UPDATE bot_requests SET record=json_remove(record,'$.taskRouting')").run()
    expect(sidebar().requests.get(DOCS_CHAT)).toHaveLength(3)
    vi.spyOn(mail.runtime.botItems, 'store').mockReturnValue(remote)
    await recover()
    mail.db.db
      .prepare(
        "UPDATE bot_requests SET record=json_remove(record,'$.routedItem') WHERE message_id IN (?,?)"
      )
      .run(job.message.id, handoff.message.id)
    await Promise.all([recover(), recover()])
    expect(store.newestNumber()).toBe(2)
    expect(history(uid)).toHaveLength(2)
    expect(history(store.byNumber(2)!.uid)).toHaveLength(1)
    expect(sidebar().requests.size).toBe(0)
    expect(mail.db.getMessageById(question.message.id)?.body).toBe('Keep column order')
    expect(mail.runtime.notifyMessageArrived).toHaveBeenCalledTimes(3)
    expect(await routeBotRequestTask(mail.runtime, mail.db, 'msg_item_already_created')).toBeNull()
  })
})
