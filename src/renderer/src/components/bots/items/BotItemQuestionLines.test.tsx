// @vitest-environment happy-dom
import { cleanup, render, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { botItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import type { BotItemEvent } from '../../../../../shared/bots/bot-items'
import { BotItemQuestionLines } from './BotItemQuestionLines'
import { BotItemAnswerLine } from './BotItemQuestionStep'

afterEach(cleanup)

it('draws a saved free-text answer as Markdown, its bot mention as a chip', () => {
  const shape = botItemQuestionShape({
    text: 'Merge it now?',
    ask: { questions: [{ prompt: 'Merge it now?', options: [{ label: 'Merge it' }] }] }
  })
  const answer: BotItemEvent = {
    id: 'a1',
    kind: 'commented',
    actor: { kind: 'owner' },
    data: {
      text: 'Ask [Bot: Reviewer](bot:bot-2) to check **bold** and `code` first',
      answers: 'q1'
    },
    at: 1
  }
  const { container } = render(
    <BotItemQuestionLines shape={shape} askId="q1" waiting={false} answers={[answer]} />
  )
  expect(container.textContent).toContain('Merge it now?')
  expect(container.querySelector('strong')?.textContent).toBe('bold')
  expect(container.querySelector('code')?.textContent).toBe('code')
  expect(container.querySelector('[data-knotport-mention]')?.textContent).toContain('Reviewer')
  expect(container.textContent).not.toMatch(/\*\*|`|bot:bot-2/)
  // The line holds the answer's Markdown blocks, so it is no <p>.
  expect(container.querySelector('p p, p div')).toBeNull()
})

function owner(text: string): BotItemEvent {
  return { id: 'a1', kind: 'commented', actor: { kind: 'owner' }, data: { text }, at: 1 }
}

it('keeps a picked quick reply as its chip wrote it, Markdown-like or not', () => {
  const one = botItemQuestionShape({
    text: 'Merge it now?',
    ask: { questions: [{ prompt: 'Merge it now?', options: [{ label: '1. Merge it' }] }] }
  })
  const { container, unmount } = render(
    <BotItemQuestionLines shape={one} askId="q1" waiting={false} answers={[owner('1. Merge it')]} />
  )
  expect(container.querySelector('[data-item-answer]')?.textContent).toContain('1. Merge it')
  expect(container.querySelector('ol')).toBeNull()
  unmount()
  const spaced = botItemQuestionShape({
    text: 'Merge it now?',
    ask: { questions: [{ prompt: 'Merge it now?', options: [{ label: '1.  Two  spaces' }] }] }
  })
  const spacedLine = render(
    <BotItemQuestionLines
      shape={spaced}
      askId="q1"
      waiting={false}
      answers={[owner('1.  Two  spaces')]}
    />
  )
  expect(spacedLine.container.querySelector('[data-item-answer]')?.textContent).toContain(
    '1.  Two  spaces'
  )
  expect(spacedLine.container.querySelector('ol')).toBeNull()
  spacedLine.unmount()
  const several = botItemQuestionShape({
    text: 'Plan',
    ask: {
      questions: [
        {
          prompt: 'Files?',
          multi: true,
          options: [{ label: '# Ship' }, { label: 'Keep __init__.py' }]
        },
        { prompt: 'Then?', options: [{ label: '- skip' }] }
      ]
    }
  })
  const reply = owner('Files? → # Ship, Keep __init__.py\nThen? → - skip')
  render(
    <BotItemQuestionLines shape={several} askId="q1" waiting={false} answers={[reply, reply]} />
  )
  expect(document.body.textContent).toContain('# Ship, Keep __init__.py')
  expect(document.body.textContent).toContain('- skip')
  expect(document.body.querySelector('h1, ul, strong')).toBeNull()
})

it('keeps the line breaks of plain answer words, as a send on its way shows them', () => {
  const { container } = render(<BotItemAnswerLine question="Why?" words={'First\nSecond'} />)
  const words = container.querySelector('span.whitespace-pre-line')
  expect(words?.textContent).toBe('First\nSecond')
})

function twoQuestions() {
  const shape = botItemQuestionShape({
    text: 'Choose',
    ask: {
      questions: ['Start?', 'Finish?'].map((prompt) => ({
        prompt,
        options: [{ label: 'Yes' }, { label: 'No' }]
      }))
    }
  })
  const pick = vi.fn(() => null)
  const actions = {
    send: vi.fn(),
    type: vi.fn(),
    edit: vi.fn(),
    restore: vi.fn(() => true),
    steps: { askId: 'e5', lines: [0, 1], pick, bind: vi.fn() }
  }
  return { shape, pick, actions }
}

it('submits the second answer immediately, leaving the first editable', () => {
  const { shape, pick, actions } = twoQuestions()
  render(
    <div data-bot-item-pane="">
      <BotItemQuestionLines
        shape={shape}
        actions={actions}
        askId="e5"
        heldScope="draft-order"
        waiting
      />
    </div>
  )
  const [first, second] = screen.getAllByRole('textbox')
  fireEvent.change(second!, { target: { value: 'Tomorrow' } })
  fireEvent.keyDown(second!, { key: 'Enter' })
  expect(pick).toHaveBeenCalledExactlyOnceWith(1, 'Tomorrow')
  fireEvent.change(first!, { target: { value: 'Today' } })
  fireEvent.keyDown(first!, { key: 'Enter' })
  expect(pick).toHaveBeenLastCalledWith(0, 'Today')
})

it('routes a number key to the focused question only', () => {
  const { shape, pick, actions } = twoQuestions()
  render(
    <div data-bot-item-pane="">
      <BotItemQuestionLines
        shape={shape}
        actions={actions}
        askId="e5"
        heldScope="draft-key"
        waiting
      />
    </div>
  )
  fireEvent.keyDown(screen.getAllByTitle('Yes')[1]!, { key: '2' })
  expect(pick).toHaveBeenCalledExactlyOnceWith(1, 'No')
})

it('keeps both a pending answer and an unsent draft on their original card after replacement', () => {
  const { shape, actions } = twoQuestions()
  const sent = new Map([['e5', [null, 'Tomorrow']]])
  const original = { shape, askId: 'e5', heldScope: 'draft-replacement' }
  const { rerender } = render(<BotItemQuestionLines {...original} actions={actions} waiting />)
  const [first, second] = screen.getAllByRole('textbox')
  fireEvent.change(first!, { target: { value: 'Keep my draft' } })
  fireEvent.change(second!, { target: { value: 'Tomorrow' } })
  fireEvent.keyDown(second!, { key: 'Enter' })
  rerender(<BotItemQuestionLines {...original} actions={{ ...actions, sent }} waiting />)
  expect(screen.getByText(/Sending.*Tomorrow/)).toBeTruthy()
  expect(screen.getByRole('textbox')).toHaveProperty('value', 'Keep my draft')
  const replaced = (pending: boolean) => (
    <>
      <BotItemQuestionLines
        {...original}
        waiting={false}
        ended="replaced"
        actions={{ ...actions, steps: null, sent: pending ? sent : undefined }}
      />
      <BotItemQuestionLines
        shape={shape}
        askId="e6"
        heldScope="draft-new"
        waiting
        actions={{ ...actions, steps: { ...actions.steps, askId: 'e6' } }}
      />
    </>
  )
  rerender(replaced(true))
  expect(screen.getByText(/Sending.*Tomorrow/)).toBeTruthy()
  expect(screen.getByText('Keep my draft')).toBeTruthy()
  rerender(replaced(false))
  expect(screen.getByText('Tomorrow')).toBeTruthy()
  expect(screen.getByText('Keep my draft')).toBeTruthy()
  expect(screen.getAllByRole('textbox').map((node) => (node as HTMLInputElement).value)).toEqual([
    '',
    ''
  ])
  expect(actions.steps.pick).toHaveBeenCalledTimes(1)
})

it('shows an unconfirmed failure as unsent while other questions remain open', () => {
  const { shape, actions } = twoQuestions()
  const failed = new Map([['e5', ['Later', null]]])
  render(
    <BotItemQuestionLines
      shape={shape}
      askId="e5"
      actions={{ ...actions, sent: failed, failed }}
      waiting
    />
  )
  expect(screen.getByText(/Later.*not sent yet/)).toBeTruthy()
  expect(screen.queryByText(/Sending/)).toBeNull()
  expect(screen.getAllByRole('textbox')).toHaveLength(1)
})

it('offers Dismiss once per ask, on its last open line, and without reply rows too', () => {
  const dismiss = vi.fn()
  const actions = {
    send: vi.fn(),
    edit: vi.fn(),
    restore: () => true,
    type: vi.fn(),
    dismiss
  }
  const lines = (prompts: string[], options: { label: string }[], waiting = true) => (
    <BotItemQuestionLines
      shape={botItemQuestionShape({
        text: 'Plan',
        ask: { questions: prompts.map((prompt) => ({ prompt, options })) }
      })}
      askId="q1"
      waiting={waiting}
      actions={waiting ? actions : undefined}
    />
  )
  const { rerender } = render(lines(['Files?', 'Ship?'], [{ label: 'Yes' }]))
  const [only, ...rest] = screen.getAllByRole('button', { name: 'Dismiss' })
  expect(rest).toEqual([])
  expect(screen.getAllByRole('group').at(-1)!.contains(only!)).toBe(true)
  rerender(lines(['Which region?'], []))
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
  expect(dismiss).toHaveBeenCalledOnce()
  rerender(lines(['Which region?'], [], false))
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
})
