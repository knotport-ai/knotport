import { describe, expect, it } from 'vitest'
import {
  timelineHits,
  timelineHitStep,
  timelinePlaceAcross,
  timelineSearchAsks,
  timelineSnippet,
  type TimelineItem
} from './timeline-item'

const item = (id: string, text: string, rest: Partial<TimelineItem> = {}): TimelineItem => ({
  id,
  rowId: id,
  slotIndex: 0,
  senderKey: 'you',
  senderName: 'You',
  timestamp: null,
  text,
  ...rest
})

const ITEMS = [
  item('a', 'Ship the rollout plan'),
  item('b', 'Here it is', { hasFile: true, readSearchText: () => 'Rollout checklist, page two' }),
  item('c', 'Release now?', { decision: 'open' }),
  item('d', 'Approved', { decision: 'settled' })
]
const STARS = new Set(['a'])

describe('timeline search', () => {
  it('keeps nothing apart until something is asked for', () => {
    expect(timelineHits(ITEMS, { filter: 'all', query: ' ' }, STARS)).toBeNull()
  })

  it('filters by kind, by text, and by both', () => {
    expect(timelineHits(ITEMS, { filter: 'files', query: '' }, STARS)).toEqual([1])
    expect(timelineHits(ITEMS, { filter: 'decisions', query: '' }, STARS)).toEqual([2, 3])
    expect(timelineHits(ITEMS, { filter: 'starred', query: '' }, STARS)).toEqual([0])
    expect(timelineHits(ITEMS, { filter: 'all', query: 'ROLLOUT' }, STARS)).toEqual([0, 1])
    expect(timelineHits(ITEMS, { filter: 'files', query: 'rollout' }, STARS)).toEqual([1])
    expect(timelineHits(ITEMS, { filter: 'files', query: 'approved' }, STARS)).toEqual([])
  })

  it('counts its hits among every message, whoever wrote them', () => {
    const items = ITEMS.map((entry) => ({ ...entry, humanRequest: entry.id === 'a' }))
    const stars = new Set(['b', 'd'])
    expect(timelineHits(items, { filter: 'starred', query: '' }, stars)).toEqual([1, 3])
    expect(timelineHits(items, { filter: 'starred', query: 'rollout' }, stars)).toEqual([1])
    expect(timelineHits(items, { filter: 'decisions', query: 'approved' }, stars)).toEqual([3])
  })

  it('asks for something once it has a filter or words', () => {
    expect(timelineSearchAsks({ filter: 'all', query: '' })).toBe(false)
    expect(timelineSearchAsks({ filter: 'all', query: ' ' })).toBe(false)
    expect(timelineSearchAsks({ filter: 'all', query: ' plan' })).toBe(true)
    expect(timelineSearchAsks({ filter: 'starred', query: '' })).toBe(true)
  })

  it('finds a place in a shorter list by the last message it keeps', () => {
    const requests = [ITEMS[1]!, ITEMS[3]!]
    expect(ITEMS.map((_, index) => timelinePlaceAcross(ITEMS, index, requests))).toEqual([
      0, 0, 0, 1
    ])
    expect(requests.map((_, index) => timelinePlaceAcross(requests, index, ITEMS))).toEqual([1, 3])
  })

  it('steps from where the reader is, then hit by hit, and stops at the ends', () => {
    const hits = [2, 5, 9]
    expect(timelineHitStep(hits, { current: null, reading: 5 }, -1)).toBe(5)
    expect(timelineHitStep(hits, { current: null, reading: 6 }, 1)).toBe(9)
    expect(timelineHitStep(hits, { current: 5, reading: 5 }, -1)).toBe(2)
    expect(timelineHitStep(hits, { current: 2, reading: 2 }, -1)).toBeNull()
  })

  it('starts a long snippet just before its match', () => {
    const text = 'The first half of this line says nothing of use, then the rollout begins'
    const { before, match, after } = timelineSnippet(text, 'Rollout')
    expect(before.startsWith('…')).toBe(true)
    expect(before.length).toBeLessThan(30)
    expect([match, after]).toEqual(['rollout', ' begins'])
    expect(timelineSnippet(text, 'absent')).toEqual({ before: text, match: '', after: '' })
  })
})
