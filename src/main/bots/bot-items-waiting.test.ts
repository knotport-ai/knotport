import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../sqlite/sync-database'
import { botItemQuestionView } from '../../shared/bots/bot-item-ask'
import { nativeChatBotNoteAskedItems } from '../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'
import { botItemNote } from './bot-item-chat-notes'
import { botItemChangeMail } from './bot-items-mail-text'
import type { BotItemBotActor, BotItemOwnerActor } from './bot-items-input'
import { BOT_ITEMS_MIGRATIONS, migrateBotItems } from './bot-items-schema'
import { BotItemsStore } from './bot-items-store'
import { setNeedsYouInProse } from './bot-items-prose-needs-you.test-fixture'

const BOT: BotItemBotActor = { kind: 'bot', botId: 'bot', chatId: 'home' }
const OWNER: BotItemOwnerActor = { kind: 'owner' }

describe('Waiting items', () => {
  const stores: BotItemsStore[] = []
  afterEach(() => stores.splice(0).forEach((store) => store.dispose()))

  function open(): BotItemsStore {
    const store = BotItemsStore.open(':memory:')
    stores.push(store)
    return store
  }

  function addWorking(store: BotItemsStore): string {
    return store.add(
      {
        ownerBotId: BOT.botId,
        chatId: BOT.chatId,
        source: { kind: 'home', title: null },
        title: 'Ship it',
        status: 'working',
        links: []
      },
      BOT
    ).uid
  }

  function waitText(store: BotItemsStore, uid: string): string | null {
    const item = store.get(uid)!
    const event = item.waitEvent === null ? undefined : store.events(uid, item.waitEvent - 1, 1)[0]
    return item.status === 'waiting' && typeof event?.data.note === 'string'
      ? event.data.note
      : null
  }

  it('keeps an older file’s items and links through the migration that adds Waiting', () => {
    const db = new SyncDatabase(':memory:')
    for (const [step, { sql }] of BOT_ITEMS_MIGRATIONS.slice(0, 3).entries()) {
      db.exec(sql)
      db.exec(`PRAGMA user_version = ${step + 1}`)
    }
    db.exec(`INSERT INTO items (uid, number, owner_bot_id, chat_id, source, title, status, version,
        last_event_id, last_activity_at, created_at, updated_at, others_last_event_id, snoozed_until)
      VALUES ('u1', 7, 'bot', 'home', '{"kind":"home"}', 'Old', 'needs_you', 3, 9, 100, 50, 100, 8, 500)`)
    db.exec(`INSERT INTO item_links VALUES ('u1', 'pr', 'acme/app#1', 2)`)
    expect(migrateBotItems(db)).toBe('current')
    const store = new BotItemsStore(db, false)
    stores.push(store)
    expect(store.get('u1')).toMatchObject({
      number: 7,
      status: 'needs_you',
      snoozedUntil: 500,
      lastEventId: 9,
      waitEvent: null
    })
    expect(store.links('u1')).toEqual([
      { itemUid: 'u1', kind: 'pr', ref: 'acme/app#1', addedEvent: 2 }
    ])
    store.link('u1', [{ kind: 'automation', ref: 'auto-1' }], BOT)
    expect(
      store
        .links('u1')
        .map((link) => link.kind)
        .sort()
    ).toEqual(['automation', 'pr'])
  })

  it('needs what it waits on, keeps it through comments, and ends when its bot starts a worker', () => {
    const store = open()
    const uid = addWorking(store)
    expect(() => store.set(uid, { status: 'waiting' }, BOT)).toThrow(/needs --note/)
    expect(() => store.set(uid, { status: 'waiting', note: 'a\nb' }, BOT)).toThrow(/one line/)
    store.set(uid, { status: 'waiting', note: 'CI on #47193' }, BOT)
    store.comment(uid, 'CI is still running.', BOT)
    expect(waitText(store, uid)).toBe('CI on #47193')
    store.set(uid, { status: 'waiting', note: 'Review on #47193' }, BOT)
    expect(waitText(store, uid)).toBe('Review on #47193')
    store.linkStartedWorker(uid, 'ctx_fix', BOT)
    expect(store.get(uid)).toMatchObject({ status: 'working', waitEvent: null })
  })

  it('keeps Needs you through a worker start while a question is open, and only then', () => {
    const store = open()
    const dispatches = (uid: string) =>
      store
        .links(uid)
        .filter((link) => link.kind === 'dispatch')
        .map((link) => link.ref)
    const asking = addWorking(store)
    const asked = { questions: [{ prompt: 'Merge now?', options: [{ label: 'Yes' }] }] }
    store.set(asking, { status: 'needs_you', ask: asked }, BOT)
    store.linkStartedWorker(asking, 'ctx_review', BOT)
    expect(store.get(asking)!.status).toBe('needs_you')
    expect(dispatches(asking)).toEqual(['ctx_review'])
    store.ownerComment(asking, 'Yes', OWNER)
    expect(store.get(asking)!.status).toBe('working')

    const looking = addWorking(store)
    setNeedsYouInProse(store, looking, 'Have a look.', BOT)
    store.linkStartedWorker(looking, 'ctx_fix', BOT)
    expect(store.get(looking)!.status).toBe('working')

    const planned = addWorking(store)
    store.set(planned, { status: 'planned' }, BOT)
    store.linkStartedWorker(planned, 'ctx_plan', BOT)
    expect(store.get(planned)!.status).toBe('working')
  })

  it('never hides the owner’s open question behind Waiting', () => {
    const store = open()
    const uid = addWorking(store)
    store.set(
      uid,
      { status: 'needs_you', ask: { questions: [{ prompt: 'Which branch?', options: [] }] } },
      BOT
    )
    expect(() => store.set(uid, { status: 'waiting', note: 'CI' }, BOT)).toThrow(/stays Needs you/)
    expect(store.get(uid)!.status).toBe('needs_you')
  })

  it('moves to In progress on its owner’s comment, waking the bot in one mail without unread or Needs you', () => {
    const store = open()
    const uid = addWorking(store)
    store.set(uid, { status: 'waiting', note: 'CI on #389' }, BOT, 100)
    store.markMailSent(store.owedMail(0).mails.flatMap((m) => m.changes.map((c) => c.event.id)))
    const before = store.markFacts(BOT.botId, [uid])[0]!
    const askedBefore = store.needsYou([BOT.botId], 300).counts

    const { eventId } = store.ownerComment(uid, 'How is it going?', OWNER, [], 200)

    expect(store.get(uid)).toMatchObject({ status: 'working', waitEvent: null })
    expect(waitText(store, uid)).toBeNull()
    const [comment, moved] = store.events(uid, eventId! - 1, 2)
    expect(comment).toMatchObject({ kind: 'commented', actor: OWNER, createdAt: 200 })
    expect(moved).toMatchObject({
      kind: 'status',
      actor: OWNER,
      data: { from: 'waiting', to: 'working' },
      createdAt: 200
    })
    expect(moved!.data.cause).toBeUndefined()
    // One write, one mail to the item's chat: the comment and the move it made.
    const { mails } = store.owedMail(0)
    expect(mails).toHaveLength(1)
    expect(mails[0]).toMatchObject({ ownerBotId: BOT.botId, chatId: BOT.chatId })
    expect(mails[0]!.changes.map(({ event }) => event.id)).toEqual([comment!.id, moved!.id])
    const body = botItemChangeMail(mails[0]!.changes)!.body
    expect(body).toContain('commented while it was Waiting, so it is In progress while you answer')
    expect(body).toContain('Waiting again with a fresh note on what it waits on and what wakes you')
    expect(body).not.toContain('Pick a moved item up')
    // The owner's own write marks nothing unseen and asks the owner nothing.
    expect(store.markFacts(BOT.botId, [uid])[0]).toMatchObject({
      status: 'working',
      othersLastEventId: before.othersLastEventId
    })
    expect(store.needsYou([BOT.botId], 300).counts).toEqual(askedBefore)
  })

  it('lands the bot’s next Waiting after the owner’s comment, with its fresh note', () => {
    const store = open()
    const uid = addWorking(store)
    store.set(uid, { status: 'waiting', note: 'CI on #389' }, BOT, 100)
    const { eventId: comment } = store.ownerComment(uid, 'How is it going?', OWNER, [], 200)
    store.comment(uid, 'Two checks left; about ten minutes.', BOT, [], 210)
    store.set(uid, { status: 'waiting', note: 'Last two CI checks on #389' }, BOT, 220)

    const item = store.get(uid)!
    expect(item.status).toBe('waiting')
    expect(item.waitEvent).toBeGreaterThan(comment!)
    expect(waitText(store, uid)).toBe('Last two CI checks on #389')
  })

  it('stays Waiting on another agent’s comment and on an item its owner holds', () => {
    const store = open()
    const uid = addWorking(store)
    store.set(uid, { status: 'waiting', note: 'CI on #389' }, BOT)
    store.comment(uid, 'CI is still running.', BOT)
    expect(waitText(store, uid)).toBe('CI on #389')

    const held = addWorking(store)
    store.set(held, { status: 'waiting', note: 'Deploy of #9' }, BOT)
    store.reassign(held, { kind: 'owner' }, BOT)
    store.ownerComment(held, 'I will take it from here.', OWNER)
    expect(waitText(store, held)).toBe('Deploy of #9')
  })

  it('leaves a shared conversation’s Waiting item to its run on its owner’s comment', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knotport-people-items-'))
    try {
      // Named as a shared conversation's file is: `botItemsPeopleStoreFile`.
      const store = BotItemsStore.open(join(dir, `bot-items-people-${'a'.repeat(64)}.sqlite`))
      stores.push(store)
      const uid = addWorking(store)
      store.set(uid, { status: 'waiting', note: "Waiting on Ada's answer" }, BOT)
      store.ownerComment(uid, 'Ada is out today.', OWNER)
      expect(waitText(store, uid)).toBe("Waiting on Ada's answer")
      stores.splice(stores.indexOf(store), 1)
      store.dispose()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('tells the bot whose teammate woke it', () => {
    const store = open()
    const uid = addWorking(store)
    store.set(uid, { status: 'waiting', note: 'CI on #389' }, BOT)
    store.markMailSent(store.owedMail(0).mails.flatMap((m) => m.changes.map((c) => c.event.id)))
    const teammate: BotItemOwnerActor = {
      kind: 'owner',
      person: { accountId: 'acct-ada', name: 'Ada' }
    }
    store.ownerComment(uid, 'Any news?', teammate)
    expect(store.get(uid)!.status).toBe('working')
    const mail = botItemChangeMail(store.owedMail(0).mails[0]!.changes)!
    expect(mail.body).toContain("Your owner's teammate Ada commented while it was Waiting")
  })

  it('takes back only its own usage-limit wait', () => {
    const store = open()
    const mine = addWorking(store)
    const bots = addWorking(store)
    store.usageLimitWait(mine, 'Claude usage resets Nov 26, 9:00 AM')
    expect(waitText(store, mine)).toBe('Claude usage resets Nov 26, 9:00 AM')
    expect(store.viewRows([mine]).waits[mine]!.data.waitsOn).toBe('time')
    store.set(bots, { status: 'waiting', note: 'Deploy of #9' }, BOT)
    store.usageLimitWait(mine, null)
    store.usageLimitWait(bots, null)
    expect(store.get(mine)!.status).toBe('working')
    expect(waitText(store, bots)).toBe('Deploy of #9')
  })

  it('tells the owner what to fix in plain words, with no command flags', () => {
    const store = open()
    const uid = addWorking(store)
    const owner = { kind: 'owner' as const }
    expect(() => store.ownerStatus({ uids: [uid], to: 'waiting', note: 'a\nb' }, owner)).toThrow(
      /^Keep what it waits on to one line, up to 200 characters\.$/
    )
    expect(() => store.ownerStatus({ uids: [uid], to: 'waiting' }, owner)).toThrow(
      /^Say what it waits on\.$/
    )
  })

  it('persists explicit owner-action intent across store, chatActivityItems, notes, and owner reply lifecycle', () => {
    const store = open()
    const verifyUid = addWorking(store)
    const decisionUid = addWorking(store)
    const legacyUid = addWorking(store)

    expect(() => store.set(verifyUid, { status: 'working', intent: 'verify' }, BOT)).toThrow(
      /--intent goes with --status needs-you/
    )

    const verifyOutcome = store.set(
      verifyUid,
      {
        status: 'needs_you',
        intent: 'verify',
        ask: {
          context: 'Verify sidebar labels in EN and ZH.',
          questions: [
            {
              prompt: 'Does it pass?',
              options: [{ label: 'Pass' }, { label: 'Needs changes' }]
            }
          ]
        }
      },
      BOT,
      1_000
    )
    store.set(
      decisionUid,
      {
        status: 'needs_you',
        intent: 'decision',
        ask: {
          context: 'Two layouts are ready.',
          questions: [
            {
              prompt: 'Which layout should we pick?',
              options: [{ label: 'Compact' }, { label: 'Spacious' }]
            }
          ]
        }
      },
      BOT,
      2_000
    )
    setNeedsYouInProse(store, legacyUid, 'Add the deploy token to the vault.', BOT, 3_000)

    const rows = store.chatActivityItems(BOT.botId, 4_000)
    expect(
      rows.map((row) => ({
        uid: row.uid,
        intent: row.ownerActionIntent ?? null,
        prompt: row.ownerActionPrompt ?? null
      }))
    ).toEqual([
      { uid: legacyUid, intent: null, prompt: 'Add the deploy token to the vault.' },
      { uid: decisionUid, intent: 'decision', prompt: 'Which layout should we pick?' },
      { uid: verifyUid, intent: 'verify', prompt: 'Verify sidebar labels in EN and ZH.' }
    ])

    const viewRows = store.viewRows([verifyUid])
    const verifyQuestion = botItemQuestionView(
      `e${viewRows.questions[verifyUid]!.id}`,
      viewRows.questions[verifyUid]!.data
    )
    expect(verifyQuestion.intent).toBe('verify')

    const verifyEvents = store.events(verifyUid, 0, 10)
    const note = botItemNote(
      `w${verifyOutcome.eventId}`,
      'bot',
      verifyEvents.map((event) => ({ event, item: store.get(verifyUid)! }))
    )
    expect(nativeChatBotNoteAskedItems(note!)).toEqual([
      {
        uid: verifyUid,
        questionId: `e${viewRows.questions[verifyUid]!.id}`,
        intent: 'verify',
        question: 'Verify sidebar labels in EN and ZH.'
      }
    ])

    store.ownerComment(verifyUid, 'Pass', OWNER, [], 5_000)
    expect(store.get(verifyUid)!.status).toBe('working')
  })
})
