// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItem, BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import {
  botItemHeldAnswer,
  writeBotItemHeldAnswers
} from '../../../../../shared/bots/bot-item-held-answers'
import { botItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import { writeNativeChatDraftCache } from '../../native-chat/drafts/native-chat-draft-views'
import { BotItemActivityList } from './BotItemActivityList'
import { botItemHeldAnswersScope } from './bot-item-held-answers'
import { useBotItemQuestionSteps } from './use-bot-item-question-steps'

// A body's height follows its text, as a cut would measure it: long text overflows 3 lines (57px), short text fits.
const sizes = ['scrollHeight', 'clientHeight'] as const
const saved = sizes.map((key) => Object.getOwnPropertyDescriptor(HTMLElement.prototype, key))
function tall(node: HTMLElement): number {
  return (node.textContent?.length ?? 0) > 100 ? 400 : 20
}
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return tall(this)
    }
  })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.className.includes('max-h-[57px]') ? Math.min(tall(this), 57) : tall(this)
    }
  })
})
afterAll(() => {
  sizes.forEach((key, index) => {
    const descriptor = saved[index]
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, key, descriptor)
    }
  })
})
afterEach(cleanup)

const reply = (id: string, to: string, at: number): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'owner' },
  data: { text: `Answer to ${to}`, answers: to },
  at
})
const asking = (eventId: string | null): BotItem =>
  makeTestBotItem(1, {
    status: eventId ? 'waiting' : 'working',
    question: eventId ? { eventId, text: `Question ${eventId}?` } : null
  })

function Activity({ item, events }: { item: BotItem; events: BotItemEvent[] }): React.JSX.Element {
  return (
    <TooltipProvider>
      <BotItemActivityList bot={fixtureCos} item={item} events={events} />
    </TooltipProvider>
  )
}

const toggles = (): HTMLElement[] => screen.queryAllByRole('button', { name: /^Show (more|less)$/ })
const shownWhole = (id: string): boolean => {
  const card = document.querySelector<HTMLElement>(`[data-bot-item-comment-id="${id}"]`)!
  return card.textContent!.split('Context line.').length - 1 === 20
}

const longPlain = (id: string, text: string, at = 0): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
  data: { text },
  at
})

it('expands a clamped plain comment on keyboard focus-visible of a hidden link', () => {
  const long = longPlain(
    'c1',
    `Visible lead.\n${'Context line.\n'.repeat(20)}[Hidden link](https://example.invalid)`,
    1
  )
  const newer = longPlain('c2', 'Follow-up.', 2)
  render(<Activity item={asking(null)} events={[long, newer]} />)

  const longCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
  const clampBox = longCard.querySelector<HTMLElement>('[class*="max-h-[57px]"]')!
  const link = longCard.querySelector<HTMLAnchorElement>('a')!
  vi.spyOn(clampBox, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 57))
  vi.spyOn(link, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 95, 100, 19))
  vi.spyOn(link, 'matches').mockImplementation((selector) => selector === ':focus-visible')

  fireEvent.focus(link)
  expect(longCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
})

it('does not expand a clamped plain comment on keyboard focus-visible of a visible link', () => {
  const long = longPlain(
    'c1',
    `[Visible link](https://example.invalid)\n${'Context line.\n'.repeat(20)}`,
    1
  )
  const newer = longPlain('c2', 'Follow-up.', 2)
  render(<Activity item={asking(null)} events={[long, newer]} />)

  const longCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
  const clampBox = longCard.querySelector<HTMLElement>('[class*="max-h-[57px]"]')!
  const link = longCard.querySelector<HTMLAnchorElement>('a')!
  vi.spyOn(clampBox, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 57))
  vi.spyOn(link, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 10, 100, 19))
  vi.spyOn(link, 'matches').mockImplementation((selector) => selector === ':focus-visible')

  fireEvent.focus(link)
  expect(longCard.querySelector('[class*="max-h-[57px]"]')).toBeTruthy()
})

it('does not expand a clamped plain comment on mouse click of a visible link', () => {
  const long = longPlain(
    'c1',
    `[Visible link](https://example.invalid)\n${'Context line.\n'.repeat(20)}`,
    1
  )
  const newer = longPlain('c2', 'Follow-up.', 2)
  render(<Activity item={asking(null)} events={[long, newer]} />)

  const longCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
  const link = longCard.querySelector<HTMLAnchorElement>('a')!
  link.addEventListener('click', (event) => event.preventDefault())
  vi.spyOn(link, 'matches').mockReturnValue(false)

  fireEvent.mouseDown(link)
  fireEvent.focus(link)
  fireEvent.click(link)
  expect(longCard.querySelector('[class*="max-h-[57px]"]')).toBeTruthy()
})

it('shows the newest plain comment unclamped while older plain comments stay clamped', () => {
  const older = longPlain('c1', `Older lead.\n${'Context line.\n'.repeat(20)}`, 1)
  const latest = longPlain('c2', `Newest lead.\n${'Context line.\n'.repeat(20)}`, 2)
  const moved: BotItemEvent = {
    id: 's1',
    kind: 'status',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: { from: 'planned', to: 'working' },
    at: 3
  }
  render(<Activity item={asking(null)} events={[older, latest, moved]} />)

  const olderCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
  const latestCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c2"]')!
  expect(olderCard.querySelector('[class*="max-h-[57px]"]')).toBeTruthy()
  expect(latestCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
  expect(toggles()).toHaveLength(1)
  expect(olderCard.contains(toggles()[0]!)).toBe(true)
  expect(shownWhole('c2')).toBe(true)
})

it('keeps the newest bot comment expanded after an owner reply', () => {
  const older = longPlain('c1', `Older lead.\n${'Context line.\n'.repeat(20)}`, 1)
  const latest = longPlain('c2', `Newest lead.\n${'Context line.\n'.repeat(20)}`, 2)
  const ownerReply: BotItemEvent = {
    id: 'o1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'ok thanks' },
    at: 3
  }
  render(<Activity item={asking(null)} events={[older, latest, ownerReply]} />)

  const olderCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
  const latestCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c2"]')!
  expect(olderCard.querySelector('[class*="max-h-[57px]"]')).toBeTruthy()
  expect(latestCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
  expect(toggles()).toHaveLength(1)
  expect(olderCard.contains(toggles()[0]!)).toBe(true)
  expect(shownWhole('c2')).toBe(true)
})

it('does not let a pending or refused owner comment collapse the newest bot comment', () => {
  const older = longPlain('c1', `Older lead.\n${'Context line.\n'.repeat(20)}`, 1)
  const latest = longPlain('c2', `Newest lead.\n${'Context line.\n'.repeat(20)}`, 2)
  const pendingEvent: BotItemEvent = {
    id: 'pending:1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'ok thanks' },
    at: 3
  }
  const view = (failed: boolean): React.JSX.Element => (
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={asking(null)}
        events={[older, latest]}
        pending={{
          shown: [
            {
              event: pendingEvent,
              paths: [],
              after: 2,
              eventId: null,
              requestId: 'req-1',
              questionId: null,
              plain: true,
              failed
            }
          ],
          send: () => {},
          retry: () => {},
          discard: () => {}
        }}
      />
    </TooltipProvider>
  )

  const { rerender } = render(view(false))
  for (const failed of [false, true]) {
    if (failed) {
      rerender(view(true))
    }
    const olderCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c1"]')!
    const latestCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c2"]')!
    expect(olderCard.querySelector('[class*="max-h-[57px]"]')).toBeTruthy()
    expect(latestCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
    expect(toggles()).toHaveLength(1)
    expect(olderCard.contains(toggles()[0]!)).toBe(true)
    expect(shownWhole('c2')).toBe(true)
    if (failed) {
      expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    }
  }
})

const askOf = (id: string, prompts: string[], at: number): BotItemEvent => ({
  id,
  kind: 'commented',
  actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
  data: {
    text: id,
    ask: {
      questions: prompts.map((prompt) => ({ prompt, options: [{ label: 'Yes' }, { label: 'No' }] }))
    }
  },
  at
})
it('puts the gallery below the waiting question and keeps other file links', () => {
  const asked = askOf('q1', ['Which picture?'], 1)
  const base = '/demo/agent-session-attachments/10000000-0000-4000-9000-000000000000/'
  asked.data.text = `@"${base}cover.png"\n@"${base}notes.txt"`
  asked.data.images = [{ path: `${base}cover.png`, name: 'cover.png', bytes: 18 }]
  const { container } = render(<Activity item={asking('q1')} events={[asked]} />)
  const block = container.querySelector('[data-bot-item-question]')
  const gallery = block?.querySelector('[data-bot-item-comment-images]')
  expect(gallery).toBeTruthy()
  expect(
    screen.getByText('Which picture?').compareDocumentPosition(gallery!) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  expect(container.querySelectorAll('[data-bot-item-comment-images] > div')).toHaveLength(1)
  expect(screen.getByRole('link', { name: 'notes.txt' })).toBeTruthy()
})

const NO_ACTIONS = {
  send: () => {},
  edit: () => {},
  restore: () => true,
  type: () => {}
}
const replacedLabel = (): HTMLElement[] =>
  screen.queryAllByRole('button', { name: 'Replaced by a newer question' })

it('shows a plain bot comment in full after an open ask', () => {
  const asked = askOf('q1', ['Who decides which request a worker belongs to?'], 1)
  const followUp = longPlain('c2', `Follow-up lead.\n${'Context line.\n'.repeat(20)}`, 2)
  const item = makeTestBotItem(1, {
    status: 'needs_you',
    question: { eventId: 'q1', text: 'Who decides which request a worker belongs to?' }
  })
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={item}
        events={[asked, followUp]}
        quickReplies={NO_ACTIONS}
      />
    </TooltipProvider>
  )

  const askCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="q1"]')!
  const followUpCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="c2"]')!
  expect(askCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
  expect(followUpCard.querySelector('[class*="max-h-[57px]"]')).toBeNull()
  expect(toggles()).toHaveLength(0)
  expect(shownWhole('c2')).toBe(true)
})

it('a replaced ask with answers held on it still reads replaced, and leads to the waiting ask', () => {
  Element.prototype.scrollIntoView ??= () => {}
  const old = askOf('q1', ['Which region?', 'Keep the old index?'], 1)
  const live = askOf('q2', ['Roll out everywhere?'], 2)
  const shape = botItemQuestionShape(old.data)
  writeNativeChatDraftCache(
    botItemHeldAnswersScope(fixtureCos, 'uid-1', 'q1'),
    writeBotItemHeldAnswers(shape, [botItemHeldAnswer('Yes'), botItemHeldAnswer('No')])
  )
  const item = makeTestBotItem(1, {
    status: 'needs_you',
    question: { eventId: 'q2', text: 'Roll out everywhere?' }
  })
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={item}
        events={[old, live]}
        quickReplies={NO_ACTIONS}
      />
    </TooltipProvider>
  )
  // The held answers still show, to recover, under the replaced label.
  expect(screen.getAllByText(/not sent yet/)).toHaveLength(2)
  expect(replacedLabel()).toHaveLength(1)
  fireEvent.click(replacedLabel()[0]!)
  expect(document.activeElement?.getAttribute('data-bot-item-comment-id')).toBe('q2')
})

it.each(['mouse', 'keyboard'] as const)(
  'moves focus to an answered question opened or jumped to by %s, and Tab goes on from it',
  async (by) => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
    const user = userEvent.setup()
    const press = async (control: HTMLElement): Promise<void> => {
      if (by === 'mouse') {
        await user.click(control)
        return
      }
      await user.tab()
      expect(document.activeElement).toBe(control)
      await user.keyboard('{Enter}')
    }
    render(
      <Activity item={asking(null)} events={[askOf('q1', ['Build B?'], 1), reply('r1', 'q1', 2)]} />
    )
    const card = document.querySelector<HTMLElement>('[data-bot-item-comment-id="q1"]')!
    // Reached by a click or a jump, never a Tab stop of its own.
    expect(card.tabIndex).toBe(-1)

    await press(screen.getByRole('button', { name: /^Answered/ }))
    expect(screen.queryByRole('button', { name: /^Answered/ })).toBeNull()
    expect(document.activeElement).toBe(card)

    await press(screen.getByRole('button', { name: /^Replying to: / }))
    expect(scrolled.mock.contexts).toEqual([card])
    expect(document.activeElement).toBe(card)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Replying to: / }))
    scrolled.mockRestore()
  }
)

it('a replaced ask leads nowhere once no ask waits, even with a Needs you move in the Activity', () => {
  const old = askOf('q1', ['Which region?', 'Keep the old index?'], 1)
  const live = askOf('q2', ['Roll out everywhere?'], 2)
  const moved: BotItemEvent = {
    id: 's1',
    kind: 'status',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: { from: 'working', to: 'needs_you' },
    at: 4
  }
  const events = [old, live, reply('r2', 'q2', 3), moved]
  render(
    <Activity item={makeTestBotItem(1, { status: 'needs_you', question: null })} events={events} />
  )
  expect(screen.getByText('Replaced by a newer question')).toBeTruthy()
  expect(replacedLabel()).toHaveLength(0)
})

it('a plain comment after a quick reply quotes no question', () => {
  const asked = askOf('q1', ['Build B?', 'Also later?'], 1)
  const waiting = makeTestBotItem(1, {
    status: 'needs_you',
    question: { eventId: 'q1', text: 'q1' }
  })
  const posted: BotItemEvent[] = []
  const { result } = renderHook(() =>
    useBotItemQuestionSteps(
      fixtureCos,
      waiting,
      [asked],
      (text, _paths, questionId, plain) =>
        void posted.push({
          id: posted.length ? 'r2' : 'r1',
          kind: 'commented',
          actor: { kind: 'owner' },
          data: {
            text,
            ...(questionId ? { answers: questionId } : {}),
            ...(plain ? { plain } : {})
          },
          at: 2
        }),
      []
    )
  )
  act(() => result.current.steps!.pick(0, 'Yes'))
  // The box's × closed, so it names no line: the words form their own comment.
  act(() => void result.current.fromBox('what is the later part', [], null))
  expect(posted).toHaveLength(2)
  render(<Activity item={makeTestBotItem(1, { status: 'working' })} events={[asked, ...posted]} />)
  const own = document.querySelector<HTMLElement>('[data-bot-item-comment-id="r2"]')!
  expect(own.textContent).toContain('what is the later part')
  expect(posted[1]!.data.plain).toBe(true)
  expect(posted[0]!.data.answers).toBe('q1')
})

it("opens an inferred decision's full context above its reply rows", () => {
  const asked: BotItemEvent = {
    ...askOf('q1', ['Merge it now?'], 1),
    data: {
      text: 'q1',
      ask: {
        context: `Why it waits.\n${'Context line.\n'.repeat(20)}`,
        questions: [{ prompt: 'Merge it now?', options: [{ label: 'Yes' }, { label: 'No' }] }]
      }
    }
  }
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, {
          status: 'needs_you',
          question: { eventId: 'q1', text: 'Merge it now?' }
        })}
        events={[asked]}
        quickReplies={NO_ACTIONS}
      />
    </TooltipProvider>
  )
  expect(toggles()).toHaveLength(0)
  expect(shownWhole('q1')).toBe(false)
  fireEvent.click(screen.getByText('Submitted text').closest('summary')!)
  expect(shownWhole('q1')).toBe(true)
  const card = document.querySelector('[data-bot-item-comment-id="q1"]')!
  expect(card.querySelector('.line-clamp-2')).toBeNull()
})

it('opens an answered ask whole from its answer line, with no Show more', () => {
  const asked: BotItemEvent = {
    ...askOf('q1', ['Merge it now?'], 1),
    data: {
      text: 'q1',
      ask: {
        context: `Why it waited.\n${'Context line.\n'.repeat(20)}`,
        questions: [{ prompt: 'Merge it now?', options: [{ label: 'Yes' }, { label: 'No' }] }]
      }
    }
  }
  render(<Activity item={asking(null)} events={[asked, reply('r1', 'q1', 2)]} />)
  fireEvent.click(screen.getByRole('button', { name: /^Answered/ }))
  expect(toggles()).toHaveLength(0)
  expect(shownWhole('q1')).toBe(true)
  const card = document.querySelector('[data-bot-item-comment-id="q1"]')!
  expect(card.querySelector('[class*="max-h-[152px]"]')).toBeNull()
})

it('keeps an owner answer chronological under You and never shows it under the bot name', () => {
  const asked = askOf('q1', ['Approve the release plan?'], 1)
  const followUp: BotItemEvent = {
    id: 'c2',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: { text: 'Uploaded the latest staging log.' },
    at: 2
  }
  const ownerAnswer: BotItemEvent = {
    id: 'r1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'No, stop all work on this', answers: 'q1' },
    at: 3
  }
  const item = makeTestBotItem(1, {
    owner: { botId: fixtureCos.id, name: fixtureCos.name },
    status: 'working',
    question: null
  })
  render(<Activity item={item} events={[asked, followUp, ownerAnswer]} />)

  const cards = [...document.querySelectorAll<HTMLElement>('[data-bot-item-comment-id]')]
  expect(cards.map((node) => node.getAttribute('data-bot-item-comment-id'))).toEqual([
    'q1',
    'c2',
    'r1'
  ])
  const askCard = cards[0]!
  const answerCard = cards[2]!
  expect(askCard.textContent).toContain(fixtureCos.name)
  expect(askCard.querySelector('button[aria-expanded="false"]')?.textContent).toContain(
    'Approve the release plan?'
  )
  expect(askCard.querySelector('button[aria-expanded="false"]')?.textContent).not.toContain(
    'No, stop all work on this'
  )
  expect(answerCard.textContent).toContain('You')
  expect(answerCard.textContent).toContain('No, stop all work on this')
  expect(
    answerCard.querySelector('button[aria-label^="Replying to: Approve the release plan?"]')
  ).toBeTruthy()
})

it('shows a pending owner answer immediately under You while the host read is in flight', () => {
  const asked = askOf('q1', ['Have you scanned the QR?'], 1)
  const followUp: BotItemEvent = {
    id: 'c2',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: { text: 'Fresh QR generated.' },
    at: 2
  }
  const shape = botItemQuestionShape(asked.data)
  const pendingEvent: BotItemEvent = {
    id: 'pending:1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Done' },
    at: 3
  }
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={makeTestBotItem(1, {
          status: 'needs_you',
          question: { eventId: 'q1', text: 'Have you scanned the QR?' }
        })}
        events={[asked, followUp]}
        pending={{
          shown: [
            {
              event: pendingEvent,
              paths: [],
              after: 2,
              eventId: null,
              requestId: 'req-1',
              questionId: 'q1',
              plain: false,
              intent: { askId: 'q1', shape, answers: ['Done'] },
              failed: false
            }
          ],
          send: () => {},
          retry: () => {},
          discard: () => {}
        }}
        quickReplies={{
          ...NO_ACTIONS,
          sent: new Map([['q1', ['Done']]])
        }}
      />
    </TooltipProvider>
  )
  const cards = [...document.querySelectorAll<HTMLElement>('[data-bot-item-comment-id]')]
  expect(cards.map((node) => node.getAttribute('data-bot-item-comment-id'))).toEqual([
    'q1',
    'c2',
    'pending:1'
  ])
  expect(cards[2]!.textContent).toContain('You')
  expect(cards[2]!.textContent).toContain('Done')
})

it('folds a multi-question ask as answered count while keeping the owner reply card under You', () => {
  const asked = askOf('q1', ['Region?', 'Ship now?'], 1)
  const ownerAnswer: BotItemEvent = {
    id: 'r1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: { text: 'Region? → Yes\nShip now? → No', answers: 'q1' },
    at: 2
  }
  render(<Activity item={asking(null)} events={[asked, ownerAnswer]} />)
  const askCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="q1"]')!
  const answerCard = document.querySelector<HTMLElement>('[data-bot-item-comment-id="r1"]')!
  expect(askCard.querySelector('button[aria-expanded="false"]')?.textContent).toContain(
    '2 of 2 answered'
  )
  expect(answerCard.textContent).toContain('You')
  expect(answerCard.textContent).toContain('Region? → Yes')
})

it('omits any duplicate "Your answer…" button inside open-ended Needs you and Ready for verification cards', () => {
  const verifyProse: BotItemEvent = {
    id: 'v1',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: {
      text: 'Changes are ready for verification. Let me know if anything needs adjustment.',
      intent: 'verify'
    },
    at: 1
  }
  const verifyItem = makeTestBotItem(66, {
    status: 'needs_you',
    question: { eventId: 'v1', text: String(verifyProse.data.text), intent: 'verify' }
  })
  const { unmount } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={verifyItem}
        events={[verifyProse]}
        quickReplies={NO_ACTIONS}
      />
    </TooltipProvider>
  )
  expect(screen.getByText('Ready for verification')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Your answer…' })).toBeNull()
  unmount()

  const singleNoOptions: BotItemEvent = {
    id: 'q-open',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: {
      text: 'Which target branch should we cut from?',
      ask: {
        intent: 'verify',
        questions: [{ prompt: 'Which target branch should we cut from?', options: [] }]
      }
    },
    at: 2
  }
  const singleOpenItem = makeTestBotItem(67, {
    status: 'needs_you',
    question: {
      eventId: 'q-open',
      text: 'Which target branch should we cut from?',
      intent: 'verify'
    }
  })
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={singleOpenItem}
        events={[singleNoOptions]}
        quickReplies={NO_ACTIONS}
      />
    </TooltipProvider>
  )
  expect(screen.getByText('Which target branch should we cut from?')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Your answer…' })).toBeNull()
  expect(document.querySelector('[data-bot-item-choices]')).toBeNull()
})

it('keeps clickable quick-reply options and bottom-composer answering working for single and multi-question asks', () => {
  const send = vi.fn()
  const single = askOf('q-opt', ['Ship this build now?'], 1)
  const singleItem = makeTestBotItem(68, {
    status: 'needs_you',
    question: { eventId: 'q-opt', text: 'Ship this build now?' }
  })
  const singlePosted: { text: string; questionId?: string; plain?: boolean }[] = []
  const { result: singleSteps } = renderHook(() =>
    useBotItemQuestionSteps(
      fixtureCos,
      singleItem,
      [single],
      (text, _paths, questionId, plain) => void singlePosted.push({ text, questionId, plain }),
      [],
      true
    )
  )
  const { unmount } = render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={singleItem}
        events={[single]}
        quickReplies={{ ...NO_ACTIONS, send }}
      />
    </TooltipProvider>
  )
  expect(screen.queryByRole('button', { name: 'Your answer…' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Yes/ }))
  expect(send).toHaveBeenCalledExactlyOnceWith('Yes')
  act(() => {
    singleSteps.current.fromBox('Ship after QA signoff', [], singleSteps.current.waitingLine!.id)
  })
  expect(singlePosted).toEqual([
    { text: 'Ship after QA signoff', questionId: 'q-opt', plain: false }
  ])
  unmount()

  const multi: BotItemEvent = {
    id: 'q-multi',
    kind: 'commented',
    actor: { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' },
    data: {
      text: 'Choose release settings',
      ask: {
        questions: [
          { prompt: 'Deploy to staging first?', options: [{ label: 'Yes' }, { label: 'No' }] },
          { prompt: 'Any release notes to add?', options: [] }
        ]
      }
    },
    at: 2
  }
  const multiItem = makeTestBotItem(69, {
    status: 'needs_you',
    question: { eventId: 'q-multi', text: 'Choose release settings' }
  })
  const multiPosted: { text: string; questionId?: string; plain?: boolean }[] = []
  const type = vi.fn()
  const { result: multiSteps } = renderHook(() =>
    useBotItemQuestionSteps(
      fixtureCos,
      multiItem,
      [multi],
      (text, _paths, questionId, plain) => void multiPosted.push({ text, questionId, plain }),
      [],
      true
    )
  )
  render(
    <TooltipProvider>
      <BotItemActivityList
        bot={fixtureCos}
        item={multiItem}
        events={[multi]}
        quickReplies={{
          ...NO_ACTIONS,
          type,
          steps: multiSteps.current.steps
        }}
      />
    </TooltipProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: /Yes/ }))
  expect(multiPosted[0]).toMatchObject({
    text: 'Deploy to staging first? → Yes',
    questionId: 'q-multi'
  })
  expect(multiPosted[0]?.plain).not.toBe(true)
  fireEvent.click(screen.getByRole('button', { name: /Your answer…/ }))
  expect(type).toHaveBeenCalledOnce()
  expect(multiSteps.current.waitingLine?.id).toBe('q-multi:1')
  act(() => {
    multiSteps.current.fromBox('Mention the composer fix', [], multiSteps.current.waitingLine!.id)
  })
  expect(multiPosted[1]).toMatchObject({
    text: 'Any release notes to add? → Mention the composer fix',
    questionId: 'q-multi'
  })
  expect(multiPosted[1]?.plain).not.toBe(true)
})
