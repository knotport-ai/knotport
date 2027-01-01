import { existsSync, readFileSync, rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import { at, DAY_MS, dayAfter, steadyDays } from '../../shared/attention/rhythm.test-fixture'
import { GoalDraftSchema } from '../../shared/bots/bot-goals'
import { sqliteSchemaAccess } from '../sqlite/sqlite-schema-write-floor'
import { GoalStore } from '../bots/goals/goal-store'
import { madeGoal } from '../bots/goals/goal-store.test-fixture'
import type { PastAlert } from '../../shared/attention/attention-replay'
import type { HeldAlert } from './attention-alert'
import { ownerProfile, within, type OwnerProfile } from './attention.test-fixture'
import { AttentionStore } from './attention-store'

const ZONE = 'Asia/Riyadh'
const MINUTE = 60_000
const FIRST_DAY = '2026-01-05'
const DESKTOP = { desktop: true, phone: false }
const PHONE = { desktop: false, phone: true }
const EVERYWHERE = { desktop: true, phone: true }
const NOWHERE = { desktop: false, phone: false }
const TABLES = [
  'attention_holds',
  'attention_wakes',
  'attention_alerts',
  'attention_signals',
  'attention_rhythm'
]

let profile: OwnerProfile
let store: AttentionStore
beforeEach(() => {
  profile = ownerProfile()
  store = AttentionStore.open(profile.goals)
})
afterEach(() => {
  store.dispose()
  rmSync(profile.folder, { recursive: true, force: true })
})

const reopen = (): void => {
  store.dispose()
  store = AttentionStore.open(profile.goals)
}

/** Types from 08:00 until 23:30 on each of `days` days. */
function keepsHours(days: number, from = FIRST_DAY, zone = ZONE): void {
  profile.typed(
    steadyDays({ timeZone: zone, from, days, wake: '08:00', sleep: '23:30' }).map(
      (moment) => moment.at
    )
  )
}

function catchUp(now: number, zone = ZONE) {
  while (store.learn(profile.files, zone, now)) {
    // Another page.
  }
  return store.reckon(zone, now)
}

const count = (table: string): number =>
  within(profile.goals, (db) =>
    Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count)
  )

const held = (id: string, over: Partial<HeldAlert> = {}): HeldAlert => ({
  id,
  version: 1,
  category: 'questions',
  blocking: 'soft',
  to: { desktop: true, phone: true },
  reason: 'asleep',
  title: `About ${id}`,
  target: { notificationId: id },
  heldAt: 1_000,
  releaseAt: 9_000,
  ...over
})

/** Puts these on a card, as they are given out when a night ends. */
const gives = (ids: string[], now = 10, seen = false, beside: number[] = []) =>
  store.giveOut(ids, { reason: 'asleep', seen, beside }, profile.files.items, now)

describe('the tables', () => {
  it('are added to a file an earlier version made, which may go on writing it', () => {
    store.dispose()
    within(profile.goals, (db) => {
      db.exec(TABLES.map((table) => `DROP TABLE ${table};`).join(' '))
      db.exec('PRAGMA user_version = 3')
    })
    const floor = (): unknown =>
      within(
        profile.goals,
        (db) => db.prepare("SELECT value FROM schema_meta WHERE key = 'write_floor'").get()?.value
      )
    const before = floor()
    store = AttentionStore.open(profile.goals)
    expect(store.state()).toEqual({ learnFrom: 0, profile: null, waiting: [], wakes: [] })
    expect(floor()).toBe(before)
    expect(within(profile.goals, (db) => sqliteSchemaAccess(db, 3))).toBe('newer')
  })

  /** What was under way as the app closed: one that waits for both ways out, one that waits for the phones,
   *  and a card with its push still to go. */
  function underWay(): ReturnType<AttentionStore['state']> {
    store.hold(held('carded'))
    const { id: wake } = gives(['carded']).wake!
    store.hold(held('one', { detail: 'Before', deadlineAt: 8_000 }))
    store.hold(held('two', { to: PHONE, heldAt: 2_000 }))
    store.delivered([{ by: 'desktop', wake }])
    return store.state()
  }

  it.each([
    ['knows not since when somebody has an alert', ['attention_holds DROP COLUMN announced_at']],
    [
      'knows that only of a card',
      [
        'attention_holds DROP COLUMN announced_at',
        'attention_wakes ADD COLUMN announced INTEGER NOT NULL DEFAULT 0'
      ]
    ],
    ['knows it of both', ['attention_wakes ADD COLUMN announced INTEGER NOT NULL DEFAULT 0']]
  ])('are completed, with all that is in them, in a preview’s file that %s', (_, changes) => {
    const before = underWay()
    store.dispose()
    const file = (): unknown =>
      within(profile.goals, (db) => ({
        floor: db.prepare("SELECT value FROM schema_meta WHERE key = 'write_floor'").get()?.value,
        access: [3, 4].map((version) => sqliteSchemaAccess(db, version))
      }))
    const made = file()
    within(profile.goals, (db) => {
      db.exec(changes.map((change) => `ALTER TABLE ${change};`).join(' '))
      db.exec('PRAGMA user_version = 4')
    })
    store = AttentionStore.open(profile.goals)
    reopen()
    expect(store.state()).toEqual(before)
    expect(file()).toEqual(made)

    const wake = before.wakes[0]!.id
    store.delivered([
      { alert: { id: 'one', version: 1 }, announcedAt: 3_000 },
      { by: 'desktop', alert: { id: 'one', version: 1 } },
      { alert: { id: 'carded', version: 1 }, announcedAt: 4_000 },
      { by: 'phone', wake }
    ])
    store.hold(held('three', { announcedAt: 5_000 }))
    reopen()
    expect(store.state()).toMatchObject({
      waiting: [
        { id: 'one', to: PHONE, announcedAt: 3_000 },
        { id: 'three', announcedAt: 5_000 },
        { id: 'two', to: PHONE }
      ],
      wakes: [{ id: wake, due: NOWHERE, alerts: [{ id: 'carded', announcedAt: 4_000 }] }]
    })
    expect(gives(['one', 'two'], 11, false, [wake]).wake).toMatchObject({
      alerts: [{ id: 'one', announcedAt: 3_000 }, { id: 'two' }]
    })
    store.settle([
      { id: 'one', version: 1 },
      { id: 'two', version: 1 },
      { id: 'three', version: 1 }
    ])
    store.close(wake)
    expect(store.state()).toMatchObject({ waiting: [], wakes: [] })
  })

  it('are opened by whichever store comes first, and shared', () => {
    const goals = GoalStore.open(profile.goals)
    store.hold(held('one'))
    goals.dispose()
    reopen()
    expect(store.state().waiting.map(({ id }) => id)).toEqual(['one'])
  })
})

describe('what is learned', () => {
  const NOW = at(ZONE, dayAfter(FIRST_DAY, 40), '12:00')

  it('is the night between the owner’s days, kept over a restart', () => {
    keepsHours(40)
    const learned = catchUp(NOW)
    expect(learned.activeDays).toBe(40)
    expect(learned.sleep.weekday.confidence).toBe('high')
    // 23:30 to 08:00, a quarter hour in from each end.
    expect(learned.sleep.weekday.window).toMatchObject({ from: -15, to: 7 * 60 + 45 })
    reopen()
    expect(store.state().profile).toEqual(learned)
  })

  it('counts nothing twice, however often it is read', () => {
    keepsHours(10)
    catchUp(NOW)
    const before = within(profile.goals, (db) =>
      db.prepare('SELECT * FROM attention_signals ORDER BY kind, slot').all()
    )
    catchUp(NOW + 30 * MINUTE)
    reopen()
    catchUp(NOW + 60 * MINUTE)
    expect(
      within(profile.goals, (db) =>
        db.prepare('SELECT * FROM attention_signals ORDER BY kind, slot').all()
      )
    ).toEqual(before)
  })

  it('outlives two months away, and lets go only of what is older than the last days here', () => {
    keepsHours(40)
    const before = catchUp(NOW)
    const back = at(ZONE, dayAfter(FIRST_DAY, 100), '12:00')
    const after = catchUp(back)
    expect(after.activeDays).toBe(40)
    expect(after.sleep).toEqual(before.sleep)

    keepsHours(1, dayAfter(FIRST_DAY, 110))
    expect(catchUp(at(ZONE, dayAfter(FIRST_DAY, 111), '12:00')).activeDays).toBe(21)
  })

  it('is half believed for a while once this computer moves to another zone', () => {
    keepsHours(40)
    expect(catchUp(NOW).zoneShifted).toBe(false)
    const moved = catchUp(NOW + DAY_MS, 'America/New_York')
    expect(moved.zoneShifted).toBe(true)
    expect(moved.sleep.weekday.confidence).toBe('low')
    // The clock they kept before stays the one they kept then.
    expect(moved.sleep.weekday.window).toMatchObject({ from: -15, to: 7 * 60 + 45 })
  })

  it('leaves presence out until it is kept, by the quarter hour, and deletes it when it is not', () => {
    const noon = at(ZONE, FIRST_DAY, '12:00')
    store.notePresence(ZONE, noon + 4 * MINUTE)
    store.notePresence(ZONE, noon + 14 * MINUTE)
    store.notePresence(ZONE, noon + 16 * MINUTE)
    expect(
      within(profile.goals, (db) => db.prepare('SELECT * FROM attention_signals').all())
    ).toEqual([
      { kind: 'present', slot: noon / (5 * MINUTE), offset: 180, count: 1 },
      { kind: 'present', slot: noon / (5 * MINUTE) + 3, offset: 180, count: 1 }
    ])
    expect(store.reckon(ZONE, NOW).activeDays).toBe(1)
    store.recordAlerts(
      [true, false].map((away) => ({ at: noon, category: 'updates', blocking: 'note', away }))
    )
    expect(store.forgetPresence(ZONE, NOW)?.activeDays).toBe(0)
    expect(store.state().profile?.activeDays).toBe(0)
    expect(count('attention_signals')).toBe(0)
    expect(
      within(profile.goals, (db) => db.prepare('SELECT away FROM attention_alerts').all())
    ).toEqual([{ away: null }, { away: null }])
  })
})

describe('forgetting', () => {
  const NOW = at(ZONE, dayAfter(FIRST_DAY, 40), '12:00')
  /** What the file and its log hold, as anyone with the disk could read it. */
  const onDisk = (): string =>
    ['', '-wal']
      .map((end) => profile.goals + end)
      .filter((path) => existsSync(path))
      .map((path) => readFileSync(path, 'latin1'))
      .join('')

  it('deletes what was learned from the file itself, and learns only from then on', () => {
    keepsHours(40)
    profile.wrote(NOW - DAY_MS, 'account-friend')
    store.recordPastAlerts(profile.files, ZONE, NOW)
    catchUp(NOW)
    expect(count('attention_signals')).toBeGreaterThan(0)
    expect(count('attention_alerts')).toBe(1)
    expect(onDisk()).toContain('"activeDays":40')

    store.forgetLearned(NOW)
    expect(count('attention_signals')).toBe(0)
    expect(count('attention_alerts')).toBe(0)
    expect(onDisk()).not.toContain('"activeDays"')
    expect(store.state()).toMatchObject({ learnFrom: NOW, profile: null })

    // The same history is still on this computer, and none of it is learned again.
    expect(catchUp(NOW + MINUTE).activeDays).toBe(0)
    store.recordPastAlerts(profile.files, ZONE, NOW + MINUTE)
    expect(count('attention_alerts')).toBe(0)
    keepsHours(1, dayAfter(FIRST_DAY, 41))
    expect(catchUp(NOW + 2 * DAY_MS).activeDays).toBe(1)
  })

  it('keeps what waits for the owner', () => {
    store.hold(held('one'))
    store.hold(held('two'))
    gives(['two'], NOW)
    store.forgetLearned(NOW)
    const { waiting, wakes } = store.state()
    expect(waiting.map(({ id }) => id)).toEqual(['one'])
    expect(wakes.flatMap(({ alerts }) => alerts.map(({ id }) => id))).toEqual(['two'])
  })
})

describe('the alerts it counts', () => {
  const NOW = at(ZONE, dayAfter(FIRST_DAY, 40), '12:00')
  const NIGHT = at(ZONE, dayAfter(FIRST_DAY, 39), '03:00')

  it('takes those from before once, and shows what would have waited', () => {
    keepsHours(40)
    profile.wrote(NIGHT, 'account-friend')
    profile.wrote(NIGHT + 9 * 60 * MINUTE, 'account-friend')
    store.recordPastAlerts(profile.files, ZONE, NOW)
    store.recordPastAlerts(profile.files, ZONE, NOW)
    catchUp(NOW)
    expect(store.preview(ATTENTION_SETTINGS_DEFAULTS, ZONE, 14, NOW)).toMatchObject({
      days: 14,
      alerts: 2,
      asleep: 1,
      held: 1
    })
  })

  it('keeps a month of them', () => {
    const counted = { category: 'updates', blocking: 'note', away: true, held: false } as const
    store.recordAlerts([
      { ...counted, at: NOW - 31 * DAY_MS },
      { ...counted, at: NOW - 29 * DAY_MS },
      { ...counted, at: NOW, away: undefined }
    ])
    store.reckon(ZONE, NOW)
    expect(count('attention_alerts')).toBe(2)
  })

  it('writes down what an alert was about, never what it said', () => {
    store.recordAlerts([
      {
        at: NOW,
        category: 'questions',
        blocking: 'soft',
        deadlineAt: NOW + DAY_MS,
        tellBy: NOW + 2 * MINUTE,
        ownerAsked: true,
        quietUntil: NOW + MINUTE,
        held: true
      }
    ])
    expect(
      within(profile.goals, (db) => db.prepare('SELECT * FROM attention_alerts').all())
    ).toEqual([
      {
        id: 1,
        at: NOW,
        category: 'questions',
        blocking: 'soft',
        deadline_at: NOW + DAY_MS,
        tell_by: NOW + 2 * MINUTE,
        owner_asked: 1,
        quiet_until: NOW + MINUTE,
        away: null,
        held: 1
      }
    ])
  })

  it('previews them by all that the rules went by then', () => {
    keepsHours(40)
    catchUp(NOW)
    const noon = at(ZONE, dayAfter(FIRST_DAY, 39), '12:00')
    const asked = { at: NIGHT, category: 'questions', blocking: 'soft', away: true } as const
    const kept = (over: Partial<PastAlert>): number => {
      within(profile.goals, (db) => db.exec('DELETE FROM attention_alerts'))
      store.recordAlerts([{ ...asked, ...over }])
      return store.preview(ATTENTION_SETTINGS_DEFAULTS, ZONE, 14, NOW).held
    }
    expect(kept({})).toBe(1)
    expect(kept({ ownerAsked: true })).toBe(0)
    expect(kept({ deadlineAt: NIGHT + DAY_MS })).toBe(1)
    expect(kept({ deadlineAt: NIGHT + DAY_MS, tellBy: NIGHT })).toBe(0)
    expect(kept({ category: 'approvals', blocking: 'hard' })).toBe(0)
    expect(kept({ at: noon })).toBe(0)
    expect(kept({ at: noon, quietUntil: noon + MINUTE })).toBe(1)
  })
})

it('reads the quiet hours of running goals only', () => {
  const goals = GoalStore.open(profile.goals)
  const quiet = { from: '13:00', to: '15:00' }
  const withQuiet = (botId: string, hours: typeof quiet | null) =>
    madeGoal(goals, {
      botId,
      draft: GoalDraftSchema.parse({
        title: 'Watch releases',
        intent: 'Say when a release is blocked.',
        cadence: { quiet: hours }
      })
    })
  withQuiet('one', quiet)
  withQuiet('one', null)
  const paused = withQuiet('two', quiet)
  goals.dispose()
  within(profile.goals, (db) =>
    db.prepare("UPDATE goals SET status = 'paused' WHERE id = ?").run(paused.id)
  )
  expect(store.quietHours()).toHaveLength(2)
  expect(store.quietHours()).toEqual(
    expect.arrayContaining([
      { botId: 'one', quiet },
      { botId: 'one', quiet: null }
    ])
  )
})

describe('what waits', () => {
  it('is kept once under its id, said anew, and first held when it first came', () => {
    store.hold(held('one', { detail: 'Before', deadlineAt: 5_000, tellBy: 4_000 }))
    reopen()
    expect(store.state().waiting).toMatchObject([{ deadlineAt: 5_000, tellBy: 4_000 }])
    store.hold(held('one', { title: 'Now', heldAt: 1_000, releaseAt: 7_000 }))
    reopen()
    expect(store.state().waiting).toEqual([held('one', { title: 'Now', releaseAt: 7_000 })])
  })

  it.each([
    ['a window first', DESKTOP, PHONE],
    ['the phones first', PHONE, DESKTOP]
  ])('goes to both once two ways out told of it, %s', (_, first, second) => {
    store.hold(held('one', { to: first }))
    store.hold(held('two', { to: first }))
    store.hold(held('two', { to: second }))
    reopen()
    expect(store.state().waiting.map(({ to }) => to)).toEqual([
      first,
      { desktop: true, phone: true }
    ])
    // What was given out already went its way; its next news goes only its own.
    const { wake } = gives(['one'])
    store.delivered([
      { by: 'desktop', wake: wake!.id },
      { by: 'phone', wake: wake!.id }
    ])
    store.hold(held('one', { to: second }))
    expect(store.state().waiting.find(({ id }) => id === 'one')!.to).toEqual(second)
  })

  it('keeps the way its card has still to go out by when it comes anew', () => {
    store.hold(held('one'))
    const { wake } = gives(['one'])
    store.delivered([{ by: 'desktop', wake: wake!.id }])
    store.hold(held('one', { version: 2, to: DESKTOP, heldAt: 5_000 }))
    expect(store.state()).toMatchObject({ waiting: [{ to: EVERYWHERE, heldAt: 5_000 }], wakes: [] })

    // A card that needed no banner owes nobody one.
    gives(['one'], 20, true)
    store.hold(held('one', { version: 3, to: DESKTOP }))
    expect(store.state().waiting).toMatchObject([{ to: DESKTOP }])
  })

  describe('taken back, as it goes out after all', () => {
    it('leaves the other way out as it waited before', () => {
      const before = held('one', { version: 3, to: PHONE, tellBy: 4_000, announcedAt: 2_000 })
      store.hold(before)
      store.hold(held('one', { version: 5, to: DESKTOP, title: 'Said anew', releaseAt: 7_000 }))
      store.takeBack({ id: 'one', version: 5 }, DESKTOP, { alert: before })
      expect(store.state().waiting).toEqual([before])
      // The very same when the disk never had it.
      store.takeBack({ id: 'one', version: 5 }, DESKTOP, { alert: before })
      expect(store.state().waiting).toEqual([before])
      // Also for the way out of the one that is taken back, which got nowhere yet.
      store.hold(held('one', { version: 5, to: PHONE, title: 'Said anew' }))
      store.takeBack({ id: 'one', version: 5 }, NOWHERE, { alert: before })
      expect(store.state().waiting).toEqual([before])
      // Nor when it had only one of several that came to nothing.
      store.hold(held('one', { version: 5, to: DESKTOP, title: 'Said anew' }))
      store.takeBack({ id: 'one', version: 6 }, DESKTOP, { alert: before })
      expect(store.state().waiting).toEqual([before])
    })

    it.each([
      ['was all it had', ['one']],
      ['has others', ['one', 'two']]
    ])('leaves the card it was on as it was, which %s', (_, ids) => {
      const before = ids.map((id) => held(id, { version: 3, detail: 'Before' }))
      before.forEach((alert) => store.hold(alert))
      const { id: wake } = gives(ids).wake!
      store.delivered([
        { alert: { id: 'one', version: 3 }, announcedAt: 2_000 },
        { by: 'desktop', wake }
      ])
      const { wakes } = store.state()
      expect(wakes).toMatchObject([
        { due: PHONE, alerts: [{ announcedAt: 2_000 }, ...ids.slice(1).map(() => ({}))] }
      ])
      const { alerts, ...card } = wakes[0]!
      store.hold(held('one', { version: 5, to: DESKTOP, heldAt: 5_000 }))
      expect(store.state().waiting).toMatchObject([{ to: EVERYWHERE }])
      store.takeBack({ id: 'one', version: 5 }, DESKTOP, { alert: alerts[0]!, card })
      expect(store.state()).toMatchObject({ waiting: [], wakes })
      expect(store.state().wakes).toEqual(wakes)
    })

    it('goes when it waited for no other way out', () => {
      store.hold(held('one', { version: 5, to: DESKTOP }))
      store.takeBack({ id: 'one', version: 5 }, DESKTOP)
      expect(count('attention_holds')).toBe(0)
    })

    it('touches neither a later one, nor another, nor what is on a card', () => {
      store.hold(held('later', { version: 6 }))
      store.hold(held('other'))
      store.hold(held('carded'))
      gives(['carded'])
      const later = held('later', { version: 4 })
      store.takeBack({ id: 'later', version: 5 }, EVERYWHERE, { alert: later })
      const carded = held('carded', { version: 0 })
      store.takeBack({ id: 'carded', version: 1 }, EVERYWHERE, { alert: carded })
      expect(store.state()).toMatchObject({
        waiting: [{ id: 'later', version: 6, to: EVERYWHERE }, { id: 'other' }],
        wakes: [{ alerts: [{ id: 'carded', to: EVERYWHERE }] }]
      })
    })
  })

  it('is written off only once it went out, alone or by its card’s banner', () => {
    store.hold(held('alone'))
    store.hold(held('carded'))
    const { wake } = gives(['carded'])
    reopen()
    expect(store.state()).toMatchObject({
      waiting: [{ id: 'alone' }],
      wakes: [{ due: EVERYWHERE }]
    })
    // The card holds what is on it, whatever is said to have gone out alone.
    store.delivered(
      (['desktop', 'phone'] as const).flatMap((by) => [
        { by, alert: { id: 'alone', version: 1 } },
        { by, alert: { id: 'carded', version: 1 } },
        { by, wake: wake!.id }
      ])
    )
    reopen()
    expect(store.state()).toMatchObject({
      waiting: [],
      wakes: [{ id: wake!.id, due: NOWHERE, alerts: [{ id: 'carded', to: EVERYWHERE }] }]
    })
  })

  it('waits on for the way out that did not take it, and only for that one', () => {
    store.hold(held('alone'))
    store.hold(held('carded'))
    const { wake } = gives(['carded'])
    store.delivered([
      { by: 'phone', alert: { id: 'alone', version: 1 } },
      { by: 'desktop', wake: wake!.id }
    ])
    reopen()
    expect(store.state()).toMatchObject({
      waiting: [{ id: 'alone', to: DESKTOP }],
      wakes: [{ due: PHONE }]
    })
    store.delivered([{ by: 'desktop', alert: { id: 'alone', version: 1 } }])
    expect(store.state().waiting).toEqual([])
  })

  it('keeps since when somebody has it, also on a card, until it comes anew', () => {
    const alert = { id: 'one', version: 2 }
    const since = (): (number | undefined)[] => {
      const { waiting, wakes } = store.state()
      return [...waiting, ...wakes.flatMap(({ alerts }) => alerts)].map((one) => one.announcedAt)
    }
    store.hold(held('one', { version: 2 }))
    store.hold(held('two'))
    store.delivered([{ alert: { id: 'one', version: 1 }, announcedAt: 2_000 }])
    expect(since()).toEqual([undefined, undefined])
    store.delivered([
      { alert, announcedAt: 3_000 },
      { by: 'desktop', alert }
    ])
    store.delivered([{ alert, announcedAt: 4_000 }])
    reopen()
    expect(store.state().waiting).toEqual([
      held('one', { version: 2, to: PHONE, announcedAt: 3_000 }),
      held('two')
    ])
    expect(gives(['one', 'two']).wake).toMatchObject({
      alerts: [{ announcedAt: 3_000 }, { id: 'two' }]
    })
    // That its banner needs to go one way no more says nothing of who has what is on it.
    store.delivered([{ by: 'desktop', wake: 1 }])
    expect(since()).toEqual([3_000, undefined])
    // What is known only once it is on its card is written all the same.
    store.delivered([{ alert: { id: 'two', version: 1 }, announcedAt: 5_000 }])
    expect(since()).toEqual([3_000, 5_000])
    store.hold(held('one', { version: 3 }))
    expect(since()).toEqual([undefined, 5_000])
  })

  it('is left alone by what is said of an earlier one under its id', () => {
    store.hold(held('one', { version: 5 }))
    store.settle([{ id: 'one', version: 4 }])
    store.delivered([
      { by: 'desktop', alert: { id: 'one', version: 4 } },
      { by: 'phone', alert: { id: 'one', version: 4 } }
    ])
    expect(store.state().waiting).toMatchObject([{ id: 'one', version: 5, to: EVERYWHERE }])
    store.settle([{ id: 'one', version: 5 }])
    expect(store.state().waiting).toEqual([])
  })

  it('goes on one card, and only once', () => {
    store.hold(held('one'))
    store.hold(held('two'))
    store.settle([{ id: 'two', version: 1 }])
    const { wake } = gives(['one', 'two'])
    expect(wake).toMatchObject({ createdAt: 10, reason: 'asleep', due: EVERYWHERE })
    const again = gives(['one', 'two'], 11, false, [wake!.id])
    expect(again).toEqual({ wake: null, gone: [], fewer: [] })
    reopen()
    expect(store.state()).toEqual({
      learnFrom: 0,
      profile: null,
      waiting: [],
      wakes: [{ ...wake, alerts: [held('one')] }]
    })
  })

  it('moves to another card when nobody heard of the first', () => {
    store.hold(held('heard'))
    store.hold(held('unheard'))
    const { id: heard } = gives(['heard']).wake!
    gives(['unheard'], 11)
    const { wake } = gives(['heard', 'unheard'], 12, false, [heard])
    expect(wake).toMatchObject({ createdAt: 12, due: EVERYWHERE, alerts: [{ id: 'unheard' }] })
    expect(store.state().wakes.map(({ id }) => id)).toEqual([heard, wake!.id])
  })

  it('needs no banner when its owner is looking', () => {
    store.hold(held('one'))
    expect(gives(['one'], 10, true).wake).toMatchObject({ due: NOWHERE })
    expect(store.state().wakes).toMatchObject([{ due: NOWHERE }])
  })

  it('leaves no empty card behind, whether settled, closed or held again', () => {
    for (const id of ['one', 'two', 'three']) {
      store.hold(held(id))
      gives([id])
    }
    store.settle([{ id: 'one', version: 1 }])
    expect(store.state().wakes).toHaveLength(2)
    store.hold(held('two'))
    store.close(store.state().wakes[0]!.id)
    expect(store.state()).toMatchObject({ waiting: [{ id: 'two' }], wakes: [] })
    expect(count('attention_holds')).toBe(1)
    expect(count('attention_wakes')).toBe(0)
  })
})
