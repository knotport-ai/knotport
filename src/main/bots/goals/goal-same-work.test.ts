import { describe, expect, it } from 'vitest'
import {
  CI_FAILURE_WINDOW_MS,
  kinshipOf,
  sameEpisode,
  workKindOf,
  workKinship,
  type Work
} from './goal-same-work'
import { ciFailureTarget, targetOfLink } from './goal-target'

const work = (over: Partial<Work> = {}): Work => ({
  title: 'Look at the retry change',
  actionKind: 'suggest',
  workKind: null,
  assigneeBotId: null,
  ...over
})
const FAILURE = ciFailureTarget({
  repo: 'acme/api',
  branch: 'main',
  workflow: 'ci',
  signature: 'a'
})
const PULL = targetOfLink('https://github.com/acme/api/pull/12')

describe('the kind of work', () => {
  it.each([
    ['Review the retry change', 'review'],
    ['Re-review #12', 'review'],
    ['Fix the upload retry', 'change'],
    ['Rebase #12 onto main', 'change'],
    ['Answer Kim about the export', 'reply'],
    // Anything that leaves a doubt says nothing.
    ['Look at the retry change', null],
    ['Fixture cleanup for #12', null],
    ['#12 needs a review', null]
  ])('of “%s” is %s', (title, kind) => {
    expect(workKindOf('suggest', title)).toBe(kind)
  })

  it('of a drafted step is what the step makes, whatever the title says', () => {
    expect(workKindOf('draft_pr', 'Review the retry change')).toBe('change')
    expect(workKindOf('doc_patch', 'Notes on retries')).toBe('change')
    expect(workKindOf('reply_draft', 'Fix the wording')).toBe('reply')
  })
})

describe('two pieces of work on one thing', () => {
  const pair = (one: Partial<Work>, other: Partial<Work>, about = PULL) => {
    const [first, second] = [work({ title: 'One', ...one }), work({ title: 'Other', ...other })]
    const kinship = workKinship(first, second, about)
    // Whichever comes first.
    expect(workKinship(second, first, about)).toBe(kinship)
    return kinship
  }

  it('are one where both say the same kind of work, and two where they say another', () => {
    expect(pair({ workKind: 'review' }, { workKind: 'review' })).toBe('same')
    expect(pair({ workKind: 'review' }, { workKind: 'change' })).toBe('apart')
    expect(pair({ workKind: 'change' }, { actionKind: 'draft_pr', workKind: 'change' })).toBe(
      'same'
    )
    expect(
      pair(
        { actionKind: 'doc_patch', workKind: 'change' },
        { actionKind: 'draft_pr', workKind: 'change' }
      )
    ).toBe('apart')
  })

  it('are neither proved one nor two while one of them does not say, but for the very same title', () => {
    expect(pair({}, {})).toBe('unsure')
    expect(pair({}, { workKind: 'change' })).toBe('unsure')
    expect(pair({ title: 'Look at #12' }, { title: 'look  at #12', workKind: 'review' })).toBe(
      'same'
    )
    // A title in another language says no kind, so two of them are not taken for one.
    expect(pair({ title: '\u5ba1\u67e5 #12' }, { title: '\u4fee\u590d #12' })).toBe('unsure')
  })

  it('are both to mend a failure where they say no more', () => {
    expect(pair({}, {}, FAILURE)).toBe('same')
    expect(pair({}, { workKind: 'change' }, FAILURE)).toBe('same')
    expect(pair({}, { workKind: 'review' }, FAILURE)).toBe('apart')
  })

  it('are one between bots that each offer to do it, and two once each was handed to its own', () => {
    const fix = { workKind: 'change' } as const
    expect(pair(fix, fix)).toBe('same')
    expect(pair({ ...fix, assigneeBotId: 'a' }, fix)).toBe('same')
    expect(pair({ ...fix, assigneeBotId: 'a' }, { ...fix, assigneeBotId: 'a' })).toBe('same')
    expect(pair({ ...fix, assigneeBotId: 'a' }, { ...fix, assigneeBotId: 'b' })).toBe('apart')
    expect(pair({ title: 'X', assigneeBotId: 'a' }, { title: 'X', assigneeBotId: 'b' })).toBe(
      'apart'
    )
  })
})

it('lets only a failure grow old, in both directions', () => {
  const later = 10 * CI_FAILURE_WINDOW_MS
  const seen = (scopeKey: string | null, seenAt: number) => ({ scopeKey, seenAt })
  for (const [one, other, same] of [
    [0, CI_FAILURE_WINDOW_MS, true],
    [CI_FAILURE_WINDOW_MS, 0, true],
    [0, CI_FAILURE_WINDOW_MS + 1, false],
    [CI_FAILURE_WINDOW_MS + 1, 0, false]
  ] as const) {
    expect(sameEpisode(seen(FAILURE, one), seen(FAILURE, other))).toBe(same)
    expect(
      kinshipOf({ ...work(), ...seen(FAILURE, one) }, { ...work(), ...seen(FAILURE, other) })
    ).toBe(same ? 'same' : 'apart')
  }
  expect(sameEpisode(seen(PULL, 0), seen(PULL, later))).toBe(true)
  expect(kinshipOf({ ...work(), ...seen(PULL, 0) }, { ...work(), ...seen(FAILURE, 0) })).toBe(
    'apart'
  )
  // A repository is no one thing: two pieces of work in it stay two.
  const place = seen('["repo","acme/api"]', 0)
  expect(kinshipOf({ ...work(), ...place }, { ...work(), ...place })).toBe('apart')
})
