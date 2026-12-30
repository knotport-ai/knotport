import { describe, expect, it } from 'vitest'
import { EMPTY_BOT_LOOK, type BotLookState } from './bot-look-around-state'
import { BotLookAroundStore } from './bot-look-around-store'
import {
  resolve,
  suggest,
  SUGGEST_REFUSALS,
  type SuggestInput,
  type SuggestOutcome
} from './bot-look-around-suggest'
import { ciFailureTarget } from './goals/goal-target'

const PULL = 'https://github.com/acme/api/pull/41'
const looking = (run: string, state: BotLookState = EMPTY_BOT_LOOK): BotLookState => ({
  ...state,
  runs: [...state.runs, { sessionId: run, startedAt: 1 }]
})
const input = (over: Partial<SuggestInput> = {}): SuggestInput => ({
  title: 'Review the pull request',
  why: 'It waits on you.',
  ask: 'Review it.',
  link: PULL,
  ...over
})

const REPO = 'https://github.com/acme/api'
const TICKET = 'https://tickets.example.com/view'
const idOf = ({ outcome }: { outcome: SuggestOutcome }): string =>
  outcome.ok ? outcome.suggestion.id : ''

function suggested(state: BotLookState, over: Partial<SuggestInput> = {}, run = 'look-1') {
  const { state: next, outcome } = suggest(state, run, input(over), 10)
  return { next, outcome }
}

describe('what a look may suggest', () => {
  it.each(['javascript:alert(1)', 'file:///etc/hosts', 'data:text/html,hello', 'vscode://open'])(
    'links no %s, and keeps nothing of one that does',
    (link) => {
      const state = looking('look-1')
      const { next, outcome } = suggested(state, { link })
      expect(outcome).toEqual({ ok: false, refusal: SUGGEST_REFUSALS.link })
      expect(next).toBe(state)
    }
  )

  it.each([`https://ada:pass@github.com/acme/api/pull/41`, `${PULL}?access_token=a`, 'not a link'])(
    'links no %s, which may name a credential',
    (link) => {
      expect(suggested(looking('look-1'), { link }).outcome).toEqual({
        ok: false,
        refusal: SUGGEST_REFUSALS.secret
      })
    }
  )

  it('takes a review and a fix of one thing as two, and either said again as itself', () => {
    const review = suggested(looking('look-1'))
    const fix = suggested(review.next, { title: 'Fix what the review found' })
    expect([review.outcome.ok, fix.outcome.ok]).toEqual([true, true])
    expect(fix.next.suggestions).toHaveLength(2)
    expect(suggested(fix.next, { title: 'Have a look', workKind: 'review' }).outcome).toEqual({
      ok: false,
      refusal: SUGGEST_REFUSALS.repeated
    })

    const again = suggested(looking('look-2', fix.next), {}, 'look-2')
    expect(again.next.suggestions).toHaveLength(2)
    expect(again.outcome).toMatchObject({ ok: true, kept: true, suggestion: { id: idOf(review) } })
  })

  it.each([
    ['another title', { title: 'Review it now' }],
    ['another reason', { why: 'It waits since Monday.' }],
    ['another request', { ask: 'Review it and merge it.' }],
    ['another page of it', { link: `${PULL}/files` }],
    ['a bot to do it', { assigneeBotId: 'sync' }]
  ])('gives one said again with %s an id of its own, in the place of the first', (_what, over) => {
    const first = suggested(looking('look-1'))
    const other = suggested(first.next, { title: 'Read the notes', link: `${PULL}0` })
    const state = looking('look-2', other.next)
    const { state: next, outcome } = suggest(state, 'look-2', input(over), 99)
    expect(outcome).toMatchObject({
      ok: true,
      replaces: idOf(first),
      suggestion: { ...over, status: 'open', createdAt: 10 }
    })
    expect(outcome.ok && outcome.suggestion.id).not.toBe(idOf(first))
    // What its owner may still be looking at says what it said, and can be started no more.
    expect(next.suggestions.map(({ id, status }) => [id, status])).toEqual([
      [idOf(first), 'replaced'],
      [outcome.ok && outcome.suggestion.id, 'open'],
      [idOf(other), 'open']
    ])
    expect(next.suggestions[0]).toMatchObject(input())
    expect(resolve(next, idOf(first), 'started', 100).outcome).toEqual({
      ok: false,
      refusal: 'no_longer_listed'
    })
  })

  it('leaves the first as it was when it asks its owner somewhere already', () => {
    const first = suggested(looking('look-1'))
    const state = looking('look-2', first.next)
    const { state: next, outcome } = suggest(state, 'look-2', input({ ask: 'Merge it.' }), 99, true)
    expect(outcome).toMatchObject({ ok: true, kept: true, suggestion: { id: idOf(first) } })
    expect(next.suggestions).toMatchObject([{ id: idOf(first), status: 'open', ask: input().ask }])
  })

  it.each([
    ['a kind of work only one of them says', {}, { title: 'Look at it' }],
    ['no kind of work', { title: 'Look at it' }, { title: 'See what it needs' }],
    [
      'no kind, in another language',
      { title: '\u770b\u4e00\u4e0b\u8fd9\u4e2a' },
      { title: '\u4fee\u590d\u8fd9\u4e2a' }
    ],
    ['another bot to do each', { assigneeBotId: 'sync' }, { assigneeBotId: 'docs' }],
    [
      'pages that only their query tells apart',
      { link: `${TICKET}?id=1` },
      { link: `${TICKET}?id=2` }
    ],
    [
      'only the repository they are in common',
      { title: 'Fix the slow query', link: REPO },
      { title: 'Fix the install guide', link: REPO }
    ]
  ])('lists both of two in one look with %s', (_what, one, other) => {
    const first = suggested(looking('look-1'), one)
    const second = suggested(first.next, other)
    expect(second.outcome).toMatchObject({ ok: true })
    expect(second.next.suggestions.map(({ status }) => status)).toEqual(['open', 'open'])
    // And a later look that says one again keeps both.
    const again = suggested(looking('look-2', second.next), other, 'look-2')
    expect(again.outcome).toMatchObject({ ok: true, kept: true })
    expect(again.next.suggestions.map(({ status }) => status)).toEqual(['open', 'open'])
  })

  it('stays away from the kind of work its owner dismissed, and from no other', () => {
    const { next, outcome } = suggested(looking('look-1'))
    const { state } = resolve(next, outcome.ok ? outcome.suggestion.id : '', 'dismissed', 20)
    const later = looking('look-2', state)
    expect(suggested(later, { title: 'Review it again' }, 'look-2').outcome).toEqual({
      ok: false,
      refusal: SUGGEST_REFUSALS.dismissed
    })
    expect(suggested(later, { title: 'Fix it' }, 'look-2').outcome.ok).toBe(true)
  })

  it('knows one again that links only its repository by what it is called', () => {
    const { next, outcome } = suggested(looking('look-1'), { title: 'Fix it', link: REPO })
    expect(suggested(next, { title: 'fix it', link: REPO }).outcome).toEqual({
      ok: false,
      refusal: SUGGEST_REFUSALS.repeated
    })
    const { state } = resolve(next, idOf({ outcome }), 'dismissed', 20)
    const later = looking('look-2', state)
    expect(suggested(later, { title: 'Fix it', link: REPO }, 'look-2').outcome).toEqual({
      ok: false,
      refusal: SUGGEST_REFUSALS.dismissed
    })
    expect(suggested(later, { title: 'Fix the guide', link: REPO }, 'look-2').outcome.ok).toBe(true)
  })

  it('knows the failures that one address showed apart after a restart, listed or dismissed', () => {
    const link = 'https://github.com/acme/api/actions/runs/9'
    const showing = (test: string): Partial<SuggestInput> => ({
      link,
      sighting: {
        scopeKey: ciFailureTarget({
          repo: 'acme/api',
          branch: 'main',
          workflow: 'CI',
          signature: test
        }),
        seenAt: 10
      }
    })
    const lease = suggested(looking('look-1'), showing('takes the lease'))
    const both = suggested(lease.next, showing('drains the queue'))
    const { state } = resolve(both.next, idOf(both), 'dismissed', 20)
    const text = JSON.stringify({ bots: { ci: state } })
    const saved = new BotLookAroundStore({ read: () => text, write: async () => {} }, () => {})
    expect(saved.get('ci')).toEqual(state)
    const later = looking('look-2', saved.get('ci'))
    const again = (test: string) => suggested(later, showing(test), 'look-2').outcome
    expect(again('takes the lease')).toMatchObject({
      kept: true,
      suggestion: { id: idOf(lease) }
    })
    expect(again('drains the queue')).toEqual({ ok: false, refusal: SUGGEST_REFUSALS.dismissed })
    const third = again('signs in')
    expect(third).toMatchObject({ ok: true })
    expect(third).not.toHaveProperty('replaces')
  })

  it('counts what something else covers as nobody’s dismissal', () => {
    const { next, outcome } = suggested(looking('look-1'))
    const id = outcome.ok ? outcome.suggestion.id : ''
    const { state } = resolve(next, id, 'replaced', 20)
    expect(state.dismissals).toEqual([])
    expect(resolve(state, id, 'started', 30).outcome).toEqual({
      ok: false,
      refusal: 'no_longer_listed'
    })
  })
})
