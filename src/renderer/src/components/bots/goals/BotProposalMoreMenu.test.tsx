// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotProposalMoreMenu } from './BotProposalMoreMenu'

afterEach(cleanup)

const open = (): void => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More' }), { key: 'Enter' })
}

it('runs the answer that was chosen', () => {
  const draft = vi.fn()
  const less = vi.fn()
  render(<BotProposalMoreMenu disabled={false} onDraftNextTime={draft} onLessLikeThis={less} />)
  open()
  fireEvent.click(screen.getByRole('menuitem', { name: /^Start & auto-draft next time/ }))
  expect(draft).toHaveBeenCalledTimes(1)
  open()
  fireEvent.click(screen.getByRole('menuitem', { name: /^Less like this/ }))
  expect(less).toHaveBeenCalledTimes(1)
})

it('turns off every answer in a menu that was already open', () => {
  const answer = vi.fn()
  const menu = (disabled: boolean): React.JSX.Element => (
    <BotProposalMoreMenu disabled={disabled} onDraftNextTime={answer} onLessLikeThis={answer} />
  )
  const { rerender } = render(menu(false))
  open()
  rerender(menu(true))
  const items = screen.getAllByRole('menuitem')
  expect(items.map((item) => item.getAttribute('aria-disabled'))).toEqual(['true', 'true'])
  for (const item of items) {
    fireEvent.click(item)
    fireEvent.keyDown(item, { key: 'Enter' })
  }
  expect(answer).not.toHaveBeenCalled()
})
