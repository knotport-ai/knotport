// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useMemo } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  KpUiImageFound,
  KpUiImageQuery,
  KpUiImageResult
} from '../../../../../shared/kp-ui/kp-ui-image-search'
import { NativeChatMarkdown } from '../markdown/NativeChatMarkdown'
import {
  NativeChatBotKickoffContext,
  type NativeChatBotKickoffView
} from '../native-chat-bot-kickoff-view'
import { NativeChatInSubagentSheet } from '../subagents/native-chat-subagent-sheet-context'
import { clearKpUiImages } from './kp-ui-image-cache'
import { KpUiMessageScope } from './KpUiMessageScope'
import { KpUiReplyCodeBlock } from './KpUiReplyCodeBlock'
import { KP_UI_COPIED_MS } from './use-kp-ui-copy'

beforeEach(() => {
  clearKpUiImages()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Block({ source }: { source: string }): React.JSX.Element {
  const content = `\`\`\`kp-ui\n${source}\n\`\`\`\n`
  const chat = useMemo(
    (): NativeChatBotKickoffView => ({
      live: false,
      send: () => Promise.resolve(true),
      sendBlockedReason: () => undefined,
      bot: null,
      sessionId: 'session',
      firstScreen: null,
      firstKickoffId: null
    }),
    []
  )
  return (
    <TooltipProvider>
      <NativeChatBotKickoffContext.Provider value={chat}>
        <NativeChatInSubagentSheet value={false}>
          <KpUiMessageScope messageId="m1" content={content}>
            <NativeChatMarkdown
              rowKey="m1"
              content={content}
              streaming={false}
              variant="document"
              renderCodeBlock={KpUiReplyCodeBlock}
            />
          </KpUiMessageScope>
        </NativeChatInSubagentSheet>
      </NativeChatBotKickoffContext.Provider>
    </TooltipProvider>
  )
}

const draw = (source: string): HTMLElement => render(<Block source={source} />).container
const part = (container: HTMLElement, name: string): HTMLElement[] => [
  ...container.querySelectorAll<HTMLElement>(`[data-kp-ui="${name}"]`)
]
const texts = (container: HTMLElement): string[] =>
  part(container, 'Text').map((element) => element.textContent ?? '')

/** Lets promises the press started settle inside React's batch. */
const settle = (): Promise<void> => act(() => Promise.resolve())

function photo(url: string, more: Partial<KpUiImageFound> = {}): KpUiImageFound {
  return {
    found: true,
    url,
    thumbnailUrl: null,
    width: null,
    height: null,
    alt: null,
    credit: null,
    creditUrl: null,
    source: null,
    cached: false,
    ...more
  }
}

function stubSearch(answer: (query: KpUiImageQuery) => KpUiImageResult) {
  const searchImage = vi.fn((query: KpUiImageQuery) =>
    Promise.resolve({ ok: true as const, value: answer(query) })
  )
  vi.stubGlobal('api', { people: { searchImage } })
  return searchImage
}

describe('copying', () => {
  it('puts the value on the clipboard and says so for a moment', async () => {
    vi.useFakeTimers()
    const writeClipboardText = vi.fn(() => Promise.resolve())
    vi.stubGlobal('api', { ui: { writeClipboardText } })
    const container = draw('<State n={3} /><Button copy={[n, n * 2]}>Copy</Button>')
    const button = part(container, 'Button')[0]!
    fireEvent.click(button)
    await settle()
    expect(writeClipboardText).toHaveBeenCalledWith('3\n6')
    expect(button.dataset.copied).toBe('true')
    act(() => vi.advanceTimersByTime(KP_UI_COPIED_MS - 1))
    expect(button.dataset.copied).toBe('true')
    act(() => vi.advanceTimersByTime(1))
    expect(button.dataset.copied).toBeUndefined()
  })
})

describe('form controls', () => {
  it('ticks a cell, an item in a list, and a to-do that changes its own list', () => {
    const container = draw(
      [
        '<State ok={false} picked={["a"]} todo={[{ id: 1, done: false }]} />',
        '<Checkbox bind="ok" label="Agree" />',
        '<Checkbox bind="picked" value="b" label="B" />',
        '<Each of={todo}><Checkbox checked={item.done} label="Walk" set={{ todo: update(todo, item.id, { done: checked }) }} /></Each>',
        '<Text>{ok} {join(picked, "+")} {count(filter(todo, (t) => t.done))}</Text>'
      ].join('')
    )
    expect(texts(container)).toEqual(['No a 0'])
    for (const box of container.querySelectorAll('[data-kp-ui="Checkbox"] button')) {
      fireEvent.click(box)
    }
    expect(texts(container)).toEqual(['Yes a+b 1'])
  })

  it('keeps a typed number a number, and nudges it by its step within its limits', () => {
    const container = draw(
      '<State amount={9.8} /><Input bind="amount" type="number" step={0.1} max={10} label="Amount" /><Text>{amount * 2}</Text>'
    )
    const field = screen.getByLabelText('Amount')
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(texts(container)).toEqual(['19.8'])
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    fireEvent.keyDown(field, { key: 'ArrowUp' })
    expect(texts(container)).toEqual(['20'])
    fireEvent.change(field, { target: { value: '1,250.5' } })
    expect(texts(container)).toEqual(['2,501'])
    fireEvent.blur(field)
    expect(texts(container)).toEqual(['20'])
    fireEvent.change(field, { target: { value: 'many' } })
    expect(texts(container)[0]).not.toMatch(/NaN/)
  })

  it('shows the picked option of a menu, and nothing it does not offer', () => {
    const container = draw(
      '<State city="osaka" /><Select bind="city" label="City" options={[{ value: "kyoto", label: "Kyoto" }, { value: "osaka", label: "Osaka" }]} /><Button set={{ city: "nara" }}>Elsewhere</Button>'
    )
    const trigger = container.querySelector('[data-kp-ui="Select"] button')!
    expect(trigger.textContent).toContain('Osaka')
    fireEvent.click(screen.getByText('Elsewhere'))
    expect(trigger.textContent).not.toContain('Osaka')
    expect(trigger.textContent).not.toContain('nara')
  })
})

describe('timer', () => {
  it('counts down only while running, tells its cell, and stops at zero', () => {
    vi.useFakeTimers()
    const container = draw(
      '<State phase="idle" /><Timer bind="phase" seconds={3} /><Text>{phase}</Text>'
    )
    const timer = part(container, 'Timer')[0]!
    const clock = () => screen.getByRole('timer').textContent
    expect(clock()).toBe('0:03')
    expect(vi.getTimerCount()).toBe(0)
    fireEvent.click(screen.getByText('Start'))
    expect(texts(container)).toEqual(['running'])
    act(() => vi.advanceTimersByTime(1100))
    expect(clock()).toBe('0:02')
    fireEvent.click(screen.getByText('Pause'))
    expect(timer.dataset.status).toBe('paused')
    expect(vi.getTimerCount()).toBe(0)
    act(() => vi.advanceTimersByTime(5000))
    expect(clock()).toBe('0:02')
    fireEvent.click(screen.getByText('Resume'))
    // Each wake schedules the next once React has drawn the second it turned.
    for (let tick = 0; tick < 3; tick += 1) {
      act(() => vi.advanceTimersByTime(1000))
    }
    expect(timer.dataset.status).toBe('done')
    expect(clock()).toBe('0:00')
    expect(texts(container)).toEqual(['done'])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('carousel', () => {
  it('draws one card per item and picks one by pressing it or an arrow', () => {
    const container = draw(
      [
        '<State day={2} days={[{ id: 1, name: "Arrive" }, { id: 2, name: "Temples" }, { id: 3, name: "Leave" }]} />',
        '<Carousel of={days} bind="day"><Text>{item.name}</Text></Carousel>',
        '<Pills bind="day" options={[{ value: 1, label: "One" }, { value: 3, label: "Three" }]} />'
      ].join('')
    )
    const slides = () => [...container.querySelectorAll<HTMLElement>('[data-kp-ui-slide]')]
    const picked = () => slides().findIndex((slide) => slide.dataset.picked === 'true')
    expect(slides().map((slide) => slide.textContent)).toEqual(['Arrive', 'Temples', 'Leave'])
    expect(picked()).toBe(1)
    fireEvent.click(screen.getByLabelText('Next'))
    expect(picked()).toBe(2)
    fireEvent.click(slides()[0]!.querySelector('button[aria-pressed]')!)
    expect(picked()).toBe(0)
    fireEvent.click(screen.getByText('Three'))
    expect(picked()).toBe(2)
  })

  it('lays out written cards without a list', () => {
    const container = draw('<Carousel><Text>One</Text><Text>Two</Text></Carousel>')
    expect(container.querySelectorAll('[data-kp-ui-slide]')).toHaveLength(2)
    expect(container.querySelector('[data-kp-ui-slide] button')).toBeNull()
  })
})

describe('rich table cells', () => {
  it('draws a badge and a meter inside a cell', () => {
    const container = draw(
      [
        '<State done={3} />',
        '<Table>',
        '| Step | State | Progress |',
        '| --- | --- | --- |',
        '| Build | <Badge tone={done > 2 ? "success" : "warning"}>Up</Badge> | <Meter value={done} max={5} /> |',
        '</Table>'
      ].join('\n')
    )
    const table = part(container, 'Table')[0]!
    expect(table.textContent).toContain('Up')
    expect(table.textContent).not.toContain('<Badge')
    expect(table.querySelectorAll('[data-kp-ui="Badge"]')).toHaveLength(1)
    expect(table.querySelectorAll('[data-kp-ui="Meter"]')).toHaveLength(1)
  })
})

describe('photos', () => {
  it('asks once for a photo, fades it in, and credits who took it', async () => {
    const searchImage = stubSearch(() =>
      photo('https://images.example.test/kyoto.jpg', {
        alt: 'A temple in Kyoto',
        credit: 'Photo by A. Walker',
        creditUrl: 'https://images.example.test/kyoto',
        source: 'Example Photos'
      })
    )
    const container = draw(
      '<SearchImage query="Kyoto temple" aspect="square" /><SearchImage query="kyoto temple" aspect="square" />'
    )
    await settle()
    expect(searchImage).toHaveBeenCalledTimes(1)
    expect(searchImage).toHaveBeenCalledWith({ query: 'Kyoto temple', aspect: 'square' })
    const image = container.querySelector('img')!
    expect(image.getAttribute('alt')).toBe('A temple in Kyoto')
    expect(image.className).toContain('opacity-0')
    const credit = container.querySelector('figcaption')!
    // Its line is there from the start, so the credit moves nothing when it shows.
    expect(credit.classList).toContain('invisible')
    fireEvent.load(image)
    expect(image.className).toContain('opacity-100')
    expect(credit.classList).not.toContain('invisible')
    expect(credit.textContent).toBe('Photo by A. Walker')
  })

  it('stands a quiet panel in for a photo that is not found, offline or broken', async () => {
    stubSearch(({ query }) =>
      query === 'nowhere at all'
        ? { found: false, reason: 'no_match' }
        : query === 'away place'
          ? { found: false, reason: 'upstream_unavailable' }
          : photo('https://images.example.test/broken.jpg')
    )
    const container = draw(
      '<SearchImage query="nowhere at all" /><SearchImage query="away place" /><SearchImage query="broken photo" /><SearchImage query="https://example.test/x.png" />'
    )
    await settle()
    fireEvent.error(container.querySelector('img')!)
    const panels = [...container.querySelectorAll('[data-kp-ui="SearchImage"]')].map(
      (figure) => figure.textContent
    )
    expect(panels).toEqual([
      'nowhere at allNo photo found',
      'away placePhoto unavailable',
      'broken photoPhoto unavailable',
      'No photo found'
    ])
    expect(container.querySelector('img')).toBeNull()
  })

  it('shows a panel when the app has no photo search', async () => {
    draw('<SearchImage query="Lisbon tram" alt="A yellow tram" />')
    await settle()
    expect(screen.getByRole('img', { name: 'A yellow tram' }).textContent).toContain(
      'Photo unavailable'
    )
  })
})

describe('map', () => {
  const trip = [
    '<State stop="b" stops={[{ id: "a", name: "Station", lat: 35.0116, lng: 135.7681, kind: "transit" }, { id: "b", name: "Temple", lat: 34.9949, lng: 135.785, kind: "sight" }, { id: "c", name: "Market", lat: 35.005, lng: 135.7649, kind: "food" }]} />',
    '<Map bind="stop" route label="Day one"><Each of={stops}><MapMarker id={item.id} lat={item.lat} lng={item.lng} label={item.name} category={item.kind} /></Each></Map>',
    '<Pills bind="stop" options={map(stops, (s) => ({ value: s.id, label: s.name }))} />',
    '<Text>{find(stops, (s) => s.id == stop).name}</Text>'
  ].join('')

  it('draws every stop in order along a route, with no frame or tiles', () => {
    const container = draw(trip)
    const map = part(container, 'Map')[0]!
    const pins = [...map.querySelectorAll<HTMLElement>('[data-kp-ui-stop]')]
    expect(pins.map((pin) => pin.getAttribute('aria-label'))).toEqual([
      '1. Station',
      '2. Temple',
      '3. Market'
    ])
    expect(map.querySelector('[data-kp-ui-route]')).not.toBeNull()
    expect(map.querySelector('iframe, img')).toBeNull()
    expect(map.innerHTML).not.toMatch(/NaN|Infinity/)
  })

  it('keeps the map, the list beside it and the text in step', () => {
    const container = draw(trip)
    const pressed = () =>
      [...container.querySelectorAll<HTMLElement>('[data-kp-ui-stop]')]
        .filter((pin) => pin.getAttribute('aria-pressed') === 'true')
        .map((pin) => pin.dataset.kpUiStop)
    expect(pressed()).toEqual(['b'])
    fireEvent.click(screen.getByLabelText('3. Market'))
    expect(pressed()).toEqual(['c'])
    expect(texts(container)).toEqual(['Market'])
    fireEvent.click(screen.getByRole('radio', { name: 'Station' }))
    expect(pressed()).toEqual(['a'])
    expect(texts(container)).toEqual(['Station'])
  })

  it('zooms in and back out to fit every stop', () => {
    const container = draw(trip)
    const spot = () => container.querySelector<HTMLElement>('[data-kp-ui-stop="a"]')!.style.left
    const fitted = spot()
    fireEvent.click(screen.getByLabelText('Zoom in'))
    expect(spot()).not.toBe(fitted)
    fireEvent.click(screen.getByLabelText('Show every stop'))
    expect(spot()).toBe(fitted)
  })
})
