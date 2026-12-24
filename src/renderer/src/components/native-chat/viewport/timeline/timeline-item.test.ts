import { describe, expect, it } from 'vitest'
import { timelineHits, timelineHitStep, timelineSnippet, type TimelineItem } from './timeline-item'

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
