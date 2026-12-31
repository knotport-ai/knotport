// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemActor, BotItemEvent } from '../../../../../shared/bots/bot-items'
import type { Bot } from '../../../../../shared/bot-types'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemDirectory } from './BotItemActivityCard'
import { BotItemActivityList } from './BotItemActivityList'
import { revealBotItemComment } from './bot-item-comment-reveal'

afterEach(cleanup)

const PROMPT = 'Checking back: item 7 has been In progress 33 minutes with nothing running for it.'

function comment(id: string, actor: BotItemActor, extra: Partial<BotItemEvent> = {}): BotItemEvent {
  return { id, kind: 'commented', actor, data: { text: PROMPT }, at: 1, ...extra }
}
const system = (why: string, extra?: Partial<BotItemEvent>): BotItemEvent =>
  comment(why, { kind: 'knotport', why }, extra)

function show(events: BotItemEvent[], bots: Bot[] = []): HTMLElement {
  return render(
    <TooltipProvider>
      <BotItemDirectory value={new Map(bots.map((bot) => [bot.id, bot]))}>
        <BotItemActivityList bot={fixtureCos} item={makeTestBotItem(7)} events={events} />
      </BotItemDirectory>
    </TooltipProvider>
  ).container
}
const row = (root: ParentNode, id: string): HTMLElement =>
  root.querySelector<HTMLElement>(`[data-bot-item-comment-id="${id}"]`)!
const mark = (root: ParentNode): Element | null => root.querySelector('[data-knotport-knot-mark]')

it.each(['check_back', 'pr_watch', 'worker-start', 'goal-conflict'])(
  'marks a %s comment with the Knotport knot, never a letter',
  (why) => {
    const shown = row(show([system(why)]), why)
    expect(mark(shown)).toBeTruthy()
    expect(within(shown).getByText('Knotport')).toBeTruthy()
    expect(within(shown).queryByText('K')).toBeNull()
  }
)

it('marks an edit Knotport made with the knot too', () => {
  const edit: BotItemEvent = {
    id: 'edit',
    kind: 'edited',
    actor: { kind: 'knotport', why: 'saved system edit' },
    data: { fields: { title: { from: 'Old', to: 'New' } } },
    at: 1
  }
  const card = show([edit]).querySelector('[data-item-activity-edit]')!
  expect(mark(card)).toBeTruthy()
})

it.each(['pr_watch', 'worker-start', 'goal-conflict'])('keeps a %s comment whole', (why) => {
  const shown = row(show([system(why)]), why)
  expect(shown.hasAttribute('data-item-activity-card')).toBe(true)
  expect(within(shown).getByText(PROMPT)).toBeTruthy()
  expect(within(shown).queryByRole('button', { expanded: false })).toBeNull()
})

it('keeps the face of a person or bot whose name starts with K, even a bot named Knotport', () => {
  const from = (name: string): Partial<BotItemEvent> => ({
    sender: { botId: 'gone', name, fromWorker: false }
  })
  const root = show([
    comment('person', { kind: 'owner', person: { accountId: 'account-k', name: 'Kim' } }),
    comment('kit', { kind: 'knotport', why: 'bot-reply' }, from('Kit')),
    comment('namesake', { kind: 'knotport', why: 'bot-reply' }, from('Knotport'))
  ])
  expect(mark(root)).toBeNull()
  expect(within(row(root, 'person')).getByText('Kim')).toBeTruthy()
  expect(row(root, 'person').querySelector('img')).toBeTruthy()
  expect(within(row(root, 'kit')).getByText('K')).toBeTruthy()
  expect(within(row(root, 'namesake')).getByText('K')).toBeTruthy()
})

it('leaves an older relayed message with the agent that sent it', () => {
  const root = show([
    system('bot-status'),
    system('bot-question', { data: { text: PROMPT, botMailId: 'mail-1' } }),
    // Resolved to a sender, so it is not Knotport's own line.
    system('check_back', { sender: { botId: 'gone', name: 'Helper', fromWorker: false } })
  ])
  expect(mark(root)).toBeNull()
  expect(within(root).getAllByText('Another agent')).toHaveLength(2)
  expect(within(root).getByText('Helper')).toBeTruthy()
  expect(within(root).getAllByText(PROMPT)).toHaveLength(3)
  expect(root.querySelector('[data-item-activity-check-back]')).toBeNull()
})

it('shows a check-back as one line that opens to the whole instruction and closes again', () => {
  const shown = row(show([system('check_back')]), 'check_back')
  const toggle = within(shown).getByRole('button', {
    name: /^Knotport checked back with the bot/
  })
  expect(shown.hasAttribute('data-item-activity-card')).toBe(false)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.hasAttribute('aria-controls')).toBe(false)
  expect(screen.queryByText(PROMPT)).toBeNull()

  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(within(panel).getByText(PROMPT)).toBeTruthy()

  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText(PROMPT)).toBeNull()
})

it('focuses the folded row on a jump to its event, with a ring for the keyboard only', () => {
  const root = show([system('check_back'), system('pr_watch')])
  const shown = row(root, 'check_back')
  shown.scrollIntoView = () => {}
  revealBotItemComment(root, 'check_back')
  expect(document.activeElement).toBe(shown)
  // The test DOM focuses any element; a browser needs this for the jump to land.
  expect(shown.getAttribute('tabindex')).toBe('-1')
  expect(shown.getAttribute('role')).toBe('article')
  expect(shown.getAttribute('aria-label')).toMatch(/^Knotport checked back with the bot, ./)

  const toggle = within(shown).getByRole('button')
  // A native button in the tab order: Enter and Space press it.
  expect(toggle.tagName).toBe('BUTTON')
  expect(toggle.tabIndex).toBe(0)
  for (const target of [shown, toggle]) {
    expect(target.className).toContain('focus-visible:ring-2')
    expect(target.className).not.toMatch(/(^|\s)focus:/)
  }
})
