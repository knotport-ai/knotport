// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DECODE_HIGHLIGHT, SOFT_EDGE_LEVELS, softEdgeHighlightName } from './soft-edge-tint'
import type { StreamingTextSurfaceOptions } from './streaming-text-painter'

type FakeRange = { startContainer: Node; startOffset: number; endOffset: number }

let registry: Map<string, Set<FakeRange>>
let clock = 0
let rules = ''
let frames = new Map<number, (at: number) => void>()
let nextFrame = 0

class FakeHighlight extends Set<FakeRange> {
  priority = 0
}

class FakeStaticRange {
  startContainer: Node
  endContainer: Node
  startOffset: number
  endOffset: number
  constructor(init: StaticRangeInit) {
    this.startContainer = init.startContainer
    this.endContainer = init.endContainer
    this.startOffset = init.startOffset
    this.endOffset = init.endOffset
  }
}

beforeEach(() => {
  vi.resetModules()
  clock = 1000
  frames = new Map()
  registry = new Map()
  vi.stubGlobal('Highlight', FakeHighlight)
  vi.stubGlobal('StaticRange', FakeStaticRange)
  vi.stubGlobal('CSS', { highlights: registry })
  vi.stubGlobal(
    'CSSStyleSheet',
    class {
      cssRules: CSSRule[] = []
      replaceSync(css: string): void {
        rules = css
      }
    }
  )
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.stubGlobal('requestAnimationFrame', (step: (at: number) => void) => {
    frames.set(++nextFrame, step)
    return nextFrame
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id))
  // Nothing lays out here, so letters are measured where they are drawn.
  vi.stubGlobal('ResizeObserver', undefined)
  // Between frames the paced clock sleeps on a timer.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  Object.defineProperty(document, 'adoptedStyleSheets', {
    value: [],
    writable: true,
    configurable: true
  })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function runFrames(count: number): void {
  for (let index = 0; index < count; index++) {
    clock += 1000 / 60
    vi.advanceTimersByTime(1000 / 60)
    const due = [...frames.values()]
    frames.clear()
    due.forEach((step) => step(clock))
  }
}

const painted = (name: string): string =>
  [...(registry.get(name) ?? [])]
    .map(({ startContainer, startOffset, endOffset }) =>
      startContainer.textContent!.slice(startOffset, endOffset)
    )
    .join('')

const softEdge = (): string =>
  Array.from({ length: SOFT_EDGE_LEVELS }, (_, level) =>
    painted(softEdgeHighlightName(level))
  ).join('')

async function attach(html: string, options: StreamingTextSurfaceOptions) {
  const root = document.createElement('div')
  root.innerHTML = html
  document.body.append(root)
  const { attachStreamingText } = await import('./streaming-text-painter')
  return { root, surface: attachStreamingText(root, options) }
}

// A mutation observer reports in a microtask, before the frame is drawn.
const drawn = (): Promise<void> => Promise.resolve()

it('hides new words at first, plays them once, and leaves the text as it was', async () => {
  const { root } = await attach('<p>Already here.</p>', { kind: 'soft-edge' })
  root.insertAdjacentHTML('beforeend', '<p>New words</p>')
  await drawn()
  expect(painted(softEdgeHighlightName(0))).toBe('Newwords')
  runFrames(10)
  expect(softEdge().length).toBeGreaterThan(0)
  runFrames(120)
  expect(softEdge()).toBe('')
  expect(root.innerHTML).toBe('<p>Already here.</p><p>New words</p>')
  // Settled: no frame is asked for.
  expect(frames.size).toBe(0)
  // The same text in new elements is not new text.
  root.lastElementChild!.innerHTML = '<strong>New</strong> words'
  await drawn()
  expect(softEdge()).toBe('')
  expect(frames.size).toBe(0)
})

it('decodes code but not prose around it, in a layer nothing reads', async () => {
  const { root } = await attach('', { kind: 'soft-edge' })
  root.innerHTML = '<pre data-native-chat-code-content><code>x = 3.14 + 1,000</code></pre>'
  await drawn()
  expect(softEdge()).toBe('')
  expect(painted(DECODE_HIGHLIGHT)).toBe('x=3.14+1,000')
  runFrames(6)
  const layer = root.querySelector('[data-native-chat-decode-layer]')!
  expect(layer.getAttribute('aria-hidden')).toBe('true')
  expect(layer.childElementCount).toBeLessThanOrEqual(7)
  expect(root.textContent).toBe('x = 3.14 + 1,000')
  runFrames(120)
  expect(root.querySelector('[data-native-chat-decode-layer]')).toBeNull()
  expect(painted(DECODE_HIGHLIGHT)).toBe('')
})

it("plays only a step's changed words, and a long output not at all", async () => {
  const { root } = await attach('Ran 3 commands', { kind: 'step' })
  root.textContent = 'Ran 4 commands'
  await drawn()
  expect(painted(DECODE_HIGHLIGHT)).toBe('4commands')
  runFrames(120)
  root.textContent = `Ran 4 commands ${'output '.repeat(40)}`
  await drawn()
  expect(painted(DECODE_HIGHLIGHT)).toBe('')
})

it('shows text that came while the window was not drawing', async () => {
  const { root, surface } = await attach('', { kind: 'soft-edge' })
  root.innerHTML = '<p>Caught up</p>'
  surface.settle()
  expect(softEdge()).toBe('')
  root.innerHTML = '<p>Caught up and more</p>'
  await drawn()
  expect(softEdge()).toBe('andmore')
})

it('lets go once it has ended and settled', async () => {
  const { root, surface } = await attach('', { kind: 'soft-edge' })
  root.innerHTML = '<p>Last words</p>'
  surface.end()
  expect(softEdge()).toBe('Lastwords')
  runFrames(120)
  root.innerHTML = '<p>Last words, edited</p>'
  await drawn()
  expect(softEdge()).toBe('')
})

it.each([
  ['the playing text alone where highlights inherit', 'rgba(0, 0, 0, 0)', false],
  ['every element in it where they do not', 'rgb(0, 0, 0)', true]
])('styles %s', async (_, childColor, reachesDescendants) => {
  const child = document.createElement('span')
  child.style.color = childColor
  vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue(child.style)
  const { attachStreamingText } = await import('./streaming-text-painter')
  const root = document.createElement('p')
  root.textContent = 'New words'
  document.body.append(root)
  attachStreamingText(root, { kind: 'soft-edge', playsFromStart: true })
  expect(rules.includes('] ::highlight(')).toBe(reachesDescendants)
  expect(document.body.children).toHaveLength(1)
})
