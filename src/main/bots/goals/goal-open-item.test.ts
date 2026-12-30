// Whether an open item is on what some work is about, by the pages it links to and the failures those are
// known to show.
import { expect, it } from 'vitest'
import { aboutOpenItem, isOnThis } from './goal-open-item'
import type { Sighting } from './goal-same-work'
import { ciFailureTarget, targetOfLink } from './goal-target'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY
const failureOf = (signature: string): string =>
  ciFailureTarget({ repo: 'acme/api', branch: 'main', workflow: 'ci', signature })
const LEASE = failureOf('src/lease.test.ts lease > ends once')
const QUEUE = failureOf('src/queue.test.ts queue > drains')
const RUN = targetOfLink('https://github.com/acme/api/actions/runs/501')!
const ATTEMPT = targetOfLink('https://github.com/acme/api/actions/runs/501/attempts/1')!
const JOB = targetOfLink('https://github.com/acme/api/actions/runs/501/job/9001')!
const PULL = targetOfLink('https://github.com/acme/api/pull/12')!

const shows = (page: string, scopeKey: string, seenAt = NOW) => ({
  [page]: { scopeKey, seenAt } satisfies Sighting
})
const lease = (...pages: string[]) => ({ target: LEASE, pages, seenAt: NOW })

it.each([
  ['nobody knows what it shows', undefined],
  ['it shows this failure', shows(RUN, LEASE)]
])('is on it by the address of its run where %s', (_how, shown) => {
  expect(isOnThis({ targets: [RUN], ...(shown ? { shows: shown } : {}) }, lease(RUN))).toBe(true)
})

it.each([
  ['shows another failure', shows(RUN, QUEUE)],
  ['shows it as it was days before', shows(RUN, LEASE, NOW - 5 * DAY)]
])('is not on it by the address of its run once that %s', (_how, shown) => {
  expect(isOnThis({ targets: [RUN], shows: shown }, lease(RUN))).toBe(false)
  // What else it links to still counts.
  expect(isOnThis({ targets: [RUN, PULL], shows: shown }, lease(RUN, PULL))).toBe(true)
})

it.each([
  ['a run’s first attempt', ATTEMPT],
  ['a job', JOB]
])('stays on it by the address of %s, which never comes to show another run', (_what, page) => {
  const item = { targets: [page], shows: shows(page, LEASE, NOW - 5 * DAY) }
  expect(isOnThis(item, lease(page))).toBe(true)
  expect(isOnThis(item, lease())).toBe(false)
})

it('is on it by what any run of its shows, at an address this never named', () => {
  expect(isOnThis({ targets: [JOB], shows: shows(JOB, LEASE, NOW - DAY) }, lease())).toBe(true)
  expect(isOnThis({ targets: [JOB], shows: shows(JOB, QUEUE) }, lease())).toBe(false)
  // To something that is no failure, what a run shows says nothing.
  const pull = { target: PULL, pages: [], seenAt: NOW }
  expect(isOnThis({ targets: [JOB], shows: shows(JOB, QUEUE) }, pull)).toBe(false)
  expect(isOnThis({ targets: [PULL], shows: {} }, pull)).toBe(true)
})

it('names what its runs show beside the pages it links to, each once', () => {
  const item = { uid: 'i-1', number: 1, botId: 'api', title: 'Mend it', targets: [RUN, PULL] }
  expect(aboutOpenItem({ ...item, shows: shows(RUN, LEASE) })).toEqual([RUN, PULL, LEASE])
  expect(aboutOpenItem(item)).toEqual([RUN, PULL])
})
