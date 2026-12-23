// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DocumentSuggestionBlock } from './DocumentSuggestionBlock'
import type { PendingSuggestion, SuggestionRunner } from './document-suggestion-runner'

const suggestion: PendingSuggestion = {
  selection: { anchor: { start: 'AA', end: 'AB' }, text: 'We will ship it soon.' },
  bot: { botId: 'bot-editor', name: 'Spec Editor', bot: null },
  instruction: 'Name the day',
  replacement: 'We ship on Friday.'
}

function makeRunner(overrides?: Partial<SuggestionRunner>): SuggestionRunner {
  return {
    drafting: false,
    error: null,
    run: vi.fn(async () => {}),
    cancel: vi.fn(),
    clearError: vi.fn(),
    ...overrides
  }
}

function show(
  applied: boolean,
  options?: {
    liveText?: string | null
    runner?: SuggestionRunner
    canRequest?: boolean
    onSuggested?: (next: PendingSuggestion) => void
  }
) {
  const apply = vi.fn(() => applied)
  const onClose = vi.fn()
  render(
    <DocumentSuggestionBlock
      suggestion={suggestion}
      liveText={options?.liveText}
      runner={options?.runner}
      canRequest={options?.canRequest}
      apply={apply}
      onSuggested={options?.onSuggested}
      onClose={onClose}
    />
  )
  return { apply, onClose }
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

afterEach(cleanup)

describe('DocumentSuggestionBlock', () => {
  it('shows who proposed what, true scope, and changes nothing until accepted', () => {
    const { apply, onClose } = show(true)
    expect(screen.getByRole('region', { name: 'Suggestion from Spec Editor' })).toBeTruthy()
    expect(screen.getByText(/21 chars · Selection only/)).toBeTruthy()
    expect(screen.getByText('We will ship it soon.').tagName).toBe('DEL')
    expect(screen.getByText('We ship on Friday.').tagName).toBe('INS')
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(button('Accept'))
    expect(apply).toHaveBeenCalledExactlyOnceWith(suggestion.selection, 'We ship on Friday.')
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('prevents duplicate accepts even if Accept is clicked twice rapidly', () => {
    const apply = vi.fn(() => true)
    const onClose = vi.fn()
    render(<DocumentSuggestionBlock suggestion={suggestion} apply={apply} onClose={onClose} />)
    const accept = button('Accept')
    fireEvent.click(accept)
    fireEvent.click(accept)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('leaves the doc alone when rejected', () => {
    const { apply, onClose } = show(true)
    fireEvent.click(button('Reject'))
    expect(apply).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('supports inline refine without altering shared text and respects IME composition', () => {
    const onSuggested = vi.fn()
    const runner = makeRunner({
      run: vi.fn(async (bot, sel, _instruction, displayInstruction, onDone) => {
        onDone({
          selection: sel,
          bot,
          instruction: displayInstruction,
          replacement: 'We ship on Friday morning.'
        })
      })
    })
    const { apply } = show(true, { runner, onSuggested })
    fireEvent.click(button('Refine'))
    const input = screen.getByRole('textbox', { name: 'How should this draft change?' })
    fireEvent.change(input, { target: { value: 'Specify morning' } })
    // IME Escape / Enter should not close or submit while composing.
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 229 })
    expect(screen.getByRole('textbox', { name: 'How should this draft change?' })).toBeTruthy()
    fireEvent.keyDown(input, { key: 'Enter', metaKey: true })
    expect(runner.run).toHaveBeenCalledTimes(1)
    expect(apply).not.toHaveBeenCalled()
    expect(onSuggested).toHaveBeenCalledWith(
      expect.objectContaining({
        instruction: 'Specify morning',
        replacement: 'We ship on Friday morning.'
      })
    )
  })

  it('blocks Accept immediately when concurrent edits change liveText and offers Re-draft', () => {
    const runner = makeRunner()
    const onSuggested = vi.fn()
    const { apply, onClose } = show(true, {
      liveText: 'We will ship it next week.',
      runner,
      onSuggested
    })
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('The selected text changed.')
    fireEvent.click(button('Re-draft on updated text'))
    expect(runner.run).toHaveBeenCalledWith(
      suggestion.bot,
      expect.objectContaining({ text: 'We will ship it next week.' }),
      'Name the day',
      'Name the day',
      expect.any(Function)
    )
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(button('Dismiss'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('offers only Dismiss when apply fails due to concurrent change without runner', () => {
    const { onClose } = show(false)
    fireEvent.click(button('Accept'))
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe(
      'The selected text changed. Select it again to ask for a new suggestion.'
    )
    expect(screen.getAllByRole('button').map((entry) => entry.textContent)).toEqual(['Dismiss'])
    fireEvent.click(button('Dismiss'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('disables Refine and hides Re-draft when offline (canRequest=false)', () => {
    const runner = makeRunner()
    const onSuggested = vi.fn()
    show(true, { runner, onSuggested, canRequest: false })
    expect(button('Refine').hasAttribute('disabled')).toBe(true)
    cleanup()
    show(true, {
      liveText: 'Edited by peer',
      runner,
      onSuggested,
      canRequest: false
    })
    expect(screen.queryByRole('button', { name: 'Re-draft on updated text' })).toBeNull()
  })

  it('uses clear action hierarchy: primary Accept, secondary Refine, ghost Reject', () => {
    show(true, { runner: makeRunner(), onSuggested: vi.fn() })
    expect(button('Accept').getAttribute('data-variant')).toBe('default')
    expect(button('Refine').getAttribute('data-variant')).toBe('secondary')
    expect(button('Reject').getAttribute('data-variant')).toBe('ghost')
  })
})
