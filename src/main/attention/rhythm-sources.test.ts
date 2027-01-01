import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QuietHours } from '../../shared/attention/attention-router'
import { at, DAY_MS } from '../../shared/attention/rhythm.test-fixture'
import { GOAL_CADENCE_DEFAULTS } from '../../shared/bots/bot-goal-cadence'
import {
  BotIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema
} from '../../shared/conversations/chat-view'
import type { MessageSnapshot } from '../../shared/conversations/chat-wire'
import { AccountIdSchema, type AccountId } from '../../shared/conversations/people'
import { upsertServerMessageInDb } from '../people/chat/chat-store-message'
import { makeServerMessage } from '../people/chat/chat-store-test-fixtures'
import { readAlertHistory } from './alert-history'
import {
  insert,
  OWNER,
  ownerProfile,
  PRIVATE_TEXT,
  within,
  type OwnerProfile
} from './attention.test-fixture'
import { readRhythmPage, slotCounts, type RhythmSignal } from './rhythm-sources'

const ZONE = 'Asia/Riyadh'
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const NOON = at(ZONE, '2026-03-02', '12:00')

let profile: OwnerProfile
beforeEach(() => {
  profile = ownerProfile()
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(profile.folder, { recursive: true, force: true })
})

const read = (cursors = {}, since = 0) =>
  within(profile.goals, (db) => readRhythmPage(profile.files, db, cursors, since))

const timesOf = (signals: readonly RhythmSignal[], kind: RhythmSignal['kind']): number[] =>
  signals.filter((signal) => signal.kind === kind).map((signal) => signal.at)

describe('what counts as the owner', () => {
  it('is what they typed here or on their own phone, and nothing sent for them', () => {
    profile.typed(NOON)
    profile.typed(NOON + 1, { typedBy: { by: 'device', own: true } })
    profile.typed(NOON + 2, { typedBy: { by: 'device', own: false } })
    profile.typed(NOON + 3, { typedBy: undefined })
    for (const [index, sender] of [
      { from: { bot: 'bot-1' } },
      { origin: 'automation' },
      { asker: { bot: 'bot-1' } },
      { itemOwner: 'bot-1' },
      { memorySource: 'dream' },
      { triggeredBy: { kind: 'schedule' } },
      { automationTaint: true },
      { connectorDelivery: 'mail' },
      { connectorClaim: 'mail' },
      { inheritedContext: true },
      { sentAs: 'bot-1' }
    ].entries()) {
      profile.typed(NOON + 10 + index, sender)
    }
    profile.typed(NOON + 40, {}, { current: 0 })
    profile.typed(NOON + 41, {}, { admitted_personal: 0 })
    profile.typed(NOON + 42, {}, { admission_body_json: '{"typedBy":' })
    profile.typed(NOON + 43, {}, { admission_body_json: null })

    expect(timesOf(read().signals, 'active')).toEqual([NOON, NOON + 1])
  })

  it('is their own messages to people, not those they got', () => {
    profile.wrote(NOON)
    profile.wrote(NOON + MINUTE, 'account-friend')
    profile.wrote(NOON + 2 * MINUTE, OWNER, 'bot')

    expect(timesOf(read().signals, 'active')).toEqual([NOON])
  })

  it('is what they did on items, told apart from what a teammate did for them', () => {
    profile.asked('one', NOON)
    profile.moved('one', NOON + 20 * MINUTE)
    profile.asked('two', NOON + 21 * MINUTE)
    profile.moved('two', NOON + 22 * MINUTE, { kind: 'owner', person: 'account-friend' })
    profile.moved('two', NOON + 23 * MINUTE, { kind: 'bot' })

    const { signals } = read()
    expect(timesOf(signals, 'active')).toEqual([NOON + 20 * MINUTE])
    expect(timesOf(signals, 'asked')).toEqual([NOON, NOON + 21 * MINUTE])
  })

  it('answers a question once, and soon only within half an hour', () => {
    profile.asked('slow', NOON)
    profile.moved('slow', NOON + 31 * MINUTE)
    // Moving the same item again answers nothing.
    profile.moved('slow', NOON + 32 * MINUTE)
    profile.asked('quick', NOON + 60 * MINUTE)
    profile.moved('quick', NOON + 75 * MINUTE)

    const { signals } = read()
    expect(timesOf(signals, 'decided')).toEqual([NOON + 31 * MINUTE, NOON + 75 * MINUTE])
    expect(timesOf(signals, 'answered_soon')).toEqual([NOON + 60 * MINUTE])
  })

  it('is what they said of a proposal, unless its item says so already', () => {
    insert(
      profile.goals,
      'goal_proposals',
      [
        { id: 'alone', item_uid: null },
        { id: 'on-item', item_uid: 'one' }
      ].map((row) => ({ ...row, proposal_key: row.id, state: 'accepted', urgency: 'digest' }))
    )
    insert(
      profile.goals,
      'goal_feedback',
      ['alone', 'on-item'].map((proposal, index) => ({
        goal_id: null,
        proposal_id: proposal,
        kind: 'accepted',
        at: NOON + index
      }))
    )
    const { signals } = read()
    expect(timesOf(signals, 'active')).toEqual([NOON])
    expect(timesOf(signals, 'decided')).toEqual([NOON])
  })
})

describe('reading on', () => {
  it('reads each row once, a page at a time', () => {
    profile.typed(Array.from({ length: 2_100 }, (_, index) => NOON + index))
    const first = read()
    expect(first.signals).toHaveLength(2_000)
    expect(first.more).toBe(true)
    const second = read(first.cursors)
    expect(second.signals).toHaveLength(100)
    expect(second.more).toBe(false)
    expect(read(second.cursors).signals).toEqual([])
  })

  it('leaves out what came before the start asked for', () => {
    profile.typed([NOON - 1, NOON])
    profile.asked('one', NOON - 1)
    profile.wrote(NOON - MINUTE)
    expect(read({}, NOON).signals).toEqual([{ kind: 'active', at: NOON }])
  })

  it('goes on after rows were deleted and their numbers given out again', () => {
    profile.typed([NOON, NOON + 1, NOON + 2])
    profile.wrote(NOON + 3)
    const { cursors } = read()
    within(profile.files.journal, (db) => db.exec('DELETE FROM journal_submission_attempts'))
    within(profile.files.people!.path, (db) => db.exec('DELETE FROM message'))
    // The table is seen while it is short, as it is on the next half hour.
    const short = read(cursors)
    profile.typed(NOON + 10)
    profile.wrote(NOON + 5 * MINUTE)
    expect(timesOf(read(short.cursors).signals, 'active')).toEqual([NOON + 10, NOON + 5 * MINUTE])
  })

  it('keeps the place of a source that is gone or damaged, and reads the others', () => {
    profile.typed(NOON)
    profile.wrote(NOON + MINUTE)
    const { cursors } = read()
    rmSync(profile.files.journal)
    within(profile.files.items, (db) => db.exec('DROP TABLE item_events'))
    profile.wrote(NOON + 2 * MINUTE)
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const next = read(cursors)
    // A database that isn't there yet is nothing to warn of.
    expect(warned.mock.calls).toEqual([[expect.stringContaining('from items')]])
    expect(next.signals).toEqual([{ kind: 'active', at: NOON + 2 * MINUTE }])
    expect(next.cursors).toMatchObject({ journal: cursors.journal, items: cursors.items })
    // Only looked at: a missing database is never made.
    expect(existsSync(profile.files.journal)).toBe(false)
  })
})

it('counts by five minutes, with the clock kept at that time', () => {
  // New York moved its clocks forward on 8 March 2026.
  const before = at('America/New_York', '2026-03-07', '12:00')
  const after = at('America/New_York', '2026-03-09', '12:00')
  const active = [before, before + MINUTE, before + 6 * MINUTE, after]
  expect(
    slotCounts(
      active.map((time) => ({ kind: 'active', at: time })),
      'America/New_York'
    ).map(({ offset, count }) => ({ offset, count }))
  ).toEqual([
    { offset: -300, count: 2 },
    { offset: -300, count: 1 },
    { offset: -240, count: 1 }
  ])
})

describe('alerts from before they were counted', () => {
  const span = { since: NOON, until: NOON + DAY_MS }
  const history = () =>
    within(profile.goals, (db) => readAlertHistory(profile.files, db, span, ZONE))

  it('are the questions, briefings and messages that came, oldest first', () => {
    profile.asked('one', NOON + 5 * MINUTE)
    profile.moved('one', NOON + 12 * MINUTE)
    profile.asked('two', NOON + 30 * MINUTE)
    profile.asked('late', NOON + DAY_MS)
    profile.asked('own', NOON + 31 * MINUTE, { kind: 'owner' })
    profile.wrote(NOON + MINUTE, 'account-friend')
    profile.wrote(NOON + 2 * MINUTE)
    insert(
      profile.goals,
      'goal_rollups',
      [
        { id: 'shown', alerts: 1, delivered_at: NOON + 3 * MINUTE },
        { id: 'silent', alerts: 0, delivered_at: NOON + 4 * MINUTE },
        { id: 'unsent', alerts: 1, delivered_at: null }
      ].map((row) => ({ slot: row.id, card: '{}', ...row }))
    )
    const plain = { ownerAsked: false, quietUntil: null }
    expect(history()).toEqual([
      { at: NOON + MINUTE, category: 'people', blocking: 'note', ownerAsked: false },
      { at: NOON + 3 * MINUTE, category: 'briefings', blocking: 'soft', ...plain },
      {
        at: NOON + 5 * MINUTE,
        category: 'questions',
        blocking: 'soft',
        ...plain,
        answeredAt: NOON + 12 * MINUTE
      },
      {
        at: NOON + 30 * MINUTE,
        category: 'questions',
        blocking: 'soft',
        ...plain,
        answeredAt: null
      }
    ])
  })

  it('leave out only the source that can’t be read', () => {
    profile.wrote(NOON + MINUTE, 'account-friend')
    within(profile.files.items, (db) => db.exec('DROP TABLE item_events'))
    expect(history()).toMatchObject([{ at: NOON + MINUTE, category: 'people', blocking: 'note' }])
  })

  /** A running goal of a bot's with these hours, whose owner may want urgent news at any of them. */
  const goal = (id: string, quiet: QuietHours | null, urgentDuringQuiet = false): void =>
    insert(profile.goals, 'goals', [
      {
        id,
        bot_id: `${id}-bot`,
        kind: 'custom',
        autonomy: 'prep',
        status: 'active',
        cadence: JSON.stringify({ ...GOAL_CADENCE_DEFAULTS, quiet, urgentDuringQuiet })
      }
    ])
  /** What a goal proposed, on this item or in this briefing. */
  const proposal = (goalId: string, over: Record<string, string>, urgency = 'urgent'): void => {
    const id = `${goalId}-${Object.values(over).join()}`
    insert(profile.goals, 'goal_proposals', [
      {
        id,
        proposal_key: id,
        goal_id: goalId,
        state: 'presented',
        urgency,
        ...over
      }
    ])
  }
  const itemOf = (uid: string, owner_bot_id: string, number = 1): void =>
    insert(profile.files.items, 'items', [{ uid, number, owner_bot_id, status: 'needs_you' }])
  const LUNCH = { from: '11:00', to: '13:00' }

  it('say until when their bot kept to hours the owner gave it', () => {
    goal('lunch', LUNCH)
    goal('usual', GOAL_CADENCE_DEFAULTS.quiet)
    itemOf('one', 'lunch-bot')
    itemOf('two', 'usual-bot', 2)
    profile.asked('one', NOON)
    profile.asked('two', NOON + 1)
    profile.asked('one', NOON + 2 * HOUR)
    insert(
      profile.goals,
      'goal_rollups',
      ['lunch-bot', 'usual-bot'].map((bot_id, index) => ({
        id: bot_id,
        bot_id,
        slot: bot_id,
        card: '{}',
        alerts: 1,
        delivered_at: NOON + 2 + index
      }))
    )
    const until = NOON + HOUR
    expect(history().map(({ category, quietUntil }) => [category, quietUntil])).toEqual([
      ['questions', until],
      ['questions', null],
      ['briefings', until],
      ['briefings', null],
      ['questions', null]
    ])
  })

  it('say which urgent proposals the owner wanted to hear of at any hour', () => {
    goal('any', LUNCH, true)
    goal('calm', LUNCH, false)
    proposal('any', { item_uid: 'wanted' })
    proposal('any', { item_uid: 'digest' }, 'digest')
    proposal('calm', { item_uid: 'waits' })
    for (const [index, uid] of ['wanted', 'digest', 'waits', 'other'].entries()) {
      profile.asked(uid, NOON + index)
    }
    // What its item asks later on is news of the work, not the proposal.
    profile.moved('wanted', NOON + 10)
    profile.asked('wanted', NOON + 20)
    expect(history().map(({ at: time, ownerAsked }) => [time - NOON, ownerAsked])).toEqual([
      [0, true],
      [1, false],
      [2, false],
      [3, false],
      [20, false]
    ])
  })

  it('say which briefings brought one of those', () => {
    goal('any', null, true)
    goal('calm', null)
    proposal('any', { rollup_id: 'wanted' })
    proposal('any', { rollup_id: 'digest' }, 'digest')
    proposal('calm', { rollup_id: 'waits' })
    insert(
      profile.goals,
      'goal_rollups',
      ['wanted', 'digest', 'waits'].map((id, index) => ({
        id,
        slot: id,
        card: '{}',
        alerts: 1,
        delivered_at: NOON + index
      }))
    )
    expect(history().map(({ ownerAsked }) => ownerAsked)).toEqual([true, false, false])
  })

  describe('in chats', () => {
    const FRIEND = AccountIdSchema.parse('account-friend')
    type Said = Partial<MessageSnapshot>
    const uuidOf = (name: string): string =>
      `00000000-0000-4000-8000-${createHash('sha256').update(name).digest('hex').slice(0, 12)}`
    const messageId = (name: string): MessageSnapshot['id'] =>
      ServerMessageIdSchema.parse(uuidOf(name))
    let sequence = 0
    /** That many minutes after noon, someone wrote what goes by this id. The chat store keeps it here as it
     *  does what the server sends. */
    const wrote = (sender: AccountId, minutes: number, id: string, over: Said = {}): void => {
      sequence += 1
      within(profile.files.people!.path, (db) =>
        upsertServerMessageInDb(db, {
          ...makeServerMessage(sequence, sender, PRIVATE_TEXT),
          id: messageId(id),
          created_at: new Date(NOON + minutes * MINUTE).toISOString(),
          ...over
        })
      )
    }
    const botWrote = (botId: string, minutes: number, over: Said = {}): void =>
      wrote(AccountIdSchema.parse('account-of-bot'), minutes, `${botId}-${minutes}`, {
        sender_kind: 'bot',
        sender_bot_id: BotIdSchema.parse(botId),
        ...over
      })
    const carries = (metadata: Record<string, unknown>): Said => ({
      metadata: { note: PRIVATE_TEXT, ...metadata }
    })
    const names = (...bots: string[]): Said => ({
      mentions: [
        { kind: 'person', account_id: OWNER, label: PRIVATE_TEXT },
        ...bots.map((bot) => ({
          kind: 'bot' as const,
          bot_id: BotIdSchema.parse(bot),
          label: PRIVATE_TEXT
        }))
      ]
    })
    const replyTo = (id: string): Said => ({ reply_to_message_id: messageId(id) })
    const quoting = (id: string, key = 'message_id'): Said =>
      carries({ quote: { [key]: messageId(id), snippet: PRIVATE_TEXT } })
    const waitedFor = (): boolean[] => history().map(({ ownerAsked }) => ownerAsked === true)

    it('say which answered what the owner wrote within the hour, as a reply or a quote', () => {
      wrote(OWNER, -10, 'asked')
      wrote(FRIEND, -5, 'before', replyTo('asked'))
      wrote(FRIEND, 48, 'quote', quoting('asked'))
      wrote(FRIEND, 49, 'other-quote', quoting('asked', 'messageId'))
      wrote(FRIEND, 50, 'in-time', replyTo('asked'))
      wrote(FRIEND, 51, 'late', replyTo('asked'))
      wrote(FRIEND, 52, 'late-quote', quoting('asked'))
      wrote(FRIEND, 53, 'plain')
      const other = AccountIdSchema.parse('account-other')
      wrote(other, 54, 'aside', replyTo('plain'))
      wrote(other, 55, 'naming', names())
      expect(waitedFor()).toEqual([true, true, true, false, false, false, false, false])
    })

    it('have bots in them, which answer whoever named them last in the same thread', () => {
      const inThread = (id: string): Said => carries({ thread: { id } })
      wrote(OWNER, 0, 'asked', names('scout'))
      botWrote('scout', 1)
      botWrote('clerk', 2)
      botWrote('scout', 3, inThread('one'))
      botWrote('scout', 4, { conversation_id: ConversationIdSchema.parse(uuidOf('chat-2')) })
      wrote(FRIEND, 5, 'theirs', names('scout'))
      botWrote('scout', 6)
      botWrote('scout', 7, replyTo('asked'))
      wrote(OWNER, 8, 'in-thread', { ...names('scout'), ...inThread('one') })
      botWrote('scout', 9, carries({ thread_id: 'one' }))
      botWrote('scout', 10)
      expect(history().map(({ at: time }) => (time - NOON) / MINUTE)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 9, 10
      ])
      expect(waitedFor()).toEqual([true, false, false, false, false, false, true, true, false])
    })

    it('know whom a message names however that was written down', () => {
      profile.wrote(NOON, OWNER, 'person', {
        mentions_json: JSON.stringify([{ kind: 'bot', bot_id: 'scout', label: PRIVATE_TEXT }])
      })
      profile.wrote(NOON + MINUTE, 'account-of-bot', 'bot', { sender_bot_id: 'scout' })
      profile.wrote(NOON + 2 * MINUTE, 'account-of-bot', 'bot', { sender_bot_id: 'clerk' })
      expect(waitedFor()).toEqual([true, false])
    })

    it('leave out what never alerted anyone', () => {
      wrote(FRIEND, 1, 'joined', { kind: 'event' })
      wrote(FRIEND, 2, 'invite', { kind: 'bot_invite_request' })
      wrote(FRIEND, 3, 'old-invite', carries({ event: 'bot_invite_requested' }))
      botWrote('scout', 4, carries({ discussion_id: 'talk' }))
      botWrote('scout', 5, carries({ exclude_from_unread: true }))
      profile.wrote(NOON + 6 * MINUTE, FRIEND, 'person', { server_seq: null })
      profile.wrote(NOON + 7 * MINUTE, OWNER, 'system')
      expect(history()).toEqual([])
      // The owner's own bot is still not the owner.
      profile.wrote(NOON + 8 * MINUTE, OWNER, 'bot')
      expect(history()).toHaveLength(1)
    })

    it('are there though one of them carries what can’t be read', () => {
      const odd = [
        { metadata_json: '{', mentions_json: 'none' },
        { metadata_json: '[]', mentions_json: '["scout"]' }
      ]
      odd.forEach((over, index) =>
        profile.wrote(NOON + (index + 1) * MINUTE, FRIEND, 'person', over)
      )
      wrote(FRIEND, 3, 'plain')
      expect(waitedFor()).toEqual([false, false, false])
    })

    it('give away nothing else that a message carries', () => {
      wrote(OWNER, 0, 'asked', { ...names('scout'), ...carries({ thread: { id: 'one' } }) })
      botWrote('scout', 1, quoting('asked'))
      expect(waitedFor()).toEqual([true])
      expect(JSON.stringify(history())).not.toContain(PRIVATE_TEXT)
    })
  })

  it('come without what goals would say of them while goals can’t be read', () => {
    goal('any', LUNCH, true)
    itemOf('one', 'any-bot')
    proposal('any', { item_uid: 'one' })
    profile.asked('one', NOON)
    const without = [
      readAlertHistory(profile.files, null, span, ZONE),
      within(profile.goals, (db) => {
        db.exec('DROP TABLE goal_proposals')
        vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        return readAlertHistory(profile.files, db, span, ZONE)
      })
    ]
    for (const alerts of without) {
      expect(alerts).toMatchObject([{ at: NOON, ownerAsked: false, quietUntil: null }])
    }
  })
})

describe('what is never read', () => {
  it('is what anyone wrote: every statement names times, kinds and ids alone', () => {
    const offline =
      '../../../config/scripts/diagnostics/attention-replay/attention-report-sources.ts'
    const written = ['rhythm-sources.ts', 'alert-history.ts', offline].map((file) =>
      readFileSync(join(__dirname, file), 'utf8')
    )
    /** Of what a message carries beside its words: the ids it names, and that it alerts nobody. */
    const idsOnly = [
      '$.quote.message_id',
      '$.quote.messageId',
      '$.thread.id',
      '$.threadId',
      '$.thread_id',
      '$.discussion_id',
      '$.exclude_from_unread',
      '$.event'
    ]
    const carried = /CASE WHEN json_valid\((\w+)\) THEN \1 END AS (?:about|named)\b/g
    for (const source of written) {
      const statements = [...source.matchAll(/`[^`]*\bSELECT\b[^`]*`/g)].map(([text]) =>
        text.replace(carried, '')
      )
      for (const statement of statements) {
        const besides = statement.replace(/json_extract\(about, '[^']+'\)|json_each\(named\)/g, '')
        expect(besides).not.toMatch(/\b(about|named)\b/)
      }
      for (const [, path] of source.matchAll(/json_extract\(about, '([^']+)'\)/g)) {
        expect(idsOnly).toContain(path)
      }
      for (const [, path] of source.matchAll(/json_extract\(who\.value, '([^']+)'\)/g)) {
        expect(['$.kind', '$.botId', '$.bot_id']).toContain(path)
      }
      expect(statements.length).toBeGreaterThan(1)
      for (const statement of statements) {
        expect(statement).not.toMatch(/SELECT\s+\*/)
        expect(statement).not.toMatch(
          /\b(body|title|text|subject|question|resolution|payload_json|facts_json|outline_json|mentions_json|metadata_json|card|note)\b/
        )
      }
      expect(source).not.toMatch(/\bfetch\(|node:https?|node:net|WebSocket/)
    }
  })

  it('leaves no word of it in what comes out', () => {
    profile.typed(NOON)
    profile.asked('one', NOON)
    profile.moved('one', NOON + MINUTE)
    profile.wrote(NOON)
    const history = within(profile.goals, (db) =>
      readAlertHistory(profile.files, db, { since: 0, until: NOON + DAY_MS }, 'UTC')
    )
    const page = read()
    expect(page.signals.length).toBeGreaterThan(3)
    expect(JSON.stringify([page, history])).not.toContain(PRIVATE_TEXT)
    for (const signal of page.signals) {
      expect(Object.keys(signal).toSorted()).toEqual(['at', 'kind'])
    }
  })
})
