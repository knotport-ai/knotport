import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { botItemActivity } from '../../shared/bots/bot-item-activity'
import { botItemEventId } from '../../shared/bots/bot-items'
import { botItemWaitingLine } from '../../shared/bots/bot-item-question-answers'
import {
  botItemExplicitIntentOf,
  groupByBotItemOwnerAction,
  resolveBotItemOwnerActionFromEventData,
  resolveBotItemOwnerActionFromQuestion
} from '../../shared/bots/bot-item-owner-action'
import { deriveKnotportItemColumn } from '../../shared/work-items/task-board-knotport'
import { botItemViewsFromRows } from './bot-item-views'
import { eventViewOf } from './bot-items-rows'
import { BotItemsStore } from './bot-items-store'

const bot = { kind: 'bot', botId: 'author', chatId: 'home' } as const
const owner = { kind: 'owner' } as const
const prompts = ['Which layout?', 'Which theme?']
const questions = prompts.map((prompt) => ({ prompt, options: [{ label: 'A' }, { label: 'B' }] }))
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'pending-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'items.sqlite')
  const open = () => {
    const store = BotItemsStore.open(file)
    cleanup.push(() => store.dispose())
    return store
  }
  const db = open()
  const { uid } = db.add(
    {
      ownerBotId: bot.botId,
      chatId: bot.chatId,
      source: { kind: 'home', title: null },
      title: 'Example',
      status: 'working',
      links: []
    },
    bot
  )
  db.set(uid, { status: 'needs_you', ask: { questions }, intent: 'verify' }, bot)
  const event = db.get(uid)!.questionEvent!
  const reply = (store: BotItemsStore, line: number, requestId: string) =>
    store.ownerComment(uid, 'A', owner, [], 1, requestId, event, false, [], [], line)
  const mirror = (store: BotItemsStore) =>
    store.sharedTaskViews({
      localOwnerBotIds: [bot.botId, 'other'],
      handoffs: [{ originUid: uid, mirrorBotId: 'other', mirrorChatId: 'chat' }]
    })[0]?.question
  const shared = (store: BotItemsStore, line: number) =>
    store.answerSharedQuestion(uid, { expectedBotId: bot.botId, event, line, option: 1 }, owner)
  return { db, uid, event, open, file, reply, mirror, shared }
}

it('opens an unchanged database without writing and repairs stale cleanup definitions', () => {
  const { file, open } = fixture()
  const raw = new DatabaseSync(file)
  try {
    const version = () => raw.prepare('PRAGMA data_version').get()
    const before = version()
    open()
    open()
    expect(version()).toEqual(before)
    const trigger = () =>
      raw
        .prepare("SELECT sql FROM sqlite_schema WHERE name='trg_active_item_links_event_sent'")
        .get()
    const wanted = trigger()
    raw.exec(
      'DROP TRIGGER trg_active_item_links_event_sent; CREATE TRIGGER trg_active_item_links_event_sent AFTER UPDATE ON item_events BEGIN SELECT 1; END'
    )
    open()
    expect(trigger()).toEqual(wanted)
  } finally {
    raw.close()
  }
})

it.each([0, 1])('keeps the original request after answering line %i first', async (first) => {
  const { db, uid, event, open, reply, mirror, shared } = fixture()
  const other = 1 - first
  const id = botItemEventId(event)
  expect(db.needsYou([bot.botId], 2).counts.author).toBe(1)
  const second = open()
  const posted = reply(db, first, 'once')
  expect(reply(second, first, 'once')).toEqual(posted)
  expect(shared(second, first).status).toBe('already_answered')
  expect(db.owedMail(0).mails).toHaveLength(1)
  const store = open()
  expect(store.get(uid)).toMatchObject({ status: 'needs_you', questionEvent: event })
  expect(db.needsYou([bot.botId], 3).counts.author).toBe(1)
  expect(store.list({ botId: bot.botId, statuses: ['needs_you'], limit: 10 }).items).toHaveLength(1)
  expect(store.chatActivityItems(bot.botId, 3)[0]).toMatchObject({
    questions: 1,
    ownerActionIntent: 'verify',
    ownerActionPrompt: prompts[other]
  })
  expect(mirror(store)).toMatchObject({
    event,
    waiting: true,
    intent: 'verify',
    lines: prompts.map((_, i) => ({ answered: i === first }))
  })
  const events = store.events(uid, 0, 50).map(eventViewOf)
  for (const summary of [true, false]) {
    const rows = store.viewRows([uid], !summary)
    const [item] = await botItemViewsFromRows(
      {
        join: {
          readLinkedWorkers: async () => new Map(),
          linkView: () => {
            throw new Error('unexpected link')
          }
        },
        bots: () => [],
        owningChat: () => ({ id: 'home', kind: 'home', title: null })
      },
      rows.items,
      rows,
      summary
    )
    const question = item!.question!
    expect(deriveKnotportItemColumn({ ...item!, waitsOnPr: false }, 3)).toBe('needs-you')
    expect(question.eventId).toBe(id)
    expect(question.decisions?.map((d) => d.question)).toEqual([prompts[other]])
    expect(question.text).not.toContain(prompts[first])
    expect(
      groupByBotItemOwnerAction(
        [question],
        (q) => resolveBotItemOwnerActionFromQuestion(q).intent
      )[0]?.group
    ).toBe('verify')
    for (const loaded of [[], events]) {
      expect(botItemWaitingLine(item!, loaded)).toMatchObject({
        eventId: id,
        id: `${id}:${other}`,
        line: prompts[other]
      })
    }
    const entry = botItemActivity(item!, events).find((e) => e.kind === 'comment' && e.waiting)
    expect(entry).toMatchObject({
      event: { id },
      answers: first === 0 ? [expect.anything(), null] : [null, expect.anything()]
    })
  }
  expect(shared(second, other).status).toBe('answered')
  expect(shared(db, other).status).toBe('already_answered')
  expect(db.owedMail(0).mails).toHaveLength(2)
  const done = open()
  expect(done.get(uid)).toMatchObject({ status: 'working', questionEvent: null })
  expect(done.needsYou([bot.botId], 4).counts).toEqual({})
  expect(mirror(done)?.waiting).toBe(false)
  expect(done.viewRows([uid], true).waitingAsks[uid]).toBeUndefined()
})

it('keeps a shared partial answer pending and rejects stale or duplicate direct replies', () => {
  const { db, uid, shared, reply, open } = fixture()
  expect(shared(db, 1).status).toBe('answered')
  expect(open().get(uid)?.status).toBe('needs_you')
  expect(() => reply(db, 1, 'again')).toThrow()
  db.set(uid, { status: 'needs_you', ask: { questions } }, bot)
  expect(() => reply(db, 0, 'stale')).toThrow()
  expect(() => shared(db, 0)).toThrow()
})

it.each([
  'answer',
  'manual',
  'closed',
  'unrelated',
  'ambiguous',
  'missing',
  'missing-reply',
  'truncated',
  'superseded',
  'moved'
])('reopens only proven old partial answers (%s)', (kind) => {
  const { db, uid, event, reply, file, open } = fixture()
  const comment = reply(db, 0, 'legacy').eventId!
  const raw = new DatabaseSync(file)
  try {
    // Recreate the older write, without relying on the current transition.
    raw.prepare('DELETE FROM item_events WHERE item_uid=? AND id>?').run(uid, comment)
    if (kind === 'ambiguous') {
      raw
        .prepare("UPDATE item_events SET data=json_remove(data,'$.questionLine') WHERE id=?")
        .run(comment)
    }
    const status = kind === 'closed' ? 'done' : 'working'
    const data = {
      from: 'needs_you',
      to: status,
      ...(kind === 'manual' ? {} : { cause: 'answer' })
    }
    const id = raw
      .prepare(
        "INSERT INTO item_events(item_uid,kind,actor,data,action,created_at) VALUES(?,'status',?,?,?,1)"
      )
      .run(
        uid,
        JSON.stringify(owner),
        JSON.stringify(data),
        kind === 'unrelated' ? 0 : comment
      ).lastInsertRowid
    raw
      .prepare('UPDATE items SET status=?, question_event=NULL,last_event_id=? WHERE uid=?')
      .run(status, id, uid)
    if (kind === 'missing') {
      raw
        .prepare("DELETE FROM item_events WHERE item_uid=? AND kind='status' AND id<?")
        .run(uid, comment)
    } else if (kind === 'missing-reply') {
      raw.prepare("UPDATE item_events SET data=json_remove(data,'$.text') WHERE id=?").run(comment)
    } else if (kind === 'truncated') {
      raw.prepare("DELETE FROM item_events WHERE item_uid=? AND kind='made'").run(uid)
    } else if (kind === 'superseded') {
      const next = raw
        .prepare(
          'INSERT INTO item_events(item_uid,kind,actor,data,action,created_at) SELECT item_uid,kind,actor,data,action,2 FROM item_events WHERE id=?'
        )
        .run(event).lastInsertRowid
      raw.prepare('UPDATE items SET last_event_id=? WHERE uid=?').run(next, uid)
    } else if (kind === 'moved') {
      db.ownerStatus({ uids: [uid], to: 'planned' }, owner)
      db.ownerStatus({ uids: [uid], to: 'working' }, owner)
    }
    const prior = raw.prepare('SELECT * FROM item_events ORDER BY id').all()
    const before = db.get(uid)
    raw.exec('BEGIN IMMEDIATE')
    try {
      expect(open().get(uid)).toEqual(before)
    } finally {
      raw.exec('ROLLBACK')
    }
    const store = open()
    expect(store.get(uid)).toMatchObject(
      kind === 'answer'
        ? { status: 'needs_you', questionEvent: event }
        : { status, questionEvent: null }
    )
    expect(raw.prepare('SELECT * FROM item_events ORDER BY id').all()).toEqual(prior)
    if (kind !== 'answer') {
      expect(store.get(uid)).toEqual(before)
    }
    if (kind === 'answer') {
      expect(store.chatActivityItems(bot.botId, 3)[0]).toMatchObject({
        questions: 1,
        ownerActionPrompt: prompts[1]
      })
      reply(store, 1, 'last')
      expect(open().get(uid)?.status).toBe('working')
    }
  } finally {
    raw.close()
  }
})

it.each([
  ['Try the completed feature.', 'verify'],
  ['\u65b0\u529f\u80fd\u5df2\u5b8c\u6210\uff0c\u8bf7\u8bd5\u8bd5\u3002', 'verify'],
  ['Which layout should we use?', 'decision'],
  ['The export is complete. Which version should we keep?', 'decision'],
  ['Please verify the result. Which version should we keep?', null],
  ['\u9009\u84dd\u8272\u8fd8\u662f\u7eff\u8272\uff1f', 'decision'],
  ['\u5df2\u5b8c\u6210\uff0c\u9009\u84dd\u8272\u8fd8\u662f\u7eff\u8272\uff1f', 'decision'],
  ['The report is complete.', null],
  ['Try again later.', null],
  ['Try to complete the setup tomorrow.', null],
  ['\u5df2\u5b8c\u6210\u3002', null]
] as const)('classifies untyped prose and buttonless asks consistently: %s', (text, intent) => {
  const { db, uid } = fixture()
  for (const input of [
    { comment: text },
    { ask: { questions: [{ prompt: text, options: [] }] } }
  ]) {
    db.set(uid, { status: 'needs_you', ...input }, bot)
    const data = db.viewRows([uid]).questions[uid]!.data
    expect(botItemExplicitIntentOf(data)).toBe(intent)
    const legacy = 'ask' in input ? { ask: input.ask } : { text }
    expect(resolveBotItemOwnerActionFromEventData(legacy).intent).toBe(intent)
    expect(db.chatActivityItems(bot.botId, 4)[0]?.ownerActionIntent ?? null).toBe(intent)
  }
})

it('persists the supplied intent ahead of conflicting cues and uses context only for untyped checks', () => {
  const { db, uid, open } = fixture()
  const check = {
    context: 'The export is complete.',
    questions: [{ prompt: 'Try it out.', options: [] }]
  }
  db.set(uid, { status: 'needs_you', ask: check }, bot)
  expect(botItemExplicitIntentOf(db.viewRows([uid]).questions[uid]!.data)).toBe('verify')
  db.set(uid, { status: 'needs_you', ask: { ...check, intent: 'decision' }, intent: 'verify' }, bot)
  const store = open()
  const data = store.viewRows([uid]).questions[uid]!.data
  expect(botItemExplicitIntentOf(data)).toBe('decision')
  expect(store.chatActivityItems(bot.botId, 4)[0]?.ownerActionIntent).toBe('decision')
})

it.each(['working', 'planned', 'done'] as const)(
  'does not reopen an intentional move to %s',
  (to) => {
    const { db, uid, reply, open } = fixture()
    reply(db, 1, 'first')
    db.ownerStatus({ uids: [uid], to }, owner)
    const store = open()
    expect(store.get(uid)).toMatchObject({ status: to, questionEvent: null })
    expect(store.viewRows([uid], true).waitingAsks[uid]).toBeUndefined()
    expect(() => reply(store, 0, 'late')).toThrow()
  }
)

it('ignores legacy peer question pointers without rewriting history or accepting stale answers', () => {
  const { db, file, uid, event, mirror, shared } = fixture()
  const raw = new DatabaseSync(file)
  try {
    raw
      .prepare('UPDATE item_events SET data=? WHERE id=?')
      .run(
        JSON.stringify({ purpose: 'question', botMailId: 'old', text: 'Question from A' }),
        event
      )
    expect(db.get(uid)).toMatchObject({ status: 'working', questionEvent: null })
    expect(db.needsYou([bot.botId], Date.now()).counts).toEqual({})
    expect(db.list({ botId: bot.botId, statuses: ['working'], limit: 10 }).counts).toEqual({
      working: 1
    })
    expect(db.viewRows([uid]).questions[uid]).toBeUndefined()
    expect(db.resolveTaskLinks([1], { allowedBotIds: [bot.botId] })['1']?.status).toBe('working')
    expect(() => db.ownerComment(uid, 'Answer', owner, [], 2, 'stale', event)).toThrow()
    expect(db.chatActivityItems(bot.botId, Date.now())[0]?.status).toBe('working')
    expect(mirror(db)).toBeUndefined()
    expect(() => shared(db, 0)).toThrow()
    expect(raw.prepare('SELECT status FROM items WHERE uid=?').get(uid)?.status).toBe('needs_you')
  } finally {
    raw.close()
  }
})
