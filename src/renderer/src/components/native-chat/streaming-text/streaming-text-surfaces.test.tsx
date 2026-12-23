// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NativeChatPacedMarkdown } from '../markdown/NativeChatPacedMarkdown'
import { NativeChatRiseText } from './NativeChatRiseText'
import type { NativeChatLiveLine } from '../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { NO_NATIVE_CHAT_LIVE_STEPS } from '../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { NativeChatTurnFoot } from '../conversation/turns/NativeChatTurnFoot'

const look = vi.hoisted((): { effect: 'soft-edge' | 'blur-in' | 'off'; attached: string[] } => ({
  effect: 'soft-edge',
  attached: []
}))

vi.mock('./use-streaming-text-effect', () => ({ useStreamingTextEffect: () => look.effect }))
vi.mock('./streaming-text-painter', () => ({
  supportsStreamingTextEffects: () => true,
  attachStreamingText: (_root: HTMLElement, { kind }: { kind: string }) => {
    look.attached.push(kind)
    return { settle: () => {}, end: () => {} }
  }
}))

vi.mock('@/components/agent/status/AgentSemanticLoader', () => ({
  AgentSemanticLoader: () => null
}))

beforeEach(() => {
  look.attached = []
  vi.useFakeTimers({
    toFake: [
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'setTimeout',
      'clearTimeout'
    ]
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const reply = (content: string, streaming = true) => (
  <NativeChatPacedMarkdown rowKey="reply" content={content} streaming={streaming} />
)

const TEXT = 'Read 1,000 lines of a.b and found 3.14 in them.'

it.each([
  ['soft-edge', 'soft-edge'],
  ['blur-in', 'code-only']
] as const)('paces a reply with %s and is busy until it settles', (effect, kind) => {
  look.effect = effect
  const { container, rerender } = render(reply(''))
  rerender(reply(TEXT))
  act(() => vi.advanceTimersByTime(130))
  expect(look.attached).toEqual([kind])
  expect(container.textContent!.length).toBeLessThan(TEXT.length)
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  expect(container.querySelector('[data-word-fade]') !== null).toBe(effect === 'blur-in')
  rerender(reply(TEXT, false))
  act(() => vi.advanceTimersByTime(1500))
  expect(container.textContent).toBe(TEXT)
  expect(container.querySelector('[aria-busy]')).toBeNull()
  // Settled text is plain text again.
  expect(container.querySelector('[data-word]')).toBeNull()
})

it('shows all it has at once, with nothing to play, when effects are off', () => {
  look.effect = 'off'
  const { container, rerender } = render(reply(''))
  rerender(reply(TEXT))
  act(() => vi.advanceTimersByTime(130))
  expect(container.textContent).toBe(TEXT)
  expect(container.querySelector('[data-word]')).toBeNull()
  expect(look.attached).toEqual([])
})

it('picks a word up where its fade was when it is drawn in another element', () => {
  look.effect = 'blur-in'
  const { container, rerender } = render(reply(''))
  const delayOf = (word: string): number => {
    const element = [...container.querySelectorAll<HTMLElement>('[data-word]')].find(
      ({ textContent }) => textContent === word
    )!
    return Number.parseInt(element.style.getPropertyValue('--word-delay'), 10)
  }
  rerender(reply('Read more now '))
  act(() => vi.advanceTimersByTime(130))
  expect(delayOf('Read')).toBeGreaterThanOrEqual(0)
  // A paragraph that turns into a heading draws its words again, in new elements.
  rerender(reply('Read more now \n===\n\nNext up '))
  act(() => vi.advanceTimersByTime(240))
  expect(container.querySelector('[role="heading"]')).not.toBeNull()
  expect(delayOf('Read')).toBeLessThan(0)
})

it('lifts a short text once', () => {
  const text = 'Run the checks, then draft the notes'
  const first = render(<NativeChatRiseText text={text} enabled />)
  expect(first.container.querySelectorAll('.native-chat-rise-word')).toHaveLength(7)
  expect(first.container.textContent).toBe(text)
  act(() => vi.advanceTimersByTime(2000))
  expect(first.container.innerHTML).toBe(text)
  first.unmount()
  expect(render(<NativeChatRiseText text={text} enabled />).container.innerHTML).toBe(text)
  expect(
    render(<NativeChatRiseText text="Not with motion off" enabled={false} />).container.innerHTML
  ).toBe('Not with motion off')
})

it("decodes the status line's steps, never its waits", () => {
  look.effect = 'soft-edge'
  const foot = (line: Partial<NativeChatLiveLine>) => (
    <NativeChatTurnFoot
      live={{
        line: {
          thinking: false,
          stopping: false,
          activityText: null,
          waitingFor: null,
          reasoning: null,
          ...line
        },
        awaiting: null,
        steps: NO_NATIVE_CHAT_LIVE_STEPS,
        turnStatus: null
      }}
      settled={null}
      expanded={false}
      isFollowingEnd={() => true}
      context={{ heldTextSession: undefined, onToggleExpandedTurn: () => {} }}
    />
  )
  const { rerender } = render(foot({ waitingFor: 'Codex' }))
  rerender(foot({ thinking: true }))
  expect(look.attached).toEqual([])
  rerender(foot({ activityText: 'Reading parser.ts' }))
  expect(look.attached).toEqual(['step'])
})

it("tints from the theme's accent, and moves or blurs nothing with reduced motion", () => {
  const css = readFileSync(join(__dirname, 'streaming-text.css'), 'utf8')
  expect(css).toContain('--native-chat-streaming-tint: var(--chat-accent-ink);')
  const [always, motion] = css.split('@media (prefers-reduced-motion: no-preference) {')
  const rules = always!.replace(/@keyframes [^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')
  expect(rules).not.toMatch(/blur|transform|scale|infinite/)
  const reduced = motion!.split('@media (prefers-reduced-motion: reduce) {')[1]!
  expect(reduced).toContain('150ms')
  expect(reduced).not.toMatch(/blur|transform|scale|infinite/)
})
