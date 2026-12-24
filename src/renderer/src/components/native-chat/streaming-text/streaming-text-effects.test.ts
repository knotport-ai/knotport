import { describe, expect, it } from 'vitest'
import { decodeOpacity, decodeStandIn } from './decode-stand-ins'
import { risePhraseWords } from './rise-phrases'
import {
  SOFT_EDGE_LEVELS,
  SOFT_EDGE_REACH,
  softEdgeColor,
  softEdgeLevel,
  streamingTextHighlightCss
} from './soft-edge-tint'
import { DECODE_FLICKER_MS } from './streaming-text-defaults'
import {
  advanceTextEdges,
  firstUnsettledLetter,
  growTextEdges,
  lettersPastEdge,
  settledTextEdges
} from './text-edges'

describe('soft edge', () => {
  it('takes its tint from the theme and clears to the text color in OKLab', () => {
    const css = streamingTextHighlightCss('root')
    expect(css).toContain('var(--native-chat-streaming-tint)')
    expect(css).toContain('currentColor')
    expect(css).not.toMatch(/oklch\(|#[0-9a-f]{3}|in srgb/)
  })

  it('fades up over 18 letters and drops its tint over 43', () => {
    expect(softEdgeColor(0)).toBe(
      'color-mix(in oklab, color-mix(in oklab, var(--native-chat-streaming-tint) 85.0%, currentColor) 0.0%, transparent)'
    )
    expect(softEdgeColor(9)).toContain('50.0%, transparent')
    expect(softEdgeColor(18)).not.toContain('transparent')
    expect(softEdgeLevel(-20)).toBe(0)
    expect(softEdgeLevel(SOFT_EDGE_LEVELS)).toBeUndefined()
    expect(SOFT_EDGE_REACH).toBeCloseTo(43.2)
  })
})

describe('the edge crossing new text', () => {
  const play = (state: ReturnType<typeof settledTextEdges>, frames: number) => {
    let current = state
    for (let frame = 0; frame < frames; frame++) {
      current = advanceTextEdges(current, 1 / 60, SOFT_EDGE_REACH)
    }
    return current
  }

  it('never touches text that was there before', () => {
    const grown = growTextEdges(settledTextEdges(100), 130)
    expect(lettersPastEdge(grown, 99)).toBeUndefined()
    expect(lettersPastEdge(grown, 100)).toBe(0)
    expect(firstUnsettledLetter(grown, SOFT_EDGE_REACH)).toBe(100)
  })

  it('only ever moves a letter forward, through pauses and new text', () => {
    let state = settledTextEdges(0)
    const best = new Map<number, number>()
    for (let frame = 0; frame < 600; frame++) {
      // Bursts of text with pauses long enough for the edge to run past the end.
      if (frame % 4 === 0 && frame % 120 < 60) {
        state = growTextEdges(state, state.length + 7)
      }
      state = advanceTextEdges(state, 1 / 60, SOFT_EDGE_REACH)
      for (let at = 0; at < state.length; at++) {
        const past = lettersPastEdge(state, at) ?? Infinity
        expect(past).toBeGreaterThanOrEqual(best.get(at) ?? -Infinity)
        best.set(at, past)
      }
    }
  })

  it('stops once everything has settled', () => {
    const done = play(growTextEdges(settledTextEdges(0), 40), 120)
    expect(done.edges).toEqual([])
    expect(advanceTextEdges(done, 1, SOFT_EDGE_REACH)).toBe(done)
  })
})

describe('decode', () => {
  it('stands in for a letter with one of its own width', () => {
    const at = (letter: string) =>
      new Set(Array.from({ length: 60 }, (_, beat) => decodeStandIn(letter, 3, beat * 55)))
    at('m').forEach((glyph) => expect('acenorsuvxz0235689=+*').toContain(glyph))
    at('i').forEach((glyph) => expect('il1!:;|.').toContain(glyph))
    at('文').forEach((glyph) => expect(glyph).toMatch(/\p{Script=Han}/u))
    at('，').forEach((glyph) => expect('il1!:;|.').toContain(glyph))
  })

  it('keeps a stand-in for a whole flicker beat', () => {
    expect(decodeStandIn('k', 9, 0)).toBe(decodeStandIn('k', 9, DECODE_FLICKER_MS - 1))
    expect(decodeOpacity(0)).toBeCloseTo(0.3025)
    expect(decodeOpacity(7)).toBeCloseTo(0.55)
  })
})

describe('rise', () => {
  const phrases = (text: string): string[] => {
    const byDelay = new Map<number, string>()
    risePhraseWords(text).forEach(({ value, delayMs, space }) => {
      if (!space) {
        byDelay.set(delayMs, `${byDelay.get(delayMs) ?? ''}${value}`)
      }
    })
    return [...byDelay.values()]
  }

  it('groups words by phrase, and closing marks with the character before', () => {
    expect(phrases('Run the tests, then ship')).toEqual(['Runthetests,', 'thenship'])
    expect(phrases('先运行检查，再发布。')).toEqual(['先运行检查，', '再发布。'])
    expect(risePhraseWords('检查，再').map(({ value }) => value)).toEqual(['检', '查，', '再'])
  })

  it('never ends a phrase inside a number, version or path', () => {
    expect(phrases('Compare 3.14 and 1,000 in a.b')).toHaveLength(1)
  })
})
