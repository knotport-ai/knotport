import { afterEach, expect, it, vi } from 'vitest'
import { botItemQuestionShape } from '../../shared/bots/bot-item-ask'
import {
  botItemHeldAnswer,
  botItemHeldAnswersAfterDelivery,
  readBotItemHeldAnswers,
  recoverBotItemLineAnswer,
  writeBotItemHeldAnswers
} from '../../shared/bots/bot-item-held-answers'
import { sendBotItemLineAnswer } from '../../shared/bots/bot-item-line-answer'
import {
  botItemPendingCommentText,
  createBotItemPendingCommentsHook,
  type BotItemPendingComment
} from '../../shared/bots/bot-item-pending-comments'
import { botItemWaitingAsk } from '../../shared/bots/bot-item-question-answers'
import { botItemRefusedReplyText } from '../../shared/bots/bot-item-refused-reply'
import { botItemEventId, parseBotItemEventId } from '../../shared/bots/bot-items'
import { BotItemsOwnerComment } from '../../shared/rpc-contract/bots-items-params'
import { eventViewOf } from './bot-items-rows'
import { BotItemsStore } from './bot-items-store'

const owner = { kind: 'owner' } as const
const agent = { kind: 'bot', botId: 'agent', chatId: 'chat' } as const
const stores: BotItemsStore[] = []
afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

function fixture(n = 2) {
  const store = BotItemsStore.open(':memory:')
  stores.push(store)
  const { uid } = store.add(
    {
      ownerBotId: agent.botId,
      chatId: agent.chatId,
      source: { kind: 'home', title: null },
      title: 'Release',
      status: 'working',
      links: []
    },
    agent
  )
  function ask() {
    const questions = ['Which day?', 'Which group?']
      .slice(0, n)
      .map((prompt) => ({ prompt, options: [{ label: 'Yes' }, { label: 'No' }] }))
    store.set(uid, { status: 'needs_you', ask: { questions } }, agent)
    return {
      askId: botItemEventId(store.get(uid)!.questionEvent!),
      shape: botItemQuestionShape({ ask: { questions } })
    }
  }
  const first = ask()
  const waiting = () =>
    botItemWaitingAsk(
      { status: store.get(uid)!.status },
      store.events(uid, 0, 100).map(eventViewOf)
    )
  const post = (entry: BotItemPendingComment) => {
    const params = BotItemsOwnerComment.parse({
      item: uid,
      botId: agent.botId,
      text: botItemPendingCommentText(entry),
      requestId: entry.requestId,
      questionId: entry.questionId,
      questionLine: entry.intent?.line?.index
    })
    const { eventId } = store.ownerComment(
      uid,
      params.text,
      owner,
      [],
      undefined,
      params.requestId,
      parseBotItemEventId(params.questionId!)!,
      false,
      [],
      params.skipped,
      params.questionLine
    )
    return { eventId: botItemEventId(eventId!) }
  }
  return { store, uid, first, ask, waiting, post }
}

const pending = createBotItemPendingCommentsHook({
  useEffect: () => {},
  useSyncExternalStore: (_subscribe, read) => read()
})
it.each([[0], [0, 1], [1, 0]].map((order) => ({ order })))(
  'posts and owes one mail immediately per answer in order $order',
  async ({ order }) => {
    const { first, store, uid, post, waiting } = fixture(order.length)
    const requests: BotItemPendingComment[] = []
    const queue = pending(uid, [], {
      requestIds: true,
      questionIds: true,
      plain: true,
      post: async (entry) => {
        requests.push(entry)
        return post(entry)
      },
      failed: vi.fn(),
      returnText: vi.fn(),
      refresh: vi.fn()
    })
    for (const [at, index] of order.entries()) {
      const words = index === 0 ? 'After lunch' : 'Yes'
      const submit = () =>
        sendBotItemLineAnswer(first, index, botItemHeldAnswer(words), (text, paths, ...rest) =>
          queue.send(text, paths ?? [], first.askId, ...rest)
        )
      submit()
      submit()
      await vi.waitFor(() => expect(requests).toHaveLength(at + 1))
      const entry = requests[at]!
      const { eventId } = post(entry)
      const mail = store.owedMail(0).mails
      expect(mail).toHaveLength(at + 1)
      expect(botItemEventId(mail[at]!.id)).toBe(eventId)
      expect(mail[at]!.changes[0]?.event.data).toMatchObject({
        questionLine: index,
        answers: first.askId,
        requestId: entry.requestId,
        text: order.length === 1 ? words : `${first.shape.decisions[index]!.question} → ${words}`
      })
      expect(entry.skipped).toBeUndefined()
      expect(() => post({ ...entry, requestId: 'another-device' })).toThrow()
      expect(store.owedMail(0).mails).toHaveLength(at + 1)
      if (at + 1 < order.length) {
        expect(waiting()?.answers[index]?.id).toBe(eventId)
        expect(waiting()?.answers[order[at + 1]!]).toBeNull()
        expect(store.viewRows([uid], true).waitingAsks[uid]).toBe(first.askId)
      }
    }
    expect(waiting()).toBeNull()
  }
)

it('keeps an in-flight answer with its own ask alongside an unsent draft when the same prompts replace it', async () => {
  const { first, store, uid, ask, post, waiting } = fixture()
  const typed = botItemHeldAnswer('Tuesday')
  const draft = botItemHeldAnswer('Early access')
  let stored = writeBotItemHeldAnswers(first.shape, [null, draft])
  const delay = Promise.withResolvers<void>()
  const refused = vi.fn()
  const returned = vi.fn()
  const queue = pending(uid, [], {
    requestIds: true,
    questionIds: true,
    plain: true,
    post: async (entry) => {
      await delay.promise
      return post(entry)
    },
    failed: refused,
    recoverLine: (intent) => {
      const recovered = recoverBotItemLineAnswer(stored, intent)
      if (recovered === null) {
        return false
      }
      stored = recovered
      return true
    },
    returnText: (text, entry) => returned(botItemRefusedReplyText(entry.intent, text, stored)),
    refresh: vi.fn()
  })
  sendBotItemLineAnswer(first, 0, typed, (text, paths, ...rest) =>
    queue.send(text, paths ?? [], first.askId, ...rest)
  )
  await Promise.resolve()
  const second = ask()
  delay.resolve()
  await vi.waitFor(() =>
    expect(refused).toHaveBeenCalledWith(expect.objectContaining({ code: 'item_changed' }), true)
  )
  expect(returned).not.toHaveBeenCalled()
  expect(waiting()).toMatchObject({ askId: second.askId, answers: [null, null] })
  expect(store.owedMail(0).mails).toHaveLength(0)
  expect(readBotItemHeldAnswers(first.shape, stored)).toEqual([typed, draft])
  // Success elsewhere clears only the acknowledged slot.
  const after = botItemHeldAnswersAfterDelivery(stored, {
    ...first,
    answers: ['Tuesday', null],
    line: { index: 0, answer: typed }
  })
  expect(readBotItemHeldAnswers(first.shape, after)).toEqual([null, draft])
})

it('does not accept a line without an ask, or as a plain or skipping reply', () => {
  const params = { item: 'example', text: 'answer', questionLine: 0 }
  for (const extra of [
    {},
    { questionId: 'e1', plain: true },
    { questionId: 'e1', skipped: [1] },
    { questionId: 'e1', questionLine: -1 }
  ]) {
    expect(BotItemsOwnerComment.safeParse({ ...params, ...extra }).success).toBe(false)
  }
})

it('does not erase a new attachment or overwrite a conflicting draft with identical words', () => {
  const { first } = fixture()
  const answer = botItemHeldAnswer(
    'See [Image #1]',
    ['sent.png'],
    [{ name: 'review', path: 'review.md' }]
  )
  const changed = botItemHeldAnswer(answer.words, ['new.png'], answer.skills)
  const intent = { ...first, answers: [null, answer.words], line: { index: 1, answer } }
  const stored = writeBotItemHeldAnswers(first.shape, [null, changed])
  expect(botItemHeldAnswersAfterDelivery(stored, intent)).toBe(stored)
  expect(recoverBotItemLineAnswer(stored, intent)).toBeNull()
  expect(readBotItemHeldAnswers(first.shape, recoverBotItemLineAnswer('', intent)!)).toEqual([
    null,
    answer
  ])
})

it('pairs an explicit line ahead of an apparent question heading in its text', () => {
  const { first, store, uid, waiting } = fixture()
  store.ownerComment(
    uid,
    'Which day? → Tuesday',
    owner,
    [],
    undefined,
    'explicit',
    parseBotItemEventId(first.askId)!,
    false,
    [],
    [],
    1
  )
  expect(waiting()?.answers.map(Boolean)).toEqual([false, true])
})
