import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { at, dayAfter, steadyDays } from '../../../../src/shared/attention/rhythm.test-fixture'
import {
  insert,
  ownerProfile,
  PRIVATE_TEXT,
  type OwnerProfile
} from '../../../../src/main/attention/attention.test-fixture'
import { attentionReport } from './attention-report'
import { readDecisionWaits, readFinishedTurns } from './attention-report-sources'

const ZONE = 'America/New_York'
/** A Monday. New York moves its clocks forward three weeks into what follows. */
const FIRST_DAY = '2026-02-16'
const MINUTE = 60_000

let profile: OwnerProfile
beforeEach(() => {
  profile = ownerProfile()
})
afterEach(() => rmSync(profile.folder, { recursive: true, force: true }))

/** Someone up from 08:00 to 23:30, who gets one question at 03:00 and one at noon every day. */
function lives(days: number): void {
  profile.typed(
    steadyDays({ timeZone: ZONE, from: FIRST_DAY, days, wake: '08:00', sleep: '23:30' }).map(
      (moment) => moment.at
    )
  )
  for (let day = 0; day < days; day++) {
    const night = at(ZONE, dayAfter(FIRST_DAY, day), '03:00')
    const noon = at(ZONE, dayAfter(FIRST_DAY, day), '12:00')
    profile.asked(`night-${day}`, night)
    profile.asked(`noon-${day}`, noon)
    profile.moved(`noon-${day}`, noon + 5 * MINUTE)
    profile.moved(`night-${day}`, noon + 6 * MINUTE)
  }
}

const report = (days: number, after: number) =>
  attentionReport({
    files: profile.files,
    goals: profile.goals,
    timeZone: ZONE,
    days,
    now: at(ZONE, dayAfter(FIRST_DAY, after), '00:00')
  })

it('counts what a known night would have kept back, with the clocks moved in between', () => {
  lives(56)
  profile.decided(at(ZONE, dayAfter(FIRST_DAY, 50), '12:00'), 20 * MINUTE)
  const none = { alerts: 0, held: 0 }
  // The whole of it: totals, and not one hour, day or zone its owner's rhythm could be read from.
  expect(report(14, 56)).toEqual({
    replay: {
      days: 14,
      alerts: 28,
      asleep: 14,
      held: 14,
      byCategory: {
        questions: { alerts: 28, held: 14 },
        approvals: none,
        people: none,
        briefings: none,
        problems: none,
        updates: none
      },
      answerable: 28,
      answeredSoon: 14
    },
    decisions: { decisions: 1, medianMs: 20 * MINUTE, escalations: 0 }
  })
})

it('goes by what was known on each day, so the first weeks keep nothing back', () => {
  lives(28)
  const { replay } = report(28, 28)
  expect(replay.alerts).toBe(56)
  // Nights are believed from the fourth week on; the profile of the last day knows them all.
  expect(replay.held).toBeGreaterThan(0)
  expect(replay.held).toBeLessThanOrEqual(7)
  expect(report(7, 7).replay.held).toBe(0)
})

it('writes nothing, and names nothing it read', () => {
  lives(28)
  const contents = (): Record<string, string> =>
    Object.fromEntries(
      readdirSync(profile.folder, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        // SQLite keeps an index beside a database for as long as someone reads it.
        .filter(({ name }) => !name.endsWith('-shm'))
        .map((entry) => join(entry.parentPath, entry.name))
        .map((path) => [path, readFileSync(path, 'base64')])
        .filter(([, content]) => content !== '')
    )
  const before = contents()
  const made = report(28, 28)
  expect(contents()).toEqual(before)
  expect(JSON.stringify(made)).not.toContain(PRIVATE_TEXT)
})

it('reports on a folder with nothing in it', () => {
  rmSync(profile.folder, { recursive: true, force: true })
  expect(report(28, 28)).toMatchObject({
    replay: { alerts: 0, held: 0 },
    decisions: { decisions: 0, medianMs: null }
  })
})

it('counts a finished turn only in a chat the owner types in', () => {
  const noon = at(ZONE, FIRST_DAY, '12:00')
  profile.typed(noon)
  const turn = { kind: 'turn', root: 1, hidden: 0 }
  insert(profile.files.journal, 'journal_items', [
    { ...turn, session_id: 'chat-1', item_id: 'a', turn_completed_at: noon + 1 },
    { ...turn, session_id: 'chat-1', item_id: 'b', hidden: 1, turn_completed_at: noon + 2 },
    { ...turn, session_id: 'bot-chat', item_id: 'c', turn_completed_at: noon + 3 }
  ])
  expect(
    readFinishedTurns(profile.files.journal, { since: noon, until: noon + 60 * MINUTE })
  ).toEqual([{ at: noon + 1, category: 'updates', blocking: 'note' }])
})

it('tells how long decisions between agents waited', () => {
  const noon = at(ZONE, FIRST_DAY, '12:00')
  profile.decided(noon, MINUTE)
  profile.decided(noon + MINUTE, 3 * MINUTE)
  profile.decided(noon + 2 * MINUTE, 10 * MINUTE)
  expect(
    readDecisionWaits(profile.files.orchestration, { since: noon, until: noon + 60 * MINUTE })
  ).toEqual({
    decisions: 3,
    medianMs: 3 * MINUTE,
    escalations: 0
  })
})
