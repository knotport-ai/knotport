import { describe, expect, it } from 'vitest'
import { ENDED_TEXT_PACING, STREAMING_TEXT_PACING } from './native-chat-adaptive-pace'
import {
  advanceNativeChatText,
  receiveNativeChatText,
  startNativeChatTextReveal,
  type NativeChatTextReveal
} from './native-chat-text-reveal'

const STEP_MS = 60
const words = (count: number): string => 'word '.repeat(count)

/** A reply first seen empty, then given `text` at 0 ms. */
function begin(text: string): NativeChatTextReveal {
  return startNativeChatTextReveal(text, true, undefined, true, 0, STREAMING_TEXT_PACING)
}

function run(reveal: NativeChatTextReveal, from: number, to: number, ended = false) {
  const lengths: number[] = []
  let current = reveal
  for (let now = from + STEP_MS; now <= to; now += STEP_MS) {
    current = advanceNativeChatText(current, now, ended ? ENDED_TEXT_PACING : STREAMING_TEXT_PACING)
    lengths.push(current.shown)
  }
  return { current, lengths }
}

describe('text paced by what is waiting', () => {
  it('speeds up into a large chunk instead of showing it at once', () => {
    const { lengths } = run(begin(words(200)), 0, 2400)
    const steps = lengths.map((length, index) => length - (lengths[index - 1] ?? 0))
    expect(steps[0]).toBeLessThan(60)
    expect(steps[4]!).toBeGreaterThan(steps[0]!)
    expect(lengths.at(-1)).toBe(1000)
    expect(lengths.indexOf(1000) * STEP_MS).toBeGreaterThan(600)
  })

  it('keeps about 0.4 s behind a steady stream', () => {
    // 100 characters a second.
    let reveal = begin(words(1))
    let source = words(1)
    for (let now = 50; now <= 5000; now += 50) {
      source += 'word '
      reveal = receiveNativeChatText(reveal, source, true, false, now, STREAMING_TEXT_PACING)
    }
    const behind = source.length - reveal.shown
    expect(behind).toBeGreaterThan(20)
    expect(behind).toBeLessThan(60)
  })

  it('shows what is left within 0.3 s of the end', () => {
    const { current } = run(begin(words(200)), 0, 240)
    expect(current.shown).toBeLessThan(1000)
    const ending = receiveNativeChatText(current, words(200), false, false, 240, ENDED_TEXT_PACING)
    expect(run(ending, 240, 240 + 300, true).current.shown).toBe(1000)
  })

  it('holds an unfinished word, but only for a moment', () => {
    const reveal = begin('one two thr')
    expect(run(reveal, 0, 360).current.shown).toBe('one two '.length)
    expect(run(reveal, 0, 600).current.shown).toBe('one two thr'.length)
  })

  it('shows Chinese by the character', () => {
    const { lengths } = run(begin('先运行发布检查，再起草发布说明。'), 0, 900)
    expect(lengths.some((length) => length > 0 && length < 8)).toBe(true)
    expect(lengths.at(-1)).toBe(16)
  })

  it('does not jump after a pause with nothing waiting', () => {
    const { current } = run(begin('one two '), 0, 600)
    const grown = receiveNativeChatText(
      current,
      `one two ${words(100)}`,
      true,
      false,
      30_000,
      STREAMING_TEXT_PACING
    )
    expect(grown.shown).toBeLessThan(20)
  })
})
