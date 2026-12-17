// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  botItemAskText,
  botItemQuestionView,
  type BotItemAsk
} from '../../../../../shared/bots/bot-item-ask'
import { makeTestBotItem } from '../../../../../shared/bots/bot-item.test-fixture'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { BotItemActivityList } from './BotItemActivityList'

afterEach(cleanup)

const actor = { kind: 'bot', botId: fixtureCos.id, chatId: 'chat-home' } as const
const intro = 'Send both drafts for internal review only.'
const drafts = [
  '# Garden tour',
  '- Meet at the entrance',
  '- See the [map](https://example.invalid/map)',
  '# Volunteer guide',
  'Instructions. '.repeat(300),
  '**Final paragraph.**'
].join('\n\n')

function activity({
  context = intro,
  description = drafts,
  intent = 'decision',
  multi = false,
  send = vi.fn(),
  edited = false
}: {
  context?: string
  description?: string | null
  intent?: 'decision' | 'verify' | null
  multi?: boolean
  send?: () => void
  edited?: boolean
} = {}): React.JSX.Element {
  const ask: BotItemAsk = {
    context,
    ...(intent ? { intent } : {}),
    questions: [
      {
        prompt: intent ? 'Review both drafts?' : 'Is the garden open?',
        options: [{ label: 'Yes' }, { label: 'No' }],
        multi
      }
    ]
  }
  const data = { ask, text: botItemAskText(ask) }
  const item = makeTestBotItem(1, {
    status: 'needs_you',
    description,
    question: botItemQuestionView('q1', data)
  })
  const events: BotItemEvent[] = [{ id: 'q1', kind: 'commented', actor, at: 1, data }]
  if (edited) {
    events.push({
      id: 'e2',
      kind: 'edited',
      actor,
      at: 1,
      data: { fields: { description: { from: drafts, to: description } } }
    })
  }
  return (
    <TooltipProvider>
      <div data-bot-item-pane="">
        <BotItemActivityList
          bot={fixtureCos}
          item={item}
          events={events}
          quickReplies={{ send, edit: vi.fn(), restore: () => true, type: vi.fn() }}
        />
      </div>
    </TooltipProvider>
  )
}

const reference = () => screen.getByText(/Reference only/).closest('summary')!
const submitted = () => screen.getByText('Submitted text').closest('summary')!

it('shows the submitted scope and both draft titles before opening the reference', () => {
  const send = vi.fn()
  render(activity({ send }))
  expect(screen.getByText(intro)).toBeTruthy()
  const toggle = reference()
  expect(toggle.textContent).toContain('Garden tour · Volunteer guide')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  const panel = screen.getByRole('region', { name: /Reference only/ })
  expect(panel.id).toBe(toggle.getAttribute('aria-controls'))
  expect(panel.tabIndex).toBe(0)
  expect(within(panel).getAllByRole('heading')).toHaveLength(2)
  expect(within(panel).getAllByRole('listitem')).toHaveLength(2)
  expect(within(panel).getByRole('link', { name: 'map' })).toBeTruthy()
  expect(within(panel).getByText('Final paragraph.')).toBeTruthy()
  for (const target of [panel, toggle]) {
    for (const key of ['Enter', ' ', '1', 'End']) {
      fireEvent.keyDown(target, { key })
    }
  }
  fireEvent.click(toggle)
  expect(screen.queryByRole('region')).toBeNull()
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: /Yes/ }))
  expect(send).toHaveBeenCalledExactlyOnceWith('Yes')
})

it('keeps a partial selection when switching from the request to its reference', () => {
  const send = vi.fn()
  render(activity({ multi: true, send, context: drafts, description: 'Current notes' }))
  const yes = screen.getByRole('button', { name: /Yes/ })
  fireEvent.click(yes)
  fireEvent.click(submitted())
  fireEvent.keyDown(screen.getByRole('region'), { key: '1' })
  fireEvent.click(reference())
  expect(screen.getByRole('region').textContent).toContain('Current notes')
  expect(submitted().getAttribute('aria-expanded')).toBe('false')
  expect(yes.getAttribute('aria-pressed')).toBe('true')
  expect(send).not.toHaveBeenCalled()
})

it.each([drafts, `${intro}\n\n${drafts}`, `${intro}\n\n${drafts}\n\nInternal only.`])(
  'shows the submitted Markdown only once when it includes the description',
  (context) => {
    render(activity({ context, description: drafts.replaceAll('\n', '\r\n') }))
    expect(screen.queryByText(/Reference only/)).toBeNull()
    fireEvent.click(submitted())
    expect(screen.getAllByText('Final paragraph.')).toHaveLength(1)
  }
)

it('keeps the submitted text intact after a later edit, including at the same timestamp', () => {
  render(activity({ context: drafts, description: 'Revision two', edited: true }))
  expect(screen.getByText(/changed after this request/)).toBeTruthy()
  fireEvent.click(submitted())
  const region = screen.getByRole('region')
  expect(region.textContent).toContain('Final paragraph.')
  expect(region.textContent).not.toContain('Revision two')
  expect(reference().textContent).toContain('Revision two')
})

it('closes an open reference when the live description changes', () => {
  const page = render(activity())
  fireEvent.click(reference())
  page.rerender(activity({ description: 'Revision two' }))
  expect(screen.getByText(/changed after this request/)).toBeTruthy()
  expect(reference().getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByText(intro)).toBeTruthy()
})

it('distinguishes a reference without review text from no details at all', () => {
  const page = render(activity({ context: '' }))
  expect(screen.getByText(/No review text/)).toBeTruthy()
  expect(reference()).toBeTruthy()
  page.rerender(activity({ context: '', description: null }))
  expect(screen.getByText(/No details were submitted/)).toBeTruthy()
  expect(screen.queryByText(/Reference only/)).toBeNull()
})

it.each([null, 'verify'] as const)(
  'leaves ordinary and verification asks unchanged (%s)',
  (intent) => {
    render(activity({ intent, context: 'Please check the calendar.' }))
    expect(screen.getByText('Please check the calendar.')).toBeTruthy()
    expect(screen.queryByText(/Reference only|Submitted text/)).toBeNull()
  }
)

it('keeps the change notice alongside missing review text, even after the description is cleared', () => {
  const page = render(activity({ context: '', description: 'Updated notes', edited: true }))
  expect(screen.getByText(/No review text/)).toBeTruthy()
  expect(screen.getByText(/changed after this request/)).toBeTruthy()
  expect(reference().textContent).toContain('Updated notes')
  page.rerender(activity({ context: '', description: null, edited: true }))
  expect(screen.getByText(/No details were submitted/)).toBeTruthy()
  expect(screen.getByText(/changed after this request/)).toBeTruthy()
})

it('opens cached review text and reference inside the offline pane without enabling answers', () => {
  const send = vi.fn()
  render(
    <fieldset disabled>
      {activity({ context: drafts, description: 'Current notes', send })}
    </fieldset>
  )
  const toggle = submitted()
  expect(toggle.tagName).toBe('SUMMARY')
  fireEvent.click(toggle)
  expect(toggle.closest('details')?.open).toBe(true)
  expect(screen.getByRole('region').textContent).toContain('Final paragraph.')
  fireEvent.click(reference())
  expect(screen.getByRole('region').textContent).toContain('Current notes')
  const answer = screen.getByRole('button', { name: /Yes/ })
  expect(answer.closest('fieldset')?.disabled).toBe(true)
  fireEvent.keyDown(answer, { key: '1' })
  expect(send).not.toHaveBeenCalled()
})
