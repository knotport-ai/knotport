// The owner switches to another profile of theirs: what waits in one is never told or lost for the other.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ATTENTION_SETTINGS_DEFAULTS } from '../../shared/attention/attention-settings'
import type { AttentionHost } from './attention-host'
import {
  answered,
  attentionNight,
  cardIds,
  HOUR,
  MINUTE,
  NOON,
  question,
  type AttentionNight
} from './attention-night.test-fixture'

let night: AttentionNight
let host: AttentionHost

beforeEach(async () => {
  night = attentionNight()
  night.now = NOON
  night.settings = { ...ATTENTION_SETTINGS_DEFAULTS, doNotDisturbUntil: NOON + 2 * HOUR }
  host = night.start()
  await host.tick()
})
afterEach(() => {
  vi.restoreAllMocks()
  night.dispose()
})

it('tells nothing of one profile in another, and all of it once that is back', async () => {
  await host.admits(question('one'))
  const back = night.switchProfile()
  await host.tick()
  await host.admits(question('two'))
  expect(night.store.state().waiting).toMatchObject([{ id: 'two' }])
  night.now = NOON + 2 * HOUR
  await host.tick()
  expect(await cardIds(host)).toEqual(['two'])
  expect(night.wakes()).toHaveLength(1)
  back()
  await host.tick()
  expect(await cardIds(host)).toEqual(['one'])
  expect(night.wakes()).toHaveLength(2)
})

it('takes in nothing of a profile that was left while it was read', async () => {
  await host.admits(question('one'))
  const starting = night.restart()
  const { reached, go } = night.holdsUp('state')
  const ticking = starting.tick()
  await reached
  const back = night.switchProfile()
  // One of the other profile's comes before that read is through.
  expect(await starting.admits(question('two'))).toBe(false)
  go()
  await ticking
  expect(starting.find('one')).toBeUndefined()
  expect(starting.find('two')).toBeDefined()
  back()
  await starting.tick()
  expect(starting.find('one')).toBeDefined()
})

it('sends what could not be put away before the owner switched', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const { reached, fail } = night.holdsUp('hold')
  const waits = host.admits(question('one'))
  await reached
  const back = night.switchProfile()
  await host.tick()
  fail()
  expect(await waits).toBe(true)
  back()
})

describe('a write that one profile was left with, whose answer is lost', () => {
  const phone = { desktop: false, phone: true }
  const desktop = { desktop: true, phone: false }
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it.each([
    ['waits', 'waits'],
    ['waits', 'is on a card'],
    ['is on a card', 'waits'],
    ['is on a card', 'is on a card']
  ])(
    'leaves what %s in that one as it was, and what %s in the other under the same id',
    async (here, there) => {
      await host.admits(question('one', { title: 'Here', to: phone }))
      if (here === 'is on a card') {
        await host.deliverNow()
      }
      const { waiting, wakes } = night.store.state()
      const starting = night.restart()
      const { reached, go } = night.holdsUp('hold')
      const waits = starting.admits(question('one', { title: 'Here again', to: desktop }))
      await reached
      const back = night.switchProfile()
      const other = night.start()
      await other.admits(question('one', { title: 'There', to: phone }))
      if (there === 'is on a card') {
        await other.deliverNow()
      }
      await starting.tick()
      expect(starting.find('one')).toMatchObject({ title: 'There' })
      const before = night.store.state()
      night.losesAnswers('hold')
      go()
      expect(await waits).toBe(true)
      expect(night.store.state()).toMatchObject({ waiting: before.waiting, wakes: before.wakes })
      back()
      await vi.waitFor(() => expect(night.store.state()).toMatchObject({ waiting, wakes }))
      await starting.tick()
      expect(starting.find('one')).toEqual([...waiting, ...wakes.flatMap((wake) => wake.alerts)][0])
    }
  )

  it('says nothing of one of the same id that fails in the other', async () => {
    const { reached, go } = night.holdsUp('hold')
    const here = host.admits(question('one', { title: 'Here', to: desktop }))
    await reached
    const back = night.switchProfile()
    await host.admits(question('one', { title: 'There', to: phone }))
    const { waiting } = night.store.state()
    night.losesAnswers('hold', 2)
    const there = host.admits(question('one', { title: 'There again', to: desktop }))
    go()
    expect(await Promise.all([here, there])).toEqual([true, true])
    await answered()
    expect(night.store.state().waiting).toEqual(waiting)
    expect([host.find('one')]).toEqual(waiting)
    back()
    expect(night.store.state().waiting).toEqual([])
  })

  it.each([1, 2])('is undone before that one is read again, left %d times', async (times) => {
    await host.admits(question('one', { title: 'Here', to: phone }))
    const [one] = night.store.state().waiting
    const written = Promise.withResolvers<void>()
    const answer = Promise.withResolvers<void>()
    night.after.hold = () => {
      delete night.after.hold
      written.resolve()
      return answer.promise
    }
    const waits = host.admits(question('one', { title: 'Here again', to: desktop }))
    await written.promise
    for (let left = 1; left <= times; left++) {
      const back = night.switchProfile()
      await host.admits(question('there'))
      back()
      // Nothing is on its way there from any time but the first and the last.
      void (left < times ? host.card() : host.admits(question('two')))
      await answered()
    }
    // The disk has it by now.
    expect(night.store.state().waiting).toMatchObject([{ title: 'Here again' }])
    answer.reject(new Error('The answer was lost'))
    expect(await waits).toBe(true)
    await host.tick()
    expect(night.store.state().waiting).toMatchObject([one, { id: 'two' }])
    expect(host.find('one')).toEqual(one)
  })
})

it('sends what came for a profile that was left before that was read, and counts it there', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const here = { store: night.store, path: night.path }
  night.switchProfile()
  // It waits in the other profile since longer.
  await night.start().admits(question('one', { title: 'There' }))
  const there = { store: night.store, path: night.path }
  const { waiting } = there.store.state()
  night.now += MINUTE
  Object.assign(night, here)
  const starting = night.start()
  const [reading, readingThere] = [night.holdsUp('state'), night.holdsUp('state')]
  const waits = starting.admits(question('one', { title: 'Here' }))
  await reading.reached
  Object.assign(night, there)
  const card = starting.card()
  await readingThere.reached
  reading.go()
  expect(await waits).toBe(true)
  readingThere.go()
  await card
  expect([starting.find('one')]).toEqual(waiting)
  expect(there.store.state().waiting).toEqual(waiting)
  expect(here.store.state().waiting).toEqual([])
  there.store.dispose()
  Object.assign(night, here)
})

it.each([
  ['no more once it reached its owner', 'sent', []],
  ['while it has reached nobody', 'failed', [{ title: 'Here' }]]
] as const)(
  'leaves what waited in a profile that was left before that was read %s',
  async (_, pushed, left) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const to = { desktop: false, phone: true }
    const here = { store: night.store, path: night.path }
    await host.admits(question('one', { title: 'Here', to }))
    night.switchProfile()
    // It waits in the other profile since longer, too.
    await night.start().admits(question('one', { title: 'There', to }))
    const there = { store: night.store, path: night.path }
    night.now += MINUTE
    Object.assign(night, here)
    const starting = night.start()
    const reading = night.holdsUp('state')
    const again = question('one', { title: 'Here again', to })
    const waits = starting.admits(again)
    await reading.reached
    Object.assign(night, there)
    await starting.tick()
    reading.go()
    expect(await waits).toBe(true)
    starting.went(again, 'phone', Promise.resolve(pushed))
    await answered()
    const { waiting } = there.store.state()
    expect(waiting).toMatchObject([{ title: 'There', to }])
    expect([starting.find('one')]).toEqual(waiting)
    expect(here.store.state().waiting).toMatchObject(left)
    there.store.dispose()
    Object.assign(night, here)
    await starting.tick()
    expect(starting.find('one')?.title).toBe(left[0]?.title)
  }
)

describe('what could not be put away in one profile', () => {
  it.each(['was read', 'could not be read'])(
    'takes nothing from the same alert in another when that %s',
    async (store) => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const here = { store: night.store, path: night.path }
      night.switchProfile()
      // It waits there since longer.
      await night.start().admits(question('one', { title: 'There' }))
      const there = { store: night.store, path: night.path }
      night.now += MINUTE
      Object.assign(night, here)
      const starting = night.start()
      if (store === 'was read') {
        await starting.tick()
        night.broken.add('hold')
      } else {
        night.broken.add('state')
      }
      const alert = question('one', { title: 'Here' })
      expect(await starting.admits(alert)).toBe(true)
      starting.went(alert, 'banner', Promise.resolve('sent'))
      await answered()
      night.broken.clear()
      expect(here.store.state().waiting).toEqual([])

      Object.assign(night, there)
      await starting.tick()
      const { waiting } = there.store.state()
      expect(waiting).toMatchObject([{ title: 'There', to: { desktop: true, phone: true } }])
      expect([starting.find('one')]).toEqual(waiting)
      night.now = NOON + 2 * HOUR
      await starting.tick()
      expect([night.sent, night.pushed]).toMatchObject([[{ body: 'There' }], [{ body: 'There' }]])
      there.store.dispose()
      Object.assign(night, here)
    }
  )
})

it('lets go of what was answered before a profile was read, though the clock was set back for another', async () => {
  await host.admits(question('one'))
  const starting = night.restart()
  night.now -= HOUR
  await starting.admits(question('one', { title: 'Asked again' }))
  const back = night.switchProfile()
  const waits = starting.admits(question('two'))
  starting.settle(({ id }) => id === 'two')
  expect(await waits).toBe(false)
  await starting.tick()
  expect(night.store.state().waiting).toEqual([])
  expect(starting.find('two')).toBeUndefined()
  back()
})

it('neither asks nor learns anything of one store once another profile is the active one', async () => {
  await host.admits(question('one'))
  const calls: string[] = []
  for (const op of ['settleAnswered', 'giveOut', 'delivered']) {
    night.before[op] = () => void calls.push(op)
  }
  let back: () => void = () => undefined
  night.refresh = async () => {
    back = night.switchProfile()
  }
  night.now = NOON + 2 * HOUR
  await expect(host.tick()).rejects.toThrow('Another profile is the active one now')
  expect(calls).toEqual([])
  expect(host.find('one')).toBeUndefined()

  night.refresh = () => Promise.resolve()
  back()
  // This time it is left while its store makes the card.
  night.after.giveOut = () => {
    delete night.after.giveOut
    back = night.switchProfile()
  }
  await expect(host.tick()).rejects.toThrow('Another profile is the active one now')
  expect(host.find('one')).toBeUndefined()
  expect(night.sent).toEqual([])
  back()
  await host.tick()
  expect(await cardIds(host)).toEqual(['one'])
  expect(night.wakes()).toHaveLength(1)
})

it('books what went out only where it waited', async () => {
  await host.admits(question('one'))
  night.now = NOON + 2 * HOUR
  const sent = Promise.withResolvers<'sent'>()
  night.send = (notices, by) => {
    night.gaveOut(notices, by)
    return sent.promise
  }
  const ticking = host.tick()
  await vi.waitFor(() => expect(night.wakes()).toHaveLength(1))

  const back = night.switchProfile()
  night.settings = { ...night.settings, doNotDisturbUntil: NOON + 4 * HOUR }
  await host.admits(question('two'))
  night.now = NOON + 4 * HOUR
  night.send = () => 'failed'
  await host.tick()
  // The card there has the same number, and no banner of its own yet.
  sent.resolve('sent')
  await ticking
  night.send = (notices, by) => {
    night.gaveOut(notices, by)
    return 'sent'
  }
  await host.tick()
  expect(night.wakes()).toMatchObject([
    { body: 'Which one for one?' },
    { body: 'Which one for two?' }
  ])

  back()
  // Not written off, so it is told once more, under the same id.
  await host.tick()
  expect(night.wakes().slice(2)).toMatchObject([{ body: 'Which one for one?' }])
})

it('tries a card that nobody took once more, though another profile’s of that number was shown', async () => {
  await host.admits(question('one'))
  night.now = NOON + 2 * HOUR
  await host.tick()
  expect(night.wakes()).toHaveLength(1)
  const back = night.switchProfile()
  night.settings = { ...night.settings, doNotDisturbUntil: NOON + 4 * HOUR }
  await host.admits(question('two'))
  night.now = NOON + 4 * HOUR
  const { send } = night
  night.send = () => 'failed'
  await host.tick()
  expect(night.store.state().wakes).toMatchObject([{ id: 1 }])
  night.send = send
  night.now += 14 * HOUR
  await host.tick()
  expect(night.wakes().slice(1)).toMatchObject([{ body: 'Which one for two?' }])
  back()
})
