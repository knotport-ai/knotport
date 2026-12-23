// @vitest-environment happy-dom
import { useRef } from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { glideOffsetOf } from './transcript-glide'
import { EXIT_GLIDE, REDUCED_HOLD, VAPOR_LIFETIME_MS } from './transcript-exit-timing'
import { useTranscriptExitMotion } from './use-transcript-exit-motion'

type Row = { id: string; height: number; sender?: string }
type Played = {
  element: Element
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions
  progress: number
  finish: () => void
}

const VIEW = 600
const NAME_PX = 20
let played: Played[] = []

const translateOf = (animation: Played): number =>
  Number.parseFloat(String(animation.keyframes[0]?.translate ?? '0 0').split(' ')[1] ?? '0')
const glides = (): Played[] => played.filter((entry) => 'translate' in (entry.keyframes[0] ?? {}))
const glideOf = (id: string): Played | undefined =>
  glides().findLast((entry) => entry.element.getAttribute('data-native-chat-message-id') === id)
const layer = (): Element | null => document.querySelector('[data-transcript-exit-layer]')
const canvases = (): number => document.querySelectorAll('canvas').length

/** Rows rest on the bottom edge of the viewport, as in a chat that follows its latest message. */
function layoutBox(element: Element): DOMRect {
  const row = element.closest<HTMLElement>('[data-height]')
  const ghost = element.closest<HTMLElement>('[data-transcript-exit-layer] > div')
  if (ghost) {
    return new DOMRect(0, Number.parseFloat(ghost.style.top) - 4000, 400, 40)
  }
  if (!row) {
    return new DOMRect(0, 0, 400, VIEW)
  }
  const rows = [...document.querySelectorAll<HTMLElement>('[data-row]')]
  const heightOf = (each: HTMLElement): number =>
    Number(each.dataset.height) + (each.querySelector('[data-message-sender-header]') ? NAME_PX : 0)
  const below = rows.slice(rows.indexOf(row) + 1).reduce((sum, each) => sum + heightOf(each), 0)
  const top = VIEW - below - heightOf(row)
  if (element.matches('[data-message-sender-header]')) {
    return new DOMRect(0, top, 100, NAME_PX)
  }
  return new DOMRect(0, top, 400, heightOf(row))
}

function Transcript({ rows, chat = 'a' }: { rows: readonly Row[]; chat?: string }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const motion = useTranscriptExitMotion({
    scrollRef,
    transcriptKey: chat,
    messages: rows,
    messageId
  })
  return (
    <div ref={scrollRef}>
      {motion}
      <div data-native-chat-transcript-column="">
        {rows.map((row, index) => (
          <div
            key={row.id}
            data-row=""
            data-height={row.height}
            data-native-chat-message-id={row.id}
            data-native-chat-sender-id={row.sender ?? 'ben'}
          >
            <div data-message-bubble-wrapper="">
              {rows[index - 1]?.sender === row.sender ? null : (
                <div data-message-sender-header="">{row.sender ?? 'ben'}</div>
              )}
              <div className="bubble">{row.id}</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

const messageId = (row: Row): string => row.id
const chat = (...ids: string[]): Row[] => ids.map((id) => ({ id, height: 40, sender: 'ben' }))

function stubMotionPreference(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query.includes('reduce'),
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

/** Moves animations and frames on together, as a browser would. */
function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms)
  })
}

beforeEach(() => {
  played = []
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame']
  })
  stubMotionPreference(false)
  const context = new Proxy(
    {},
    {
      get: (_, name) =>
        name === 'getImageData'
          ? (_x: number, _y: number, width: number, height: number) => ({
              data: new Uint8ClampedArray(width * height * 4).fill(200)
            })
          : () => {},
      set: () => true
    }
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the proxy answers every member the canvas code reads.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const box = layoutBox(this)
    return new DOMRect(box.x, box.y + glideOffsetOf(this), box.width, box.height)
  })
  Element.prototype.animate = function (keyframes, options) {
    let finish = (): void => {}
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    const entry: Played = {
      element: this,
      keyframes: Array.isArray(keyframes) ? keyframes : [],
      options: typeof options === 'object' ? options : { duration: options },
      progress: 0,
      finish
    }
    played.push(entry)
    const animation = {
      finished,
      effect: { getComputedTiming: () => ({ progress: entry.progress }) }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the motion code reads only these two members.
    return animation as never
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(Element.prototype, 'animate')
})

describe('a message leaving the transcript', () => {
  it('takes the row out at once and draws its exit on a temporary layer', () => {
    const { rerender, container } = render(<Transcript rows={chat('a', 'b', 'c', 'd')} />)
    rerender(<Transcript rows={chat('a', 'b', 'd')} />)

    expect(container.querySelector('[data-native-chat-message-id="c"]')).toBeNull()
    expect(layer()?.textContent).toContain('c')
    expect(layer()?.getAttribute('aria-hidden')).toBe('true')
    expect(canvases()).toBe(1)
  })

  it('glides only the rows that moved, from where they were drawn', () => {
    const { rerender } = render(<Transcript rows={chat('a', 'b', 'c', 'd')} />)
    rerender(<Transcript rows={chat('a', 'b', 'd')} />)

    expect(translateOf(glideOf('a')!)).toBe(-40)
    expect(translateOf(glideOf('b')!)).toBe(-40)
    expect(glideOf('d')).toBeUndefined()
    expect(glideOf('a')!.options).toMatchObject({ ...EXIT_GLIDE, composite: 'replace' })
  })

  it('leaves no canvas, layer or column style behind', () => {
    const { rerender, container } = render(<Transcript rows={chat('a', 'b', 'c')} />)
    rerender(<Transcript rows={chat('a', 'c')} />)
    const column = container.querySelector<HTMLElement>('[data-native-chat-transcript-column]')!
    expect(column.style.isolation).toBe('isolate')

    advance(VAPOR_LIFETIME_MS - 60)
    expect(canvases()).toBe(1)
    advance(120)
    expect(canvases()).toBe(0)
    expect(layer()).toBeNull()
    expect(column.style.cssText).toBe('')
  })

  it('keeps rows in step when a second message leaves mid-glide', async () => {
    const { rerender } = render(<Transcript rows={chat('a', 'b', 'c', 'd')} />)
    rerender(<Transcript rows={chat('a', 'b', 'd')} />)
    const first = glideOf('a')!
    first.progress = 0.5
    advance(120)
    rerender(<Transcript rows={chat('a', 'd')} />)

    const second = glideOf('a')!
    expect(second).not.toBe(first)
    // The first glide keeps its remaining 20 px. The second only adds the new gap.
    expect(translateOf(second)).toBe(-40)
    expect(second.options.composite).toBe('add')
    expect(canvases()).toBe(2)

    first.finish()
    second.finish()
    await act(async () => {})
    advance(400)
    expect(canvases()).toBe(0)
    expect(layer()).toBeNull()
  })

  it('hands the sender name to the next message of the run', () => {
    const { rerender, container } = render(<Transcript rows={chat('a', 'b', 'c')} />)
    rerender(<Transcript rows={chat('b', 'c')} />)

    const name = container.querySelector('[data-row] [data-message-sender-header]')!
    const move = glides().find((entry) => entry.element === name)!
    // Its bubble stays put, so the name covers the deleted row's 40 px alone.
    expect(glideOf('b')).toBeUndefined()
    expect(translateOf(move)).toBe(-40)
    const copied = layer()!.querySelector<HTMLElement>('[data-message-sender-header]')!
    expect(copied.style.visibility).toBe('hidden')
  })

  it('fades the name of a message that joins the run above', () => {
    const rows = [
      { id: 'a', height: 40, sender: 'ben' },
      { id: 'b', height: 40, sender: 'ava' },
      { id: 'c', height: 40, sender: 'ben' }
    ]
    const { rerender, container } = render(<Transcript rows={rows} />)
    rerender(<Transcript rows={[rows[0]!, rows[2]!]} />)

    expect(
      container.querySelector(
        '[data-row][data-native-chat-message-id="c"] [data-message-sender-header]'
      )
    ).toBeNull()
    expect([...layer()!.children].map((ghost) => ghost.textContent)).toEqual(['avab', 'ben'])
    expect(canvases()).toBe(1)
  })

  it('fades a large batch without vapor', () => {
    const { rerender } = render(<Transcript rows={chat('a', 'b', 'c', 'd', 'e', 'f')} />)
    rerender(<Transcript rows={chat('f')} />)
    expect(layer()!.children).toHaveLength(5)
    expect(canvases()).toBe(0)
  })

  it('does not animate new messages, another conversation or a replaced page', () => {
    const { rerender } = render(<Transcript rows={chat('a', 'b')} />)
    rerender(<Transcript rows={chat('a', 'b', 'c')} />)
    rerender(<Transcript rows={chat('x', 'y')} />)
    rerender(<Transcript rows={chat('x')} chat="b" />)
    expect(played).toEqual([])
    expect(layer()).toBeNull()
  })

  it('clears a running exit when the transcript closes', () => {
    const { rerender, unmount } = render(<Transcript rows={chat('a', 'b')} />)
    rerender(<Transcript rows={chat('b')} />)
    unmount()
    advance(50)
    expect(canvases()).toBe(0)
  })
})

describe('a message coming back', () => {
  it('fades in at its place while its neighbors make room', () => {
    const { rerender, container } = render(<Transcript rows={chat('a', 'b', 'c')} />)
    rerender(<Transcript rows={chat('a', 'c')} />)
    glides().forEach((entry) => {
      entry.progress = 1
    })
    advance(400)
    played = []
    rerender(<Transcript rows={chat('a', 'b', 'c')} />)

    expect(translateOf(glideOf('a')!)).toBe(40)
    const bubble = container.querySelector('[data-native-chat-message-id="b"] .bubble')
    expect(played.find((entry) => entry.element === bubble)?.keyframes).toEqual([
      { opacity: 0, scale: '0.96' },
      { opacity: 1, scale: '1' }
    ])
    expect(canvases()).toBe(0)
  })
})

describe('with reduced motion', () => {
  it('fades for 120 ms without vapor, then closes the gap in one step', async () => {
    stubMotionPreference(true)
    const { rerender } = render(<Transcript rows={chat('a', 'b', 'c')} />)
    rerender(<Transcript rows={chat('a', 'c')} />)

    expect(canvases()).toBe(0)
    const fade = played.find((entry) => 'opacity' in entry.keyframes[0]!)!
    expect(fade.options).toMatchObject({ duration: 120, easing: 'linear' })
    // The hold keeps rows still until the fade ends, then drops them into place without travel.
    expect(glides().map((entry) => entry.options)).toEqual([
      expect.objectContaining({ ...REDUCED_HOLD, easing: 'steps(1, end)' })
    ])
    fade.finish()
    await act(async () => {})
    expect(layer()).toBeNull()
  })
})
