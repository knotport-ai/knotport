// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotItemQuickReplyRows } from './BotItemQuickReplyRows'

afterEach(cleanup)

function Controlled({ onOther }: { onOther: (words: string) => void }): React.JSX.Element {
  const [other, setOther] = useState('a long answer')
  return (
    <BotItemQuickReplyRows
      question="Merge it now?"
      quickReplies={[{ label: 'Merge it', recommended: false }]}
      onPick={() => {}}
      onOther={onOther}
      onAnswerInBox={() => {}}
      other={other}
      onOtherChange={setOther}
    />
  )
}

it('leaves a controlled Other… field to its owner, so a refused answer keeps its words', () => {
  const onOther = vi.fn()
  render(<Controlled onOther={onOther} />)
  const field = screen.getByRole<HTMLInputElement>('textbox')
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(onOther).toHaveBeenCalledWith('a long answer')
  expect(field.value).toBe('a long answer')
})

it('clears its own Other… field once the answer goes', () => {
  const onOther = vi.fn()
  render(
    <BotItemQuickReplyRows
      question="Merge it now?"
      quickReplies={[{ label: 'Merge it', recommended: false }]}
      onPick={() => {}}
      onOther={onOther}
      onAnswerInBox={() => {}}
    />
  )
  const field = screen.getByRole<HTMLInputElement>('textbox')
  fireEvent.change(field, { target: { value: 'my words' } })
  fireEvent.keyDown(field, { key: 'Enter' })
  expect(onOther).toHaveBeenCalledWith('my words')
  expect(field.value).toBe('')
})

it('ends the Other… row with Dismiss, which sends no answer', () => {
  const [onPick, onOther, onDismiss] = [vi.fn(), vi.fn(), vi.fn()]
  const rows = (dismiss?: () => void) => (
    <BotItemQuickReplyRows
      question="Merge it now?"
      quickReplies={[{ label: 'Merge it', recommended: true }]}
      onPick={onPick}
      onOther={onOther}
      onAnswerInBox={() => {}}
      onDismiss={dismiss}
    />
  )
  const { rerender } = render(rows(onDismiss))
  const dismiss = screen.getByRole('button', { name: 'Dismiss' })
  expect(screen.getByRole('textbox').parentElement?.lastElementChild).toBe(dismiss)
  fireEvent.click(dismiss)
  expect(onDismiss).toHaveBeenCalledOnce()
  expect(onPick).not.toHaveBeenCalled()
  expect(onOther).not.toHaveBeenCalled()
  rerender(rows())
  expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull()
})
