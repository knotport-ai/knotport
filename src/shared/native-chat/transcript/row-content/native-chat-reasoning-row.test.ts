import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../native-chat-types'
import {
  nativeChatPauseHeadline,
  nativeChatReasoningSummary,
  nativeChatThoughtDraws
} from './native-chat-reasoning-row'

const thought = (text: string): Pick<NativeChatMessage, 'role' | 'blocks'> => ({
  role: 'reasoning',
  blocks: [{ type: 'text', text }]
})

describe('nativeChatReasoningSummary', () => {
  it.each([
    ['**Checking the planting dates**\n\nThe list is sorted.', 'Checking the planting dates'],
    ['## Plan\n\nRead it first.', 'Plan'],
    ['- The `dates` file is [here](a.md). Then sort it.', 'The dates file is here'],
    ['It is v1.2 of the list. Next.', 'It is v1.2 of the list'],
    ['Sort *both* lists, then **save', 'Sort both lists, then save'],
    ['2 + 2 = 4', '2 + 2 = 4'],
    ['**12 / 4 = 3**', '12 / 4 = 3'],
    ['2 * 3 = 6', '2 * 3 = 6'],
    ['1. 7*6=42', '7*6=42'],
    ['\u0663 + \u0664 = \u0667', '\u0663 + \u0664 = \u0667'],
    ['Sort the rows\u3002Then save\u3002', 'Sort the rows']
  ])('says %j in one line', (markdown, summary) => {
    expect(nativeChatReasoningSummary(markdown)).toBe(summary)
  })

  it('skips lines without a word or number and clips a long one', () => {
    expect(nativeChatReasoningSummary('---\n\n1. \n\nSort the rows')).toBe('Sort the rows')
    expect(nativeChatReasoningSummary('word '.repeat(80))!.length).toBeLessThanOrEqual(121)
  })

  it.each(['', '  \n\n', '...', '****', '---\n\n…', '1.', '- \n2)', '+ = *', '→ ✓'])(
    'finds nothing to read in %j',
    (markdown) => {
      expect(nativeChatReasoningSummary(markdown)).toBeNull()
      expect(nativeChatThoughtDraws(thought(markdown))).toBe(false)
    }
  )

  it('draws a thought with words, and every other row whatever it holds', () => {
    expect(nativeChatThoughtDraws(thought('Sort the rows'))).toBe(true)
    expect(nativeChatThoughtDraws(thought('2 + 2 = 4'))).toBe(true)
    expect(nativeChatThoughtDraws({ role: 'assistant', blocks: [] })).toBe(true)
  })
})

describe('nativeChatPauseHeadline', () => {
  const ended = (from: number, to: number) =>
    ({ state: 'completed', timestamp: from, completedAt: to }) as const

  it('says how long a thought took, from one second', () => {
    expect(nativeChatPauseHeadline([ended(0, 7_900)], { live: false })).toEqual({
      kind: 'thoughtFor',
      duration: '7s'
    })
    expect(nativeChatPauseHeadline([ended(0, 200)], { live: false })).toEqual({
      kind: 'thoughtFor',
      duration: '1s'
    })
  })

  it("adds up each thought's own time, never the wait between them", () => {
    expect(
      nativeChatPauseHeadline([ended(0, 3_000), ended(60_000, 64_000)], { live: false })
    ).toEqual({ kind: 'thoughtFor', duration: '7s' })
  })

  it('claims no time it did not see, and no end while the newest is still open', () => {
    const open = { state: 'running', timestamp: 0 } as const
    expect(nativeChatPauseHeadline([open], { live: false })).toEqual({ kind: 'thought' })
    expect(nativeChatPauseHeadline([ended(0, 3_000), open], { live: true })).toEqual({
      kind: 'reasoning'
    })
    expect(nativeChatPauseHeadline([{ timestamp: 0 }], { live: false })).toEqual({
      kind: 'reasoning'
    })
  })
})
