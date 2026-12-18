import { describe, expect, it } from 'vitest'
import type { ChatTask } from '../../../../../shared/bots/bot-chat-tasks'
import type { DecisionWrite } from '../../../../../shared/bots/bot-decision-state'
import { chatNeedsYouEntries, chatSharedAsks } from './chat-needs-you'
import { coordinatorBot, makeSharedView, specialistBot } from './shared-task.test-fixture'

const SESSION = coordinatorBot.chatSessionId!

function needsYou(uid: string, state: Partial<Extract<ChatTask['state'], { kind: 'needs-you' }>>) {
  return {
    uid,
    number: uid.length,
    title: uid,
    state: { kind: 'needs-you' as const, questions: 1, ...state },
    workerKeys: []
  } satisfies ChatTask
}

const working: ChatTask = {
  uid: 'busy',
  number: 9,
  title: 'busy',
  state: { kind: 'working', with: [] },
  workerKeys: []
}

describe('chatNeedsYouEntries', () => {
  it('orders the chat items by what the owner does with them and counts each item once', () => {
    const verify = needsYou('verify', { intent: 'verify' })
    const accept = needsYou('accept', { intent: 'verify', delivery: true, askId: 'e7' })
    const unknown = needsYou('unknown', {})
    const decide = needsYou('decide', { intent: 'decision' })
    const ask = makeSharedView()
    const sameAsk = { ...makeSharedView(), id: 'reference' }
    const shared = chatSharedAsks([ask, sameAsk], SESSION, new Map())
    expect(shared).toHaveLength(2)
    const entries = chatNeedsYouEntries(
      coordinatorBot,
      [verify, working, accept, unknown, decide],
      shared
    )
    expect(entries.map((entry) => entry.title || entry.number)).toEqual([
      'decide',
      'Push cover branch',
      'verify',
      'accept',
      'unknown'
    ])
    expect(entries.find((entry) => entry.title === 'accept')).toMatchObject({
      intent: 'verify',
      delivery: true,
      ask: 'accept:e7',
      from: null,
      open: { kind: 'item', bot: coordinatorBot, uid: 'accept' }
    })
    expect(entries[1]).toMatchObject({
      from: specialistBot.name,
      open: { kind: 'shared', view: ask }
    })
  })

  it('lists no own items without a bot, and an own item another source names stays one', () => {
    const decide = needsYou('decide', { intent: 'decision' })
    const ownAgain = makeSharedView()
    ownAgain.origin = { ...ownAgain.origin, botId: coordinatorBot.id, uid: 'decide' }
    const shared = chatSharedAsks([ownAgain], SESSION, new Map())
    expect(chatNeedsYouEntries(null, [decide], [])).toEqual([])
    expect(chatNeedsYouEntries(coordinatorBot, [decide], shared)).toHaveLength(1)
  })

  it("keeps the other bots' asks to this chat's open questions", () => {
    const elsewhere = makeSharedView()
    elsewhere.mirror = { ...elsewhere.mirror, chatId: 'other', sessionId: 'other' }
    const answered = makeSharedView({ waiting: false, answered: true })
    const pending = makeSharedView()
    const write: DecisionWrite = {
      uid: 'uid-origin',
      askId: 'e101',
      lines: [0],
      open: [0],
      words: 'Yes'
    }
    expect(chatSharedAsks([elsewhere, answered], SESSION, new Map())).toEqual([])
    expect(
      chatSharedAsks([pending], SESSION, new Map([[`local\u0000${specialistBot.id}`, [write]]]))
    ).toEqual([])
    const delivery = makeSharedView()
    delivery.question = { ...delivery.question!, intent: 'verify', delivery: true }
    expect(chatSharedAsks([delivery], SESSION, new Map())[0]).toMatchObject({
      intent: 'verify',
      delivery: true,
      ask: `${delivery.id}:101`
    })
  })
})
