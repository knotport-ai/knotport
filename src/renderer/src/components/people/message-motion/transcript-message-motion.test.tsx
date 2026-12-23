// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flyMessageFromComposer } from './message-flight'
import { captureSendOrigin, takeSendOrigin } from './send-origin'
import {
  liveMessages,
  useTranscriptMessageMotion,
  type TranscriptMotionMessage
} from './use-transcript-message-motion'

const NOW = Date.parse('2026-12-23T10:00:00Z')
const entry = (
  id: string,
  over: Partial<TranscriptMotionMessage> = {}
): TranscriptMotionMessage => ({
  id,
  createdAt: new Date(NOW).toISOString(),
  body: `Message ${id}`,
  isOwn: false,
  ...over
})

let reduced = false
const animate = vi.fn()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  reduced = false
  animate.mockReset()
  animate.mockImplementation(() => {
    const motion = { finished: new Promise(() => {}), cancel: vi.fn(), pause: vi.fn() }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: callers only await, hold or cancel it.
    return motion as unknown as Animation
  })
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.querySelectorAll('[data-contact-message]').length * 40
  })
  HTMLElement.prototype.animate = animate
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  takeSendOrigin('')
})

function Transcript({
  messages,
  threadKey = 'a',
  following = true
}: {
  messages: TranscriptMotionMessage[]
  threadKey?: string
  following?: boolean
}): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const followingRef = useRef(following)
  useTranscriptMessageMotion({ scrollRef, followingRef, messages, threadKey })
  return (
    <div ref={scrollRef}>
      <div>
        <div data-native-chat-transcript-column="">
          {messages.map((message) => (
            <div
              key={message.id}
              data-contact-message={message.id}
              data-native-chat-message-author={message.id.startsWith('bot') ? 'agent' : 'peer'}
            >
              <span>Name</span>
              <div data-message-content="" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

const animated = (): string[] =>
  animate.mock.contexts.map((element) =>
    element instanceof HTMLElement ? (element.dataset.contactMessage ?? 'column') : 'other'
  )

it('raises a new message and slides the transcript up to make room', () => {
  const first = entry('1')
  const view = render(<Transcript messages={[first]} />)
  expect(animate).not.toHaveBeenCalled()
  view.rerender(<Transcript messages={[first, entry('2')]} />)
  expect(animated()).toEqual(['column', '2'])
  expect(animate.mock.calls[0]![0][0]).toEqual({ transform: 'translateY(40px)' })
  expect(animate.mock.calls[0]![1].duration).toBe(360)
  expect(animate.mock.calls[1]![0][0]).toMatchObject({
    opacity: 0,
    transform: 'translateY(8px) scale(0.97)'
  })
  expect(animate.mock.calls[1]![1].duration).toBe(280)
})

it('gives a message that comes back no second entrance', () => {
  const first = entry('1')
  const second = entry('2')
  const view = render(<Transcript messages={[first, second]} />)
  view.rerender(<Transcript messages={[first]} />)
  view.rerender(<Transcript messages={[first, second]} />)
  expect(animate).not.toHaveBeenCalled()
  view.rerender(<Transcript messages={[first, second, entry('3')]} />)
  expect(animated()).toEqual(['column', '3'])
})

it("holds a bot's name still while its reply rises", () => {
  const first = entry('1')
  const view = render(<Transcript messages={[first]} following={false} />)
  view.rerender(<Transcript messages={[first, entry('bot-1')]} following={false} />)
  expect(animate.mock.contexts).toEqual([
    view.container.querySelector('[data-contact-message="bot-1"] [data-message-content]')
  ])
})

it('leaves self-animated messages and their room to the component that moves them', () => {
  const first = entry('1')
  const view = render(<Transcript messages={[first]} />)
  view.rerender(<Transcript messages={[first, entry('2', { selfAnimated: true })]} />)
  expect(animate).not.toHaveBeenCalled()
  view.rerender(<Transcript messages={[first, entry('2', { selfAnimated: true }), entry('3')]} />)
  expect(animated()).toEqual(['column', '3'])
})

it('ends an entrance under way when another component takes the message over', () => {
  const first = entry('1')
  const second = entry('2')
  const view = render(<Transcript messages={[first]} />)
  view.rerender(<Transcript messages={[first, second]} />)
  expect(animated()).toEqual(['column', '2'])
  const cancels = animate.mock.results.map((result) => result.value.cancel)
  view.rerender(
    <Transcript
      messages={[first, { ...second, selfAnimated: true }, entry('3', { selfAnimated: true })]}
    />
  )
  for (const cancel of cancels) {
    expect(cancel).toHaveBeenCalledOnce()
  }
  expect(animate).toHaveBeenCalledTimes(2)
})

it('flies one line of text even when its time takes a line below', () => {
  const bubble = document.createElement('div')
  bubble.innerHTML = '<div data-message-text="">On my way</div><span data-message-meta=""></span>'
  bubble.style.lineHeight = '20px'
  document.body.append(bubble)
  const text = bubble.querySelector<HTMLElement>('[data-message-text]')!
  text.style.lineHeight = '20px'
  text.style.padding = '0px'
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(120)
  let textHeight = 20
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return this === text ? textHeight : textHeight + 32
  })
  const origin = { text: 'On my way', left: 20, top: 500, at: 0 }
  const land = flyMessageFromComposer(bubble, origin, (rect) => rect.top)
  expect(land).not.toBeNull()
  expect(bubble.style.visibility).toBe('hidden')
  land?.()
  expect(bubble.style.visibility).toBe('')
  textHeight = 40
  expect(flyMessageFromComposer(bubble, origin, (rect) => rect.top)).toBeNull()
  bubble.remove()
})

it('does not move a reader who scrolled away', () => {
  const first = entry('1')
  const view = render(<Transcript messages={[first]} following={false} />)
  view.rerender(<Transcript messages={[first, entry('2')]} following={false} />)
  expect(animated()).toEqual(['2'])
})

it('stays still for another chat, reduced motion and earlier messages', () => {
  const first = entry('1')
  const view = render(<Transcript messages={[first]} />)
  view.rerender(<Transcript messages={[entry('0'), first]} />)
  view.rerender(<Transcript messages={[entry('8'), entry('9')]} threadKey="b" />)
  reduced = true
  view.rerender(<Transcript messages={[entry('8'), entry('9'), entry('10')]} threadKey="b" />)
  expect(animate).not.toHaveBeenCalled()
})

it('treats bulk, old and first-load messages as history', () => {
  const old = entry('2', { createdAt: new Date(NOW - 120_000).toISOString() })
  expect(liveMessages('1', [entry('1'), old], NOW)).toEqual([])
  expect(
    liveMessages(
      '1',
      ['1', '2', '3', '4', '5'].map((id) => entry(id)),
      NOW
    )
  ).toEqual([])
  expect(liveMessages(null, [entry('1')], NOW)).toEqual([])
  expect(liveMessages(null, [entry('1', { isOwn: true })], NOW)).toHaveLength(1)
  expect(liveMessages('gone', [entry('1')], NOW)).toEqual([])
})

it('captures the composer only for one line of plain text, and gives it out once', () => {
  const editor = document.createElement('div')
  editor.className = 'ProseMirror'
  editor.textContent = 'On my way'
  document.body.append(editor)
  const line = new DOMRect(20, 500, 80, 18)
  const rectList = (...rects: DOMRect[]): DOMRectList =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the capture only spreads the list.
    rects as unknown as DOMRectList
  const rects = vi.spyOn(Range.prototype, 'getClientRects')
  rects.mockReturnValue(rectList(line))

  captureSendOrigin(editor, 'On my way', true)
  expect(takeSendOrigin('Something else')).toBeNull()
  expect(takeSendOrigin('On my way')).toMatchObject({ left: 20, top: 500 })
  expect(takeSendOrigin('On my way')).toBeNull()

  captureSendOrigin(editor, 'On my way', false)
  expect(takeSendOrigin('On my way')).toBeNull()
  captureSendOrigin(editor, 'On\nmy way', true)
  expect(takeSendOrigin('On\nmy way')).toBeNull()
  rects.mockReturnValue(rectList(line, new DOMRect(20, 520, 80, 18)))
  captureSendOrigin(editor, 'On my way', true)
  expect(takeSendOrigin('On my way')).toBeNull()
  rects.mockReturnValue(rectList(line))
  reduced = true
  captureSendOrigin(editor, 'On my way', true)
  expect(takeSendOrigin('On my way')).toBeNull()
  editor.remove()
})
