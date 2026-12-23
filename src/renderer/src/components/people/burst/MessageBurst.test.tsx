// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  type MessageView
} from '../../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../../shared/conversations/people'
import { ContactChatMessageRow } from '../ContactChatMessageRow'
import { burstMotionMessages } from './use-burst-motion-messages'
import { forgetExpansions } from './burst-fold-memory'
import { BURST_SPRING, BurstSpring } from './burst-spring'
import { liveArrivals, MessageBurst } from './MessageBurst'

const NOW = new Date(2026, 11, 22, 10, 0, 0).getTime()
const PERSON = { name: 'Lin', face: { kind: 'generated', seed: 'lin' } } as const
const BODIES = ['hey', 'about the launch', 'who owns it', 'now']

const part = (
  index: number,
  sentAt: number,
  overrides: Partial<MessageView> = {}
): MessageView => ({
  clientId: ClientMessageIdSchema.parse(`0193a600-0000-7000-8000-00000000000${index + 1}`),
  serverId: null,
  serverSeq: index + 1,
  conversationId: ConversationIdSchema.parse('0193a600-1122-7000-8abc-001122334499'),
  senderId: AccountIdSchema.parse('acct_11111111111111111111111111111111'),
  senderKind: 'person',
  senderBotId: null,
  kind: 'text',
  body: BODIES[index % BODIES.length]!,
  metadata: {},
  createdAt: new Date(sentAt).toISOString(),
  state: 'read',
  failureReason: null,
  ...overrides
})
/** `count` messages three seconds apart, the last one `ageMs` ago. */
const parts = (count: number, ageMs = 60_000): MessageView[] =>
  Array.from({ length: count }, (_, index) =>
    part(index, NOW - ageMs - (count - 1 - index) * 3_000)
  )

type Options = Partial<Parameters<typeof MessageBurst>[0]>

const element = (messages: readonly MessageView[], options: Options = {}): React.JSX.Element => (
  <TooltipProvider>
    <MessageBurst
      parts={messages}
      isOwn
      showHeader
      continuesGroup={false}
      person={PERSON}
      mentionHints={[]}
      latestMessageKey={messages.at(-1)!.clientId}
      highlightedMessageId={null}
      selectionMode={false}
      renderRow={(message, index) => (
        <ContactChatMessageRow
          key={message.clientId}
          message={message}
          isOwn
          showHeader={index === 0}
          person={PERSON}
          onRetry={() => {}}
          onDiscard={() => {}}
          onReply={() => {}}
        />
      )}
      {...options}
    />
  </TooltipProvider>
)

function show(messages: readonly MessageView[], options?: Options) {
  const view = render(element(messages, options))
  const all = (selector: string): HTMLElement[] => [
    ...view.container.querySelectorAll<HTMLElement>(selector)
  ]
  return {
    all,
    badge: () => all('[data-burst-badge]')[0] ?? null,
    bubbles: () => all('[data-chat-bubble]'),
    folded: () => all('[data-message-burst]')[0]!.dataset.burstFolded,
    update: (next: readonly MessageView[], nextOptions?: Options) =>
      view.rerender(element(next, nextOptions))
  }
}

const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))

function setReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduced-motion'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {}
  }))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  setReducedMotion(false)
  forgetExpansions()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function expectAtRest(view: ReturnType<typeof show>): void {
  expect(view.all('[data-burst-layers], filter, svg filter')).toHaveLength(0)
  expect(view.all('*').filter((node) => node.style.filter !== '')).toEqual([])
  const root = view.all('[data-message-burst]')[0]!
  expect([root.style.height, root.style.overflow]).toEqual(['', ''])
  expect(view.bubbles().filter((bubble) => bubble.style.opacity !== '')).toEqual([])
}

describe('MessageBurst', () => {
  it('leaves one or two messages as ordinary bubbles, with no badge', () => {
    for (const count of [1, 2]) {
      const view = show(parts(count))
      expect(view.bubbles()).toHaveLength(count)
      expect(view.badge()).toBeNull()
      expect(view.folded()).toBeUndefined()
      expectAtRest(view)
      cleanup()
    }
  })

  it('shows three or more settled messages as one bubble that counts them', () => {
    for (const count of [3, 4]) {
      const view = show(parts(count))
      expect(view.bubbles()).toHaveLength(1)
      expect(view.badge()?.textContent).toBe(String(count))
      expect(view.badge()?.getAttribute('aria-expanded')).toBe('false')
      expect(view.all('[data-burst-part]').map((node) => node.textContent)).toEqual(
        BODIES.slice(0, count)
      )
      expectAtRest(view)
      cleanup()
    }
  })

  it('stays open when its first message is deleted and the rest go by a new ID', () => {
    const messages = parts(4)
    const view = show(messages)
    fireEvent.click(view.badge()!)
    expect(view.folded()).toBe('false')
    cleanup()
    expect(show(messages.slice(1)).folded()).toBe('false')
  })

  it('folds a live burst once its sender pauses, keeping the real count throughout', () => {
    const live = parts(4, 0)
    const view = show(live.slice(0, 2))
    view.update(live.slice(0, 3))
    expect(view.badge()?.textContent).toBe('3')
    expect(view.folded()).toBe('false')
    pass(1_000)
    view.update(live)
    expect(view.badge()?.textContent).toBe('4')
    pass(1_000)
    expect(view.folded()).toBe('false')
    pass(2_000)
    expect(view.folded()).toBe('true')
    expect(view.badge()?.textContent).toBe('4')
    pass(2_000)
    expect(view.bubbles()).toHaveLength(1)
    expectAtRest(view)
  })

  it('opens from the bubble or the badge, and folds from any bubble or Escape', () => {
    const view = show(parts(4))
    const settle = (count: number): void => {
      pass(2_000)
      expect(view.bubbles()).toHaveLength(count)
      expect(view.badge()?.textContent).toBe('4')
      expectAtRest(view)
    }
    fireEvent.click(view.bubbles()[0]!)
    settle(4)
    expect(view.all('[data-message-hover-actions]')).toHaveLength(4)
    expect(view.all('[data-message-meta] time')).toHaveLength(4)
    expect(view.all('[data-receipt-state="read"]')).toHaveLength(4)
    fireEvent.click(view.bubbles()[2]!)
    settle(1)
    fireEvent.click(view.badge()!)
    settle(4)
    fireEvent.keyDown(view.bubbles()[1]!, { key: 'Escape' })
    settle(1)
    expect(document.activeElement).toBe(view.badge())
  })

  it('leaves the buttons inside an open bubble to do their own work', () => {
    const view = show(parts(3))
    fireEvent.click(view.badge()!)
    pass(2_000)
    fireEvent.click(view.all('[data-message-hover-actions] button')[0]!)
    expect(view.folded()).toBe('false')
  })

  it('draws layers only while it moves, and none of them hold a message', () => {
    const view = show(parts(4))
    fireEvent.click(view.badge()!)
    pass(60)
    const [layers] = view.all('[data-burst-layers]')
    expect(layers?.getAttribute('aria-hidden')).toBe('true')
    expect(layers?.querySelector('[data-contact-message], [id^="message-"] button')).toBeNull()
    pass(2_000)
    expectAtRest(view)
  })

  it('crossfades in 120ms with no layer or filter under reduced motion', () => {
    setReducedMotion(true)
    vi.stubGlobal(
      'Animation',
      class {
        finished = new Promise(() => {})
        cancel(): void {}
      }
    )
    const durations: unknown[] = []
    const animate: Element['animate'] = (_frames, timing) => {
      durations.push(typeof timing === 'object' ? timing.duration : timing)
      return new Animation()
    }
    Element.prototype.animate = animate
    try {
      const view = show(parts(4))
      expect(durations).toEqual([])
      fireEvent.click(view.badge()!)
      expect(durations).toEqual([120, 120, 120, 120, 120])
      expect(view.all('[data-burst-layers], filter')).toHaveLength(0)
    } finally {
      Reflect.deleteProperty(Element.prototype, 'animate')
    }
  })

  it('opens for a message someone jumps to, and while messages are being selected', () => {
    const messages = parts(4)
    const view = show(messages)
    view.update(messages, { highlightedMessageId: messages[2]!.clientId })
    pass(2_000)
    expect(view.bubbles()).toHaveLength(4)
    view.update(messages)
    pass(2_000)
    expect(view.bubbles()).toHaveLength(4)
    cleanup()
    forgetExpansions()

    const selecting = show(messages, { selectionMode: true })
    expect(selecting.bubbles()).toHaveLength(4)
    expect(selecting.badge()).toBeNull()
  })

  it('remembers a reader who opened it when the row is mounted again', () => {
    const messages = parts(4)
    fireEvent.click(show(messages).badge()!)
    cleanup()
    expect(show(messages).bubbles()).toHaveLength(4)
  })
})

describe('liveArrivals', () => {
  const messages = parts(4, 1_000)
  const ids = messages.map(({ clientId }) => clientId)

  it('counts messages that were just added at the end', () => {
    expect(liveArrivals(ids.slice(0, 3), messages, NOW)).toBe(1)
    expect(liveArrivals(ids.slice(0, 2), messages, NOW)).toBe(2)
  })

  it('plays nothing for old messages, a catch-up, an earlier page or a receipt', () => {
    expect(liveArrivals(ids.slice(0, 3), parts(4), NOW)).toBe(0)
    expect(liveArrivals([], messages, NOW)).toBe(0)
    expect(liveArrivals(ids.slice(1), messages, NOW)).toBe(0)
    expect(liveArrivals(ids, messages, NOW)).toBe(0)
  })
})

describe('burstMotionMessages', () => {
  const messages = parts(3, 1_000)
  const moved = (count: number, onScreen: number) =>
    burstMotionMessages(messages.slice(0, count), {
      accountId: messages[0]!.senderId,
      isSystemMessage: () => false,
      onScreen: new Set(messages.slice(0, onScreen).map(({ clientId }) => clientId))
    }).map(({ selfAnimated }) => selfAnimated)

  it('leaves a message on its own to the entrance every message has', () => {
    expect(moved(1, 0)).toEqual([false])
    expect(moved(1, 1)).toEqual([false])
  })

  it('takes over the whole burst once another message joins one on screen', () => {
    expect(moved(2, 1)).toEqual([true, true])
    expect(moved(3, 2)).toEqual([true, true, true])
    expect(moved(3, 1)).toEqual([true, true, true])
  })

  it('leaves messages that all arrive at once to the ordinary entrance', () => {
    expect(moved(3, 0)).toEqual([false, false, false])
  })
})

describe('the burst spring', () => {
  it('is critically damped, so it settles without passing its target', () => {
    expect(BURST_SPRING.damping).toBeCloseTo(2 * Math.sqrt(BURST_SPRING.stiffness), 1)
    const spring = new BurstSpring(0)
    spring.to(1)
    let highest = 0
    let frames = 0
    while (!spring.settled) {
      spring.step(1 / 60)
      highest = Math.max(highest, spring.value)
      frames += 1
    }
    expect(highest).toBeLessThanOrEqual(1.0005)
    expect(frames / 60).toBeLessThan(0.8)
  })
})
