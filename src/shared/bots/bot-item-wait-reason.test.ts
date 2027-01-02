// The Waiting groups: the event that wakes the item, else the kind it was set with, else a timed wake,
// and never its note's words.
import { expect, it } from 'vitest'
import lifecycleCases from '../i18n/locales/bot-item-lifecycle-cases-zh.json'
import { englishTranslate } from '../i18n/english-translate'
import {
  botItemWaitGroupName,
  botItemWaitLine,
  botItemWaitOf,
  groupByBotItemWait
} from './bot-item-wait-reason'
import { makeTestBotItem } from './bot-item.test-fixture'
import type { BotItem, BotItemLinkView } from './bot-items'

const zh = lifecycleCases.botItemLifecycleCases

const groupOf = (wait: BotItem['wait'], links: BotItemLinkView[] = []) =>
  botItemWaitOf(makeTestBotItem(1, { status: 'waiting', wait, links })).group

const wake = (facts: Partial<Extract<BotItemLinkView, { kind: 'automation' }>>) => [
  { kind: 'automation' as const, ref: 'auto-1', name: 'Wake', active: true, ...facts }
]

it.each([
  ['person', 'person', 'Alice is looking at it'],
  ['person', 'person', zh.waitOnPerson],
  ['event', 'event', 'blocked on the nightly build'],
  ['event', 'event', zh.waitOnEvent],
  ['dependency', 'dependency', 'the importer rewrite lands first'],
  ['time', 'scheduled', 'after the 3pm sync'],
  ['time', 'scheduled', 'the release train leaves Friday'],
  ['time', 'scheduled', zh.waitOnTime]
] as const)('groups a wait on %s under %s: %s', (waitsOn, group, text) => {
  expect(groupOf({ text, at: 1, waitsOn })).toBe(group)
})

it.each(["Waiting on Nora's review", 'CI on #9', 'Waiting on #42', 'Usage resets at 14:00'])(
  'puts a wait set without a kind under Other, never guessing from its note: %s',
  (text) => {
    expect(groupOf({ text, at: 1 })).toBe('other')
  }
)

it('groups by the event that wakes it first, and by the kind once no such wake is left', () => {
  const wait = { text: 'The build, then the vendor', at: 1, waitsOn: 'dependency' as const }
  const review = wake({ on: [{ source: 'github', event: 'review' }] })
  const ci = wake({ on: [{ source: 'github', event: 'ci_passed' }] })
  expect(groupOf(wait, review)).toBe('person')
  expect(groupOf(wait, ci)).toBe('event')
  expect(groupOf(wait, wake({ ...ci[0], active: false }))).toBe('dependency')
  // A wait from before kinds still groups by its wake.
  expect(groupOf({ text: 'The build', at: 1 }, ci)).toBe('event')
  expect(groupOf(null)).toBe('missing')
})

it.each([
  ['person', 'person'],
  ['event', 'event'],
  ['dependency', 'dependency'],
  ['time', 'scheduled'],
  [undefined, 'scheduled']
] as const)('with only a timed reminder, groups a wait on %s under %s', (waitsOn, group) => {
  const wait = { text: 'Alice has the draft', at: 1, ...(waitsOn ? { waitsOn } : {}) }
  const item = { wait, links: wake({ wakeAt: 5 }) }
  expect(groupOf(wait, item.links)).toBe(group)
  // The reminder's time is still on the line.
  expect(botItemWaitLine(botItemWaitOf(item), englishTranslate, String)).toBe(
    'Wakes at 5 · Alice has the draft'
  )
})

it('groups by the event when it wakes on an event or a time, in one wake or two', () => {
  const wait = { text: 'The build', at: 1, waitsOn: 'person' as const }
  const on = [{ source: 'github', event: 'ci_passed' }]
  expect(groupOf(wait, wake({ on, wakeAt: 5 }))).toBe('event')
  expect(groupOf(wait, [...wake({ wakeAt: 5 }), ...wake({ on })])).toBe('event')
})

it.each([
  ['other', []],
  ['scheduled', wake({ wakeAt: 5 })]
] as const)("groups a newer host's kind, in a reply no schema read, under %s", (group, links) => {
  const wait = { text: 'The nightly build', at: 1, waitsOn: 'a-later-kind' }
  const unread: BotItem = JSON.parse(
    JSON.stringify({ ...makeTestBotItem(1), status: 'waiting', wait, links })
  )
  expect(unread.wait).toEqual(wait)
  expect(groupByBotItemWait([unread], botItemWaitOf)).toEqual([{ group, rows: [unread] }])
  expect(botItemWaitGroupName(botItemWaitOf(unread).group, englishTranslate)).toBe(
    group === 'other' ? 'Other' : 'Scheduled time'
  )
})

it('shows the note whole', () => {
  const text = 'Draft sent; waiting on the vendor'
  const reason = botItemWaitOf({ wait: { text, at: 1, waitsOn: 'person' }, links: [] })
  expect(botItemWaitLine(reason, englishTranslate, String)).toBe(text)
})
