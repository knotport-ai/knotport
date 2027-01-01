// When this computer was in use: kept only while the owner wants it to be, and gone from the disk, from
// memory and from what was learned with it once they don't, whether or not anything more is learned.
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { AttentionHost } from './attention-host'
import {
  attentionNight,
  HOUR,
  MINUTE,
  question,
  type AttentionNight
} from './attention-night.test-fixture'
import { within } from './attention.test-fixture'

let night: AttentionNight
beforeEach(() => {
  night = attentionNight()
})
afterEach(() => night.dispose())

const kept = (): number =>
  within(night.profile.goals, (db) =>
    Number(
      db.prepare("SELECT COUNT(*) AS count FROM attention_signals WHERE kind = 'present'").get()
        ?.count
    )
  )

it('is written down only while the owner wants it to be, and deleted once they don’t', async () => {
  const host = await night.knowing()
  night.away = false
  await host.tick()
  expect(kept()).toBe(0)
  night.settings = { ...night.settings, presenceHistory: true }
  await host.tick()
  night.now += MINUTE
  await host.tick()
  night.now += 15 * MINUTE
  await host.tick()
  night.away = undefined
  night.now += 15 * MINUTE
  await host.tick()
  expect(kept()).toBe(2)
  night.settings = { ...night.settings, presenceHistory: false }
  await host.tick()
  expect(kept()).toBe(0)
})

/** What stands beside each alert, oldest first: whether its owner was away then. */
const beside = (): unknown[] =>
  within(night.profile.goals, (db) =>
    db
      .prepare('SELECT away FROM attention_alerts ORDER BY at, id')
      .all()
      .map(({ away }) => away)
  )

it('is not written beside an alert either, unless the owner wants it to be', async () => {
  const host = await night.knowing()
  host.went(question('one'), 'phone')
  await host.admits(question('two'))
  await host.tick()
  expect(beside()).toEqual([null, null])

  // One from just before they wanted it is not written down with it.
  night.now += MINUTE
  host.went(question('three'), 'phone')
  night.settings = { ...night.settings, presenceHistory: true }
  night.now += MINUTE
  host.went(question('four'), 'phone')
  await host.tick()
  expect(beside()).toEqual([null, null, null, 1])
})

it.each([
  ['learning', true],
  ['not learning', false]
])('leaves nothing of it once they don’t, while %s', async (_, learning) => {
  night.settings = { ...night.settings, presenceHistory: true }
  night.away = false
  const host = await night.knowing()
  host.went(question('one'), 'banner')
  await host.tick()
  expect(kept()).toBe(1)
  expect(beside()).toEqual([0])
  // One more is only in memory when they change their mind.
  host.went(question('two'), 'banner')
  night.settings = { ...night.settings, presenceHistory: false, learning }
  await host.tick()
  expect(kept()).toBe(0)
  expect(beside()).toEqual(learning ? [null, null] : [null])
})

it('leaves nothing in memory that was noted between two minutes', async () => {
  const host = await night.knowing()
  night.settings = { ...night.settings, presenceHistory: true }
  host.went(question(), 'phone')
  night.settings = { ...night.settings, presenceHistory: false }
  await host.tick()
  expect(beside()).toEqual([null])
})

it('is worked out of the rhythm at once', async () => {
  night.settings = { ...night.settings, presenceHistory: true }
  night.away = false
  const host = night.start()
  await host.tick()
  night.now += 30 * MINUTE
  await host.tick()
  expect((await host.view()).profile?.activeDays).toBe(1)
  night.settings = { ...night.settings, presenceHistory: false }
  night.now += MINUTE
  expect((await host.view()).profile?.activeDays).toBe(0)
})

it.each([
  ['in the same minute', async () => undefined],
  [
    'an hour after learning was turned off',
    async (host: AttentionHost) => {
      night.settings = { ...night.settings, learning: false }
      await host.tick()
      night.now += HOUR
      await host.tick()
    }
  ],
  [
    'with the next start',
    async () => {
      night.settings = { ...night.settings, learning: false }
      return night.restart()
    }
  ]
])('is worked out of it while nothing more is learned, too: %s', async (_, meanwhile) => {
  night.settings = { ...night.settings, presenceHistory: true }
  night.away = false
  const first = night.start()
  await first.tick()
  night.now += 30 * MINUTE
  await first.tick()
  expect(night.store.state().profile?.activeDays).toBe(1)
  const host = (await meanwhile(first)) ?? first
  night.settings = { ...night.settings, learning: false, presenceHistory: false }
  night.now += MINUTE
  await host.tick()
  expect(kept()).toBe(0)
  expect(night.store.state().profile?.activeDays).toBe(0)
  expect((await host.view()).profile?.activeDays).toBe(0)
})

it('leaves the rhythm as it was when none of it came from there', async () => {
  const host = await night.knowing()
  const { profile } = night.store.state()
  night.settings = { ...night.settings, learning: false }
  night.now += HOUR
  await host.tick()
  expect(night.store.state().profile).toEqual(profile)
  expect(host.admits(question())).not.toBe(true)
})

it('goes with everything else that is forgotten', async () => {
  night.settings = { ...night.settings, presenceHistory: true }
  night.away = false
  const host = await night.knowing()
  expect(kept()).toBe(1)
  await host.forget()
  expect(kept()).toBe(0)
})
